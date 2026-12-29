"""Build, seal and replay the fixed study locally. No ledger, broker session or model."""

from __future__ import annotations

import json
import math
from zipfile import BadZipFile

import numpy as np

from ...db import Problem, dump
from ...equity.service import current
from ...platform_io import lock_exclusive, private_directory
from . import CAPITAL, END, PLANS, PROTOCOL, PROTOCOL_ID, START, add, months
from .annual import annual_experiment
from .daily import audit_days
from .evidence import decompose, sensitivities
from .extensions import extensions
from .fund_archive import frozen_funds
from .metrics import joint, measure, mix, returns_by_year, rolling
from .panel import prepare
from .parse import require
from .rates import bill_returns, curve, outlook, permanent
from .regimes import bond_study, regimes
from .sources import Snapshot, acquire, digest, private_write
from .stress import combined_stress
from .validation import BOOKS, validate

VERSION = 1
ASSETS = {
    "ndx": "纳指 100",
    "div": "红利低波",
    "broad": "沪深 300",
    "gold": "黄金",
    "cn5": "中债约 5 年",
    "cn7": "中债 7–10 年",
    "us7": "美债 7–10 年",
    "us20": "美债 20 年以上",
    "cash": "现金",
    "cn1": "中债 1–3 年",
    "cn10p": "中债 10 年以上",
    "us7USD": "7–10 年美债原币",
    "us20USD": "超长美债原币",
    "fx": "美元兑人民币",
    "xndx": "纳指 100 原币",
    "goldUSD": "黄金原币",
    "divWide": "中证红利",
}


def grouped(paths, periods, cpi, definitions):
    tables = {}
    for tag, (label, first, last) in definitions.items():
        left, right = periods.index(first), periods.index(last) + 1
        window = periods[left:right]
        tables[tag] = dict(
            label=label,
            first=first,
            last=last,
            months=len(window),
            rows={
                k: measure(x[left:right], window, prices=cpi[left : right + 1], detail=True)
                for k, x in paths.items()
            },
        )
    return tables


def compute(src, tape, progress=lambda _: None):
    progress("核对交易日、分红、汇率、宏观数据和来源")
    panel = prepare(src, tape)
    periods = months(START, END)
    cpi = panel.take("cpi", [add(START, -1), *periods], levels=True)
    paths = {k: mix(panel, w, periods) for k, w in PLANS.items()}
    asset = {key: panel.take(key, periods) for key in ASSETS}
    combined = paths | asset
    windows = grouped(combined, periods, cpi, PROTOCOL["windows"])
    events = grouped(combined, periods, cpi, PROTOCOL["events"])
    progress("重放持有期、压力时段和中美经济周期")
    stats = {}
    for key, x in paths.items():
        stats[key] = dict(
            rolling=[rolling(x, periods, h, cpi) for h in PROTOCOL["tests"]["horizons"]],
            decomposition=decompose(panel, x, periods, PLANS[key], windows["all"]["rows"][key]),
        )
    curves = curve(src)
    regimes_result = regimes(panel, periods, combined, curves[10][0])
    comparisons = bond_study(panel, PROTOCOL["windows"], periods)
    comparisons["outlook"] = outlook(panel, curves)
    comparisons["permanent"] = permanent(panel, curves[3])
    testing = joint(paths)
    progress("核对不同时点、成本、代理标的与更早时期")
    robustness = sensitivities(panel)
    robustness["combined"] = combined_stress(panel, comparisons["outlook"])
    earlier = extensions(panel)
    earlier["annual"] = annual_experiment(panel, src)
    daily = audit_days(panel, src)
    progress("按 10 万元和逐日成交规则复算基金上市后的表现")
    etf = validate(panel, tape, src, progress)
    # The stored report is a private derivative. Never ship source responses, credentials or account data.
    data = dict(
        version=VERSION,
        protocol=PROTOCOL_ID,
        market=tape.fingerprint,
        priceArchive=tape.meta["parent"],
        months=periods,
        cpi=cpi.tolist(),
        capital=CAPITAL,
        order=list(PLANS),
        assets=ASSETS,
        names={k: v[0] for k, v in PROTOCOL["plans"].items()},
        plans=PLANS,
        windows=windows,
        events=events,
        years={k: returns_by_year(x, periods) for k, x in combined.items()},
        monthly={k: np.round(x * 100, 10).tolist() for k, x in combined.items()},
        stats=stats,
        tests=testing,
        bonds=comparisons,
        regimes=regimes_result,
        sensitivity=robustness,
        prior=earlier,
        daily=daily,
        validation=etf,
        sourceCount=len(src.manifest),
        sourceDate=max(r["at"] for r in src.manifest.values())[:10],
        sources=digest(dump(src.manifest).encode()),
        dates={
            k: [panel.dates[k][m] for m in periods]
            for k in ("div", "cn3", "cn6", "cn7", "xndx", "fx", "broad")
        },
    )
    check(data)
    return data


