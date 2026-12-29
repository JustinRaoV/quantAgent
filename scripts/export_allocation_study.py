"""Export the fixed, public allocation study as an offline reader and auditable tables.

    python -m scripts.export_allocation_study --to /new/private/directory

The ledger, watch list, user-defined studies, browser state and account settings are never read.
"""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

from quantagent.allocation.analysis import WINDOWS, identity
from quantagent.allocation.audit import path_checks
from quantagent.allocation.design import CATALOG, RAW, SHA, mandate
from quantagent.allocation.service import split_check, templates
from quantagent.db import Problem, dump, home
from quantagent.equity.neutral import INDUSTRY_SHA
from quantagent.equity.service import Library
from quantagent.equity.trials import Trials
from scripts.check_allocation_tables import verify

WEB = Path(__file__).resolve().parents[1] / "web"
WEALTH_FIELDS = {
    "ending": "期末资产元",
    "return_pct": "累计收益%",
    "cagr": "年化收益%",
    "max_drawdown": "最大回撤%",
    "volatility": "年化波动%",
    "sharpe": "夏普_零利率",
    "trade_cost": "成本元",
}
SCENARIO = {
    "start": "首日",
    "end": "末日",
    "return_pct": "累计收益%",
    "max_drawdown": "最大回撤%",
    "ending": "期末资产元",
    "trade_cost": "成本元",
    "trades": "成交笔数",
    "cash": "平均现金及应收%",
    "first_cash": "首日现金及应收%",
    "run_id": "复算指纹",
}


def dataset(library):
    tape = library.market()
    report = Trials(library)._load("allocation")
    if not report or report["id"] != identity(tape) or report["protocol"] != SHA:
        raise Problem("请先重算当前行情版本的配置研究")
    if set(CATALOG) != set(report["rows"]):
        raise Problem("预设方案缺失，停止导出")
    grids = {}
    for key, spec in CATALOG.items():
        for span in WINDOWS:
            path_checks(report["rows"][key][span], report["paths"][key][span])
        if spec["group"] == "basket":
            comparison = split_check(mandate(spec, *WINDOWS["full"]), tape)
            cells = comparison["rows"]
            seed = next(x for x in cells if x["weight"] == next(iter(spec["parts"].values())))
            if seed.get("ending") != report["rows"][key]["full"]["ending"]:
                raise Problem("组合比例与主结果不符")
            grids[key] = cells
    library.market(tape.fingerprint)
    # No absolute paths, research job, local credentials or arbitrary upstream strings.
    source = {
        k: tape.summary[k]
        for k in ("stocks", "etfs", "delisted", "retired_etfs", "days", "last", "source_sha256")
    }
    source["industry"] = INDUSTRY_SHA
    source["finance"] = {
        k: tape.financial.summary[k]
        for k in ("reports", "versions", "stocks", "periods", "through", "fingerprint")
    }
    return dict(
        report=report, windows=WINDOWS, protocol=SHA, source=source, grids=grids, **templates()
    )


def safe(v):
    if isinstance(v, str) and v.lstrip().startswith(("=", "+", "-", "@")):
        return "'" + v
    return v


def table(folder, filename, heading, lines):
    with (folder / filename).open("w", encoding="utf-8-sig", newline="") as fp:
        writer = csv.writer(fp)
        writer.writerow(heading)
        for row in lines:
            if len(row) != len(heading):
                raise Problem("导出字段数不一致")
            writer.writerow(map(safe, row))


def values(row, keys):
    return [row.get(k) for k in keys]


