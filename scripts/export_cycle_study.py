"""Export the fixed research and a local copy of its input manifest, never account data."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import tempfile
import zipfile
from pathlib import Path

from quantagent.allocation.cycles import RAW
from quantagent.allocation.cycles.fund_archive import open_funds
from quantagent.allocation.cycles.sources import Snapshot
from quantagent.allocation.cycles.study import directory, read
from quantagent.db import Problem, dump, home

from .check_cycle_tables import verify
from .compare_bond_lots import bond_lot_tables
from .export_allocation_study import WEB, compile_assets, digest


def page(data, css, script):
    payload = dump(data).replace("<", r"\u003c").replace(">", r"\u003e").replace("&", r"\u0026")
    return f"""<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; img-src data:; base-uri 'none'; form-action 'none'">
<title>长周期资产配置 · QuantAgent</title>
<style>{css}</style></head><body>
<div id="root"><p>请用启用 JavaScript 的浏览器打开。报告已经内置数据，无需联网。</p></div>
<script type="application/json" id="study">{payload}</script>
<script>{script}</script></body></html>"""


def render(folder, data):
    with tempfile.TemporaryDirectory(dir=folder) as work:
        css, script = compile_assets(Path(work), cycles=True)
        (folder / "index.html").write_text(page(data, css, script), encoding="utf-8", newline="\n")


def table(folder, name, head, rows):
    with (folder / (name + ".csv")).open("w", encoding="utf-8-sig", newline="") as dest:
        out = csv.writer(dest)
        out.writerow(head)
        for row in rows:
            if len(row) != len(head):
                raise ValueError(name + " 列数有误")
            out.writerow(row)


def history_tables(dest, d):
    months = d["months"]
    plans = d["order"]
    keys = plans + list(d["assets"])
    names = d["names"] | d["assets"]
    focused = ["ndx", "gold", "cn7", "us7", *plans]

    def joint_losses():
        curves = {}
        for key in focused:
            v = [1.0]
            for value in d["monthly"][key]:
                v.append(v[-1] * (1 + value / 100))
            curves[key] = v
        for h in (12, 36, 60, 120, 180):
            for i in range(len(months) - h + 1):
                for basis, adjust in [("名义", 1.0), ("实际", d["cpi"][i] / d["cpi"][i + h])]:
                    gains = [
                        100 * ((v[i + h] / v[i] * adjust) ** (12 / h) - 1) for v in curves.values()
                    ]
                    label = (("两者都亏", "只有纳指亏"), ("只有黄金亏", "两者都没亏"))[
                        int(gains[0] >= 0)
                    ][int(gains[1] >= 0)]
                    yield [
                        h,
                        months[i],
                        months[i + h - 1],
                        basis,
                        label,
                        *(round(n, 8) for n in gains),
                    ]

    table(
        dest,
        "33_纳指与黄金同期盈亏",
        ["持有月数", "起始月", "到期月", "年化口径", "到期盈亏", *focused],
        joint_losses(),
    )
    table(
        dest,
        "01_资产与权重",
        ["方案ID", "方案", "资产ID", "资产", "权重%"],
        ([k, names[k], a, names[a], w] for k in plans for a, w in d["plans"][k].items()),
    )
    table(
        dest,
        "02_月收益",
        ["月份", "上月CPI", "本月CPI", *keys],
        (
            [t, d["cpi"][i], d["cpi"][i + 1], *(d["monthly"][k][i] for k in keys)]
            for i, t in enumerate(months)
        ),
    )

    def balances():
        for k in plans:
            value = peak = real_peak = d["capital"]
            for i, m in enumerate(months):
                value *= 1 + d["monthly"][k][i] / 100
                real = value * d["cpi"][0] / d["cpi"][i + 1]
                peak = max(peak, value)
                real_peak = max(real_peak, real)
                yield [
                    k,
                    names[k],
                    m,
                    round(value, 2),
                    round(real, 2),
                    round(100 * (value / peak - 1), 7),
                    round(100 * (real / real_peak - 1), 7),
                ]

    table(
        dest,
        "03_本金与购买力",
        ["方案ID", "方案", "月份", "名义元", "实际元", "回撤%", "实际回撤%"],
        balances(),
    )
    table(
        dest,
        "04_区间与事件",
        [
            "分组",
            "起始月",
            "截止月",
            "月数",
            "ID",
            "名称",
            "累计%",
            "年化%",
            "实际年化%",
            "最大回撤%",
            "实际回撤%",
            "年化波动%",
            "期末元",
            "实际元",
            "高点",
            "低点",
            "回本月",
            "最长低于前高月数",
            "最差月%",
            "最差月",
        ],
        (
            [
                w["label"],
                w["first"],
                w["last"],
                w["months"],
                k,
                names[k],
                r["total"],
                r["cagr"] if w["months"] >= 12 else "",
                r["real"] if w["months"] >= 12 else "",
                r["drawdown"],
                r["realDD"],
                r["vol"] if w["months"] >= 12 else "",
                r["final"],
                r["realFinal"],
                r["peak"],
                r["trough"],
                r["recovered"],
                r["underwater"],
                r["worst"],
                r["worstAt"],
            ]
            for w in (d["windows"] | d["events"]).values()
            for k in keys
            for r in [w["rows"][k]]
        ),
    )
    table(
        dest,
        "05_持有期限",
        [
            "方案ID",
            "方案",
            "月数",
            "可观测起点",
            "按月亏损次数",
            "可不重叠",
            "最差起始月",
            "最差终月",
            "最差年化%",
            "中位年化%",
            "最好年化%",
            "最差期末元",
            "购买力缩水次数",
            "最差实际开始月",
            "最差实际结束月",
            "最差实际年化%",
            "最低购买力元",
        ],
        (
            [
                k,
                names[k],
                r["h"],
                r["n"],
                r["loss"],
                r["disjoint"],
                r["start"],
                r["end"],
                r["minimum"],
                r["median"],
                r["maximum"],
                r["balance"],
                r["realLoss"],
                r["realStart"],
                r["realEnd"],
                r["realMin"],
                r["realBalance"],
            ]
            for k in plans
            for r in d["stats"][k]["rolling"]
        ),
    )
    table(
        dest,
        "06_年度表现",
        ["年份", "月数", *keys],
        (
            [y, sum(z.startswith(y) for z in months), *(d["years"][k][y] for k in keys)]
            for y in d["years"]["equal"]
        ),
    )
    table(
        dest,
        "07_波动和回撤来源",
        [
            "方案ID",
            "方案",
            "资产ID",
            "资产",
            "目标%",
            "方差贡献%",
            "回撤贡献百分点",
            "累计盈亏贡献百分点",
            "与组合月度相关",
        ],
        (
            [
                k,
                names[k],
                a,
                names[a],
                x["weight"],
                x["volatility"],
                x["drawdown"],
                x["pnl"],
                x["corr"],
            ]
            for k in plans
            for a, x in d["stats"][k]["decomposition"].items()
        ),
    )
    r = d["regimes"]
    table(
        dest,
        "08_季度宏观与回报",
        [
            "季度末",
            *[
                c + a
                for c in ("中国", "美国")
                for a in (
                    "实际GDP同比%",
                    "季末CPI同比%",
                    "GDP增速变化点",
                    "CPI增速变化点",
                    "归类",
                    "来源切换",
                )
            ],
            "中债7至10年变动bp",
            "中债10年曲线变动bp",
            "美债变动bp",
            "美元兑人民币%",
            *keys,
        ],
        (
            [
                q["end"],
                *(
                    q[c][a]
                    for c in ("CN", "US")
                    for a in ("growth", "inflation", "dg", "di", "state", "vintageChange")
                ),
                q["china"],
                q["china10"],
                q["usa"],
                q["currency"],
                *(r["returns"][k][i] for k in keys),
            ]
            for i, q in enumerate(r["quarters"])
        ),
    )
    table(
        dest,
        "09_经济状态",
        ["分组", "状态", "ID", "名称", "样本数", "亏损次数", "平均%", "中位数%", "最低%", "最高%"],
        (
            [g, state, k, names[k], z["n"], z["losses"], z["avg"], z["median"], z["low"], z["high"]]
            for g in ["CN", "US", "cleanCN", "rates", "rates10", "fx", "months"]
            for state, rr in r[g].items()
            for k, z in rr.items()
        ),
    )
    table(
        dest,
        "10_联合区间",
        ["候选", "参照", "算术月均差乘12百分点", "块长月", "下端点", "上端点", "标准误", "调整后p"],
        (
            [
                z["candidate"],
                z["control"],
                z["difference"],
                r["block"],
                r["low"],
                r["high"],
                r["se"],
                r["adjusted"],
            ]
            for z in d["tests"]
            for r in z["bands"]
        ),
    )
    table(
        dest,
        "11_月末日期",
        ["月份", *d["dates"]],
        ([m, *(x[i] for x in d["dates"].values())] for i, m in enumerate(months)),
    )
    rates = d["bonds"]["outlook"]
    table(
        dest,
        "12_中美起始收益率",
        ["期限年", "月份", "中债%", "美债%", "美减中百分点"],
        (
            [k, m, x["historyCN"][i], x["historyUS"][i], x["spreadSeries"][i]]
            for k, x in rates.items()
            for i, m in enumerate(x["periods"])
        ),
    )
    table(
        dest,
        "13_利率与汇率压力",
        [
            "日期",
            "平价券初始年限",
            "中债利率变动bp",
            "美债利率变动bp",
            "中债持有一年%",
            "美债原币一年%",
            "打平汇率变动%",
        ],
        (
            [x["date"], k, s["cnShift"], s["usShift"], s["cn"], s["us"], s["threshold"]]
            for k, x in rates.items()
            for s in x["scenarios"]
        ),
    )
    table(
        dest,
        "14_利差与后续回报",
        [
            "期限年",
            "美债利率较高",
            "持有月数",
            "首个观测月",
            "末个观测月",
            "数量",
            "不重叠",
            "美债跑赢",
            "美债折人民币减中债中位差点",
            "最低差点",
            "最高差点",
        ],
        (
            [
                k,
                v["higher"],
                v["months"],
                v["first"],
                v["last"],
                v["n"],
                v["disjoint"],
                v["wins"],
                *((v["summary"] or {}).get(a) for a in ("median", "low", "high")),
            ]
            for k, x in rates.items()
            for v in x["outcomes"]
        ),
    )
    table(
        dest,
        "15_稳健性",
        ["方案ID", "方案", "条件", "年化%", "回撤%", "波动%", "期末元"],
        (
            [k, names[k], name, x["cagr"], x["drawdown"], x["vol"], x["final"]]
            for k, v in d["sensitivity"]["standard"].items()
            for name, x in v.items()
        ),
    )
    table(
        dest,
        "16_叠加压力",
        [
            "方案ID",
            "方案",
            "情景",
            "年化%",
            "实际年化%",
            "回撤%",
            "实际回撤%",
            "最差实际五年年化%",
            "五年购买力缩水次数",
        ],
        (
            [
                k,
                names[k],
                name,
                x["cagr"],
                x["real"],
                x["drawdown"],
                x["realDD"],
                x["realMin"],
                x["realLoss"],
            ]
            for k, v in d["sensitivity"]["combined"]["rows"].items()
            for name, x in v.items()
        ),
    )


def execution_tables(dest, d):
    etf = d["validation"]
    names = d["names"] | {"weatherLocal": "全天候 · 本地商品"}
    table(
        dest,
        "17_基金列表",
        ["代理ID", "ETF", "首个市场日", "首个回报月", "末月", "月数", "日数"],
        (
            [k, f["symbol"], f["listed"], f["first"], f["last"], f["months"], f["observations"]]
            for k, f in etf["funds"].items()
        ),
    )
    table(
        dest,
        "18_上市衔接",
        [
            "方案ID",
            "方案",
            "全部上市",
            "接续年化%",
            "境内接续年化%",
            "同一日线月末回撤%",
            "逐日回撤%",
            "逐日高点",
            "逐日低点",
            "逐日收复前高",
        ],
        (
            [
                k,
                names[k],
                x["fullFrom"],
                x["metrics"]["cagr"],
                x["exchange"]["cagr"],
                y["monthly"]["drawdown"],
                y["daily"]["drawdown"],
                y["daily"]["peak"],
                y["daily"]["trough"],
                y["daily"]["recovered"],
            ]
            for k, x in etf["stitched"].items()
            for y in [d["daily"]["rows"][k]]
        ),
    )
    table(
        dest,
        "19_接续月回报",
        ["方案ID", "月份", "纯指数%", "接续ETF%", "境内接续%"],
        (
            [k, m, d["monthly"][k][i], x["monthly"][i], x["exchangeMonthly"][i]]
            for k, x in etf["stitched"].items()
            for i, m in enumerate(d["months"])
        ),
    )

    def books():
        for win in etf["windows"].values():
            for k, row in win["rows"].items():
                yield win, k, "monthly", row["book"]
        for k, items in etf["cadence"].items():
            for freq, book in items.items():
                if freq != "monthly":
                    yield etf["windows"]["joint"], k, freq, book

    table(
        dest,
        "20_十万元模拟",
        [
            "方案ID",
            "方案",
            "开始月",
            "截止月",
            "调仓节奏",
            "月数",
            "年化%",
            "期末元",
            "逐日回撤%",
            "成交笔数",
            "成本元",
            "平均现金%",
            "超出目标现金百分点",
            "双倍成本期末元",
            "期末513100份数",
            "按净值重估差额元",
            "重估后期末元",
            "重估年化%",
            "回放指纹",
        ],
        (
            [
                k,
                names[k],
                w["first"],
                w["last"],
                freq,
                w["months"],
                x["metrics"]["cagr"],
                x["metrics"]["final"],
                x["max_drawdown"],
                x["trade_count"],
                x["trade_cost"],
                x["cash"],
                x["unplanned"],
                x["stress"]["ending"],
                m["shares"],
                m["gap"],
                m["revised"],
                m["cagr"],
                x["run_id"],
            ]
            for w, k, freq, x in books()
            for m in [x["terminal"]]
        ),
    )
    table(
        dest,
        "21_模拟账户月回报",
        ["回放指纹", "方案ID", "调仓节奏", "开始月", "月份", "月收益%"],
        (
            [x["run_id"], k, freq, w["first"], m, v]
            for w, k, freq, x in books()
            for m, v in zip(d["months"][-w["months"] :], x["monthly"], strict=True)
        ),
    )
    table(
        dest,
        "22_市价与同日净值",
        ["ETF", "估值日", "市价", "同日净值", "事后价差%"],
        (
            [x["symbol"], r["date"], r["close"], r["nav"], r["spread"]]
            for x in etf["navs"].values()
            for r in x["matched"]
        ),
    )
    table(
        dest,
        "23_跟踪差异",
        [
            "检验ID",
            "参照ID",
            "开始月",
            "截止月",
            "相关系数",
            "年化差点",
            "跟踪误差%",
            "差异最大月",
            "最大单月绝对差点",
        ],
        (
            [
                r["test"],
                r["ref"],
                r["first"],
                r["last"],
                r["corr"],
                r["gap"],
                r["tracking"],
                r["at"],
                r["worst"],
            ]
            for r in etf["checks"] + d["prior"]["checks"]
        ),
    )
    prior = d["prior"]
    sets = {k: prior[k] for k in ["early", "tech", "domestic", "whole"]} | prior["usd"]
    table(
        dest,
        "24_早期月度实验",
        ["实验", "币种", "方案或资产ID", "阶段", "开始月", "截止月", "累计%", "年化%", "月末回撤%"],
        (
            [
                tag,
                x["currency"],
                k,
                w["label"],
                w["first"],
                w["last"],
                r["total"],
                r["cagr"] if r["months"] >= 12 else "",
                r["drawdown"],
            ]
            for tag, x in sets.items()
            for w in [
                dict(label="全期", first=x["first"], last=x["last"], rows=x["table"]),
                *x["events"],
            ]
            for k, r in w["rows"].items()
        ),
    )
    if a := prior["annual"]:
        table(
            dest,
            "25_美元独立年度实验",
            [
                "阶段",
                "开始年",
                "结束年",
                "方案ID",
                "名义年化%",
                "实际年化%",
                "年末回撤%",
                "实际年末回撤%",
                "最差实际十年年化%",
            ],
            (
                [
                    w["label"],
                    w["first"],
                    w["last"],
                    k,
                    r["cagr"],
                    r["real"],
                    r["drawdown"],
                    r["realDD"],
                    (r["ten"] or {}).get("value"),
                ]
                for w in a["events"]
                for k, r in w["rows"].items()
            ),
        )
    alt = d["sensitivity"]
    table(
        dest,
        "26_商品与期限",
        ["方案ID", "方案", "开始月", "截止月", "年化%", "回撤%", "年化波动%"],
        (
            [
                k,
                names.get(k) or alt["plans"][k][0],
                w["first"],
                w["last"],
                r["cagr"],
                r["drawdown"],
                r["vol"],
            ]
            for w in alt["extended"].values()
            for k, r in w["rows"].items()
        ),
    )
    table(
        dest,
        "27_调仓日期",
        ["方案ID", "调仓间隔月", "首个对齐月", "年化%", "回撤%"],
        (
            [k, m, i + 1, z["cagr"], z["drawdown"]]
            for k, items in alt["phases"].items()
            for m, tests in items.items()
            for i, z in enumerate(tests)
        ),
    )
    table(
        dest,
        "28_数据来源",
        ["资料ID", "方法", "网址", "采集时间UTC", "文件SHA256", "处理"],
        (
            [k, x["method"], x["url"], x["at"], x["sha256"], x.get("normalized", "")]
            for k, x in read_json(dest / "sources.json").items()
        ),
    )

    table(
        dest,
        "29_成交后仓位",
        [
            "方案ID",
            "调仓节奏",
            "起始月",
            "标的",
            "目标%",
            "日均%",
            "最低%",
            "最高%",
            "期末%",
            "方差贡献%",
            "无仓位天数",
            "盈亏元",
            "回放指纹",
        ],
        (
            [
                k,
                freq,
                w["first"],
                z["symbol"],
                z["target"],
                z["mean"],
                z["low"],
                z["high"],
                z["end"],
                z["risk"],
                z["days_absent"],
                z["pnl"],
                b["run_id"],
            ]
            for w, k, freq, b in books()
            for z in b["exposures"]
        ),
    )
    table(
        dest,
        "30_独立建仓",
        [
            "方案ID",
            "持有月数",
            "首月",
            "末月",
            "期末元",
            "实际元",
            "最低资产元",
            "最大回撤%",
            "年化%",
            "成本元",
            "平均现金%",
            "成交笔数",
            "未成交",
            "回放指纹",
        ],
        (
            [
                k,
                h,
                m["first"],
                m["last"],
                m["final"],
                m["real"],
                m["floor"],
                m["drawdown"],
                m["cagr"],
                m["cost"],
                m["cash"],
                m["count"],
                m["blocked"],
                m["id"],
            ]
            for k, plans in etf["starts"].items()
            for h, items in plans.items()
            for m in items
        ),
    )

    cash = d["bonds"]["permanent"]
    table(
        dest,
        "31_永久组合现金与长债",
        [
            "股权",
            "长债",
            "零息现金年化%",
            "短券年化%",
            "短券版实际年化%",
            "最大回撤%",
            "最差实际五年年化%",
            "五年购买力缩水次数",
        ],
        (
            [
                r["equity"],
                r["bond"],
                r["zero"]["cagr"],
                r["bill"]["cagr"],
                r["bill"]["real"],
                r["bill"]["drawdown"],
                r["bill"]["realMin"],
                r["bill"]["realLoss"],
            ]
            for r in cash["rows"].values()
        ),
    )
    table(
        dest,
        "32_短期国债估算",
        ["收益率日期", "3个月起始收益率%", "月末收益率日期", "月末3个月利率%", "月度持有回报%"],
        (
            [cash["dates"][i], cash["yields"][i], cash["dates"][i + 1], cash["yields"][i + 1], x]
            for i, x in enumerate(cash["monthly"])
        ),
    )


def read_json(path):
    return json.loads(path.read_bytes())


def export(target, folder):
    if target.exists() or target.is_symlink():
        raise Problem("请指定新目录")
    data = read(folder)
    if data is None:
        raise Problem("本机尚无历史研究")
    tape = open_funds(directory(folder))
    if tape.fingerprint != data["market"] or tape.meta["parent"] != data["priceArchive"]:
        raise Problem("封存的基金快照与结果不匹配")
    snap = Snapshot(directory(folder) / "data")
    for k in snap.manifest:
        snap.raw(k)
    if hashlib.sha256(dump(snap.manifest).encode()).hexdigest() != data["sources"]:
        raise Problem("来源和结果不匹配")
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        dest = Path(tmp) / "study"
        dest.mkdir(mode=0o700)
        (dest / "cycle.json").write_text(dump(data) + "\n", encoding="utf-8", newline="\n")
        (dest / "sources.json").write_text(
            dump(snap.manifest) + "\n", encoding="utf-8", newline="\n"
        )
        (dest / "protocol.json").write_bytes(RAW)
        (dest / "研究说明.md").write_text(
            (WEB.parent / "docs/long-history.md").read_text(encoding="utf-8"),
            encoding="utf-8",
            newline="\n",
        )
        (dest / "verify.py").write_bytes(
            Path(__file__).with_name("check_cycle_tables.py").read_bytes()
        )
        history_tables(dest, data)
        execution_tables(dest, data)
        for name, records in bond_lot_tables(tape, data).items():
            fields = list(records[0])
            table(dest, name, fields, ([r[k] for k in fields] for r in records))
        render(dest, data)
        (dest / "SHA256SUMS").write_text(
            "".join(f"{digest(p)}  {p.name}\n" for p in sorted(dest.iterdir())),
            encoding="utf-8",
            newline="\n",
        )
        print(verify(dest))
        archive = Path(tmp) / "QuantAgent-long-history.zip"
        with zipfile.ZipFile(archive, "w") as z:
            for p in sorted(dest.iterdir()):
                item = zipfile.ZipInfo(p.name, (2026, 12, 28, 0, 0, 0))
                item.external_attr = 0o600 << 16
                z.writestr(
                    item, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=7
                )
        os.rename(archive, dest / archive.name)
        if target.exists() or target.is_symlink():
            raise Problem("目标目录已存在")
        os.rename(dest, target)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="导出离线长周期研究、表格和复核工具")
    parser.add_argument("--to", type=Path, required=True)
    target = parser.parse_args().to
    export(target, home())
    print("研究结果已导出", target / "index.html")