def check(data):
    """Independent scalar checks after rounding the return panel for the UI."""
    require(data["version"] == VERSION and data["protocol"] == PROTOCOL_ID, "研究规则已变更")
    ts = months(START, END)
    require(
        data["months"] == ts and data["plans"] == PLANS and data["capital"] == CAPITAL, "研究版本"
    )
    require(
        data["order"] == list(PLANS)
        and data["assets"] == ASSETS
        and set(data["monthly"]) == (set(ASSETS) | set(PLANS))
        and set(data["windows"]) == set(PROTOCOL["windows"])
        and set(data["events"]) == set(PROTOCOL["events"]),
        "方案或区间不全",
    )
    for name, values in data["monthly"].items():
        require(
            len(values) == len(ts) and all(math.isfinite(v) and -100 < v < 100 for v in values),
            name + " 路径",
        )
    require(len(data["cpi"]) == len(ts) + 1 and min(data["cpi"]) > 0, "CPI 月数")
    asset = data["monthly"]
    for key, weights in PLANS.items():
        value = peak = float(CAPITAL)
        dd = 0.0
        for i, month in enumerate(ts):
            step = math.fsum(asset[k][i] * w / 100 for k, w in weights.items())
            require(abs(step - asset[key][i]) < 1e-8, key + " 月度权重 " + month)
            value *= 1 + step / 100
            peak = max(peak, value)
            dd = min(dd, (value / peak - 1) * 100)
        result = data["windows"]["all"]["rows"][key]
        require(
            abs(value - result["final"]) < 0.011 and abs(dd - result["drawdown"]) < 0.00001,
            key + " 累计收益",
        )
        require(
            abs(value * data["cpi"][0] / data["cpi"][-1] - result["realFinal"]) < 0.011,
            key + " 购买力",
        )
        windows = data["stats"][key]["rolling"]
        require([row["h"] for row in windows] == PROTOCOL["tests"]["horizons"], "持有期")
        for row in windows:
            require(row["n"] == len(ts) - row["h"] + 1, key + " 滚动窗口")
    for key, us in [("us7", "us7USD"), ("us20", "us20USD"), ("gold", "goldUSD"), ("ndx", "xndx")]:
        for local, usd, fx in zip(asset[key], asset[us], asset["fx"], strict=True):
            require(abs(local - (usd + fx + usd * fx / 100)) < 1e-8, key + " 汇率")
    require(
        all(len(row["bands"]) == 3 for row in data["tests"]) and len(data["tests"]) == 8, "联合检验"
    )
    regimes = data["regimes"]
    require([q["end"] for q in regimes["quarters"]] == ts[2::3], "季度日期")
    ten = data["bonds"]["outlook"]["10"]
    qts = regimes["quarters"]
    require(
        qts[0]["china10"] is None
        and sum(a["equal"]["n"] for a in regimes["rates10"].values()) == len(qts) - 1,
        "十年利率区间",
    )
    for i, q in enumerate(qts[1:], 1):
        for name, country in [("historyCN", "china10"), ("historyUS", "usa")]:
            ys = ten[name]
            require(abs(q[country] - (ys[i * 3] - ys[(i - 1) * 3]) * 100) < 0.00051, "十年利率变动")
    for name, series in asset.items():
        for i, value in zip(range(0, len(ts) - 2, 3), regimes["returns"][name], strict=True):
            expected = (math.prod(1 + a / 100 for a in series[i : i + 3]) - 1) * 100
            require(abs(value - expected) < 1e-6, name + " 季度回报")
    cash = data["bonds"]["permanent"]
    require(
        cash["first"] == "2006-04"
        and cash["last"] == END
        and set(cash["rows"])
        == {a + "_" + b for a in ("split", "permanent") for b in ("cn7", "cn10p", "us7", "us20")},
        "永久组合对照",
    )
    calendar = dict(zip(ts[2:], cash["dates"], strict=True))
    require(all(day.startswith(m + "-") for m, day in calendar.items()), "短期国债日期")
    bills = bill_returns(dict(zip(calendar, cash["yields"], strict=True)), calendar)
    for m, v in zip(ts[3:], cash["monthly"], strict=True):
        require(abs(bills[m] * 100 - v) < 1e-8, m + " 短券回报")
    entries = data["validation"]["starts"]
    require(set(entries) == set(BOOKS), "实测方案数量")
    for spans in entries.values():
        require(set(spans) == {"12", "36", "60"}, "实测持有期")
        for h, rows in spans.items():
            require(len(rows) == 95 - int(h), "独立起投次数")
            for i, entry in enumerate(rows):
                require(
                    entry["first"] == add("2019-02", i)
                    and entry["last"] == add(entry["first"], int(h) - 1),
                    "独立起止时间",
                )
                begin = ts.index(entry["first"])
                expected = entry["final"] * data["cpi"][begin] / data["cpi"][begin + int(h)]
                require(
                    abs(expected - entry["real"]) < 0.011
                    and 0 < entry["floor"] <= min(CAPITAL, entry["final"])
                    and -100 < entry["drawdown"] <= 0,
                    "从现金起投的购买力与回撤",
                )
    for dates in data["validation"]["windows"].values():
        for value in dates["rows"].values():
            book = value["book"]
            require(abs(sum(x["mean"] for x in book["exposures"]) - 100) < 0.0001, "每日仓位")
            require(sum(book["blockedBy"].values()) == book["blocked"], "交易阻碍")