def tables(folder, data):
    study = data["report"]
    heading, *checks = json.loads((folder.parent / "selection.json").read_text(encoding="utf-8"))
    table(folder, "selection.csv", heading, checks)
    paths = study["paths"]
    summary, annual, monthly, risk, tests, starts, bounds, selectors, blends = (
        [],
        [],
        [],
        [],
        [],
        [],
        [],
        [],
        [],
    )
    strategy, period, metrics = list(CATALOG), list(WINDOWS), WEALTH_FIELDS
    positions = {
        "symbol": "标的",
        "target": "目标均值%",
        "mean": "实配均值%",
        "end": "期末仓位%",
        "low": "最低仓位%",
        "high": "最高仓位%",
        "value": "期末市值元",
        "risk": "净风险贡献%",
        "pnl": "净盈亏元",
        "peak_to_trough": "最大回撤期间盈亏元",
        "contribution": "收益贡献百分点",
        "target_days": "有目标天数",
        "days_absent": "有目标无持仓天数",
    }
    for key in strategy:
        record = study["rows"][key]
        for span in period:
            result = record[span]
            summary.append(
                [
                    key,
                    record["name"],
                    record.get("frequency"),
                    span,
                    result["start"],
                    result["end"],
                    result["sessions"],
                    result["initial"],
                    *values(result, metrics),
                    result["stress"]["return_pct"],
                    result["stress"]["max_drawdown"],
                    result["stress"]["trade_cost"],
                    result["trade_count"],
                    result["turnover"],
                    result["cash"],
                    result["unplanned"],
                    result["blocked"],
                    result["stale_days"],
                    result["peak"],
                    result["trough"],
                    result["recovered"],
                    result["underwater"],
                    result["worst"],
                    result["worst_date"],
                    result["rolling"]["12"]["minimum"],
                    result["rolling"]["24"]["minimum"],
                    result["run_id"],
                ]
            )
            months = list(dict.fromkeys(d[:7] for d in study["calendar"][span]))
            monthly.extend(
                [key, span, month, y] for month, y in zip(months, result["monthly"], strict=True)
            )
            risk.extend([key, span, *values(asset, positions)] for asset in result["risk"]["rows"])
        for year in record["years"]:
            annual.append([key, year["year"], *values(year, metrics)])
        for kind in ("reference", "matched"):
            t = record.get(kind)
            if t:
                tests.append(
                    [
                        key,
                        t["control"],
                        kind,
                        *values(t["delta"], period),
                        *values(t["stress"], period),
                        t["wins"],
                        *t["years"],
                        t["monthly"],
                        *[
                            v
                            for b in t["bands"]
                            for v in values(b or {}, ("low", "high", "se", "single", "adjusted"))
                        ],
                        int(t["consistent"]),
                    ]
                )
        f = study["sensitivities"]["rows"][key]
        for cap, item in f["caps"].items():
            bounds.append([key, cap, *values(item, SCENARIO)])
        for v in f["starts"]:
            starts.append([key, *values(v, SCENARIO)])
        for method, runs in f.get("controls", {}).items():
            for span in period:
                selectors.append([key, span, method, *values(runs[span], SCENARIO)])
        for grid in data["grids"].get(key, []):
            first, second = CATALOG[key]["parts"]
            blends.append(
                [
                    key,
                    first,
                    grid["weight"],
                    second,
                    100 - grid["weight"],
                    *values(grid, metrics),
                    grid.get("cash"),
                    *grid.get("cash_by_strategy", [None, None]),
                    grid.get("trades"),
                    " / ".join(grid.get("inactive", [])),
                    grid.get("error"),
                    grid.get("run_id"),
                ]
            )
    table(
        folder,
        "summary.csv",
        [
            "方案",
            "名称",
            "频率",
            "区间",
            "首日",
            "末日",
            "交易日数",
            "本金元",
            *metrics.values(),
            "双倍费用收益%",
            "双倍费用回撤%",
            "双倍费用成本元",
            "成交笔数",
            "年化双边换手倍",
            "平均现金及应收%",
            "超目标现金百分点",
            "未执行",
            "估值沿用天数",
            "回撤起点",
            "谷底",
            "重回高点",
            "最长水下交易日",
            "最差月收益%",
            "最差月份",
            "最差连续12月%",
            "最差连续24月%",
            "复算指纹",
        ],
        summary,
    )
    table(folder, "funded_years.csv", ["方案", "独立年份_末年至11月", *metrics.values()], annual)
    table(folder, "monthly.csv", ["方案", "区间", "年月", "净收益%"], monthly)
    table(folder, "attribution.csv", ["方案", "区间", *positions.values()], risk)
    table(
        folder,
        "tests.csv",
        [
            "方案",
            "对照",
            "类型",
            *[k + "累计差_点" for k in period],
            *[k + "双倍费用差_点" for k in period],
            "胜出年数",
            *[str(y) + "年独立差_点" for y in range(2021, 2027)],
            "后段月均差_点",
            *[
                f"{n}月块_{v}"
                for n in (3, 6)
                for v in ("联合下界", "联合上界", "标准误", "单项p", "联合p")
            ],
            "全条件通过",
        ],
        tests,
    )
    table(folder, "start_months.csv", ["方案", *SCENARIO.values()], starts)
    table(
        folder,
        "first_year.csv",
        ["方案", *SCENARIO.values(), "首年最低收盘余额元", "最低余额日期", "低于本金最大金额元"],
        (
            [key, *values(item, SCENARIO), item["lowest"], item["low_date"], item["principal_loss"]]
            for key in strategy
            for item in study["sensitivities"]["rows"][key]["first_year"]
        ),
    )
    table(folder, "capacity.csv", ["方案", "均量占比上限%", *SCENARIO.values()], bounds)
    table(folder, "stock_controls.csv", ["方案", "区间", "条件", *SCENARIO.values()], selectors)
    table(
        folder,
        "strategy_splits.csv",
        [
            "预设",
            "方案甲",
            "期初比例甲%",
            "方案乙",
            "期初比例乙%",
            *metrics.values(),
            "平均现金及应收%",
            "甲平均现金及应收%",
            "乙平均现金及应收%",
            "成交笔数",
            "未成交策略",
            "错误",
            "复算指纹",
        ],
        blends,
    )
    table(
        folder,
        "other_checks.csv",
        ["补充检查", "首日", "末日", *metrics.values(), "平均现金及应收%", "复算指纹"],
        (
            [k, d["start"], d["end"], *values(d, metrics), d["cash"], d["run_id"]]
            for k, d in study["diagnostics"].items()
        ),
    )
    for span in period:
        table(
            folder,
            "daily_" + span + ".csv",
            ["交易日", *strategy],
            (
                [day, *[f"{paths[k][span][n] / 100:.2f}" for k in strategy]]
                for n, day in enumerate(study["calendar"][span])
            ),
        )
    mark = study.get("observation")
    if mark:
        table(
            folder,
            "static_marks.csv",
            ["交易日", *mark["marks"]],
            (
                [day, *[f"{cell['cents'][n] / 100:.2f}" for cell in mark["marks"].values()]]
                for n, day in enumerate(mark["calendar"])
            ),
        )
    # A new bundle must reconcile from the tabular records without the application or report JSON.
    verify(folder)


def digest(p):
    return hashlib.sha256(p.read_bytes()).hexdigest()


def compile_assets(work, *, cycles=False):
    command = ["node", "report.mjs", str(work.resolve())]
    if cycles:
        command.append("cycles")
    subprocess.run(command, cwd=WEB, check=True)
    script = (work / "offline.js").read_text(encoding="utf-8")
    css = (work / "offline.css").read_text(encoding="utf-8")
    if any(
        token in script
        for token in (
            "qa-token",
            "/api/",
            "Authorization:",
            "fetch(",
            "sessionStorage",
            "localStorage",
        )
    ):
        raise Problem("独立报告意外包含会话或 API 逻辑")
    if re.search(r"</script", script, flags=re.I) or "</style" in css:
        raise Problem("发现不可内联的资源")
    return css, script


def page(data, css, script):
    payload = dump(data).replace("<", r"\u003c").replace(">", r"\u003e").replace("&", r"\u0026")
    return f"""<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<title>10 万元资产配置研究 · QuantAgent</title>
<style>{css}</style></head>
<body><main id="reader"><p>此报告包含 115 组配置研究。请用启用 JavaScript 的浏览器打开，所有计算结果均在本文件中。</p></main>
<script type="application/json" id="study">{payload}</script>
<script>{script}</script></body></html>"""


def export(target, data):
    if target.exists() or target.is_symlink():
        raise Problem("请指定一个尚不存在的目录")
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        dest = Path(temp) / "study"
        dest.mkdir(mode=0o700)
        (dest / "allocation.json").write_text(dump(data) + "\n", encoding="utf-8", newline="\n")
        css, js = compile_assets(Path(temp))
        (dest / "index.html").write_text(page(data, css, js), encoding="utf-8", newline="\n")
        (dest / "protocol.json").write_bytes(RAW)
        (dest / "README.md").write_text(
            (WEB.parent / "docs/asset-allocation.md").read_text(encoding="utf-8"),
            encoding="utf-8",
            newline="\n",
        )
        (dest / "verify.py").write_bytes(
            Path(__file__).with_name("check_allocation_tables.py").read_bytes()
        )
        tables(dest, data)
        manifest = {p.name: digest(p) for p in sorted(dest.iterdir())}
        (dest / "SHA256SUMS").write_text(
            "".join(f"{x}  {name}\n" for name, x in manifest.items()),
            encoding="utf-8",
            newline="\n",
        )
        target_abs = target.resolve()
        # Fixed archive order and timestamps for exact reproduction from the same report.
        with zipfile.ZipFile(Path(temp) / "QuantAgent-allocation.zip", "w") as zipf:
            for p in sorted(dest.iterdir()):
                info = zipfile.ZipInfo(p.name, (2026, 1, 1, 0, 0, 0))
                info.external_attr = 0o600 << 16
                zipf.writestr(
                    info, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=7
                )
        os.rename(Path(temp) / "QuantAgent-allocation.zip", dest / "QuantAgent-allocation.zip")
        if target_abs.exists() or target.is_symlink():
            raise Problem("目标目录已存在")
        os.rename(dest, target)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="导出离线阅读页、全部表格与复核材料")
    parser.add_argument("--to", type=Path, required=True)
    args = parser.parse_args()
    export(args.to, dataset(Library(home())))
    print("研究结果已导出", args.to / "index.html")