def directory(folder):
    root = folder / "cycle-study"
    if root.is_symlink():
        raise Problem("长周期研究目录不可使用链接")
    return root


def read(folder):
    file = directory(folder) / "research.json"
    if file.is_symlink():
        raise Problem("长周期研究文件不可使用链接")
    if not file.is_file():
        return None
    try:
        require(0 < file.stat().st_size < 8_000_000, "长周期文件大小")
        result = json.loads(file.read_bytes())
        identity = result.pop("id")
        require(identity == digest(dump(result).encode()), "研究结果校验失败")
        check(result)
        result["id"] = identity
        return result
    except (
        OSError,
        LookupError,
        TypeError,
        ValueError,
        AttributeError,
        ArithmeticError,
        RecursionError,
    ) as e:
        raise Problem("长周期报告无法读取，请从已封存的资料复算") from e


def prerequisites(folder):
    """Check presence only. The runner checks contents and dates before any calculation."""
    root = directory(folder)
    data = root / "data"
    funds = root / "etf"
    sources = data / "sources.json"
    if any(item.is_symlink() for item in (data, sources, funds)):
        raise Problem("研究输入不能使用链接")
    return {
        "funds": funds.is_dir(),
        "market": None if funds.is_dir() else current(folder / "equity") is not None,
        "sealed": sources.is_file(),
        "partial": data.is_dir() and not sources.is_file(),
    }


def run(folder, *, download=False, verify=False, progress=print):
    root = directory(folder)
    root.mkdir(mode=0o700, parents=True, exist_ok=True)
    data = root / "data"
    if data.is_symlink() or not private_directory(root):
        raise Problem("请使用私有的研究目录")
    if verify and download:
        raise Problem("核验只允许使用已封存的资料")
    # The CLI and web jobs can see the same files. Only one may seal them.
    guard = root / ".lock"
    if guard.is_symlink():
        raise Problem("长周期研究锁路径异常")
    with guard.open("ab") as lock:
        try:
            lock_exclusive(lock)
        except OSError:
            raise Problem("已有长周期研究正在运行") from None
        return _compute_study(folder, root, data, download, verify, progress)


def _compute_study(folder, root, data, download, verify, progress):
    try:
        tape = frozen_funds(folder, root, verify=verify)
        if download:
            acquire(data, progress)
        src = Snapshot(data)
        output = compute(src, tape, progress)
    except Problem:
        raise
    except (
        ValueError,
        TypeError,
        LookupError,
        AttributeError,
        ArithmeticError,
        OSError,
        BadZipFile,
        StopIteration,
        RecursionError,
    ) as e:
        raise Problem(f"长周期数据解析失败，原报告不变。{type(e).__name__}") from e
    progress("复核报告与来源指纹")
    identity = digest(dump(output).encode())
    output["id"] = identity
    if verify:
        saved = read(folder)
        require(saved and saved["id"] == identity, "复算与已保存结果不一致，请核对行情库及来源")
    else:
        private_write(root / "research.json", dump(output).encode())
    return dict(
        id=identity,
        months=len(output["months"]),
        funds=len(output["validation"]["funds"]),
        files=output["sourceCount"],
        plans=len(PLANS),
        quarters=len(output["regimes"]["quarters"]),
        entries=sum(
            len(items)
            for plan in output["validation"]["starts"].values()
            for items in plan.values()
        ),
        verified=verify,
    )
