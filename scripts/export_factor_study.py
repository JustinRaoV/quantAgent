"""Reproduce the frozen A-share comparison. Reads public series and the two standard results only.

    python -m scripts.export_factor_study --to /new/private/folder

The eight additional simulations are diagnostics. They never alter a preset, custom
trial or a real portfolio. The HTML has no runtime network dependencies.
"""

import argparse
import csv
import hashlib
import json
import os
import tempfile
from pathlib import Path

from quantagent.db import Problem, dump, home
from quantagent.equity.census import FIELDS, Design, scan
from quantagent.equity.experiments import analyze, key_for
from quantagent.equity.fundamentals import CATALOG
from quantagent.equity.neutral import PROTOCOL
from quantagent.equity.service import Library
from quantagent.equity.study_checks import (
    POOLS,
    VARIANTS,
    VERSIONS,
    check_path,
    compare_pairs,
    conjunction,
)
from quantagent.equity.trials import Trials

PHASES = {"train": "训练", "validation": "验证", "holdout": "留出", "continuous": "跨年重估"}
FRIENDLY = {
    "outside": "不在候选池",
    "months": "有效月份不足",
    "coverage": "覆盖不足",
    "ic": "均值或波动不达标",
    "spread": "分组差非正",
    "unstable": "年度不稳",
    "related": "高相关或共同观测不足",
    "family": "同类已满",
    "limit": "名额已满",
    "selected": "训练入选",
}


def run(library):
    trials = Trials(library)
    tape = library.market()
    for pool, params in VERSIONS.items():
        baseline = trials.read(pool)
        if not baseline:
            raise Problem("需先运行 study-factors 计算两套预设")
        yield pool, "base", baseline
        for scenario, (title, changes) in list(VARIANTS.items())[1:]:
            print(POOLS[pool], title, flush=True)
            design = Design(**{**params.model_dump(), **changes})
            panel = scan(tape, design)
            yield pool, scenario, json.loads(dump(analyze(tape, design, panel)))


def collect(tape, reports):
    facts = {}
    factors = []
    runs = []
    omissions = []
    histories = []
    curves = []
    weights = []
    matrix = []
    pairs = []
    configs = {}
    for key, case, report in reports:
        d = Design(**{**VERSIONS[key].model_dump(), **VARIANTS[case][1]})
        if report["id"] != key_for(tape, d) or report["fingerprint"] != tape.fingerprint:
            raise Problem("对比结果与数据或参数版本不符")
        if case in facts.get(key, {}):
            raise Problem("重复的场景")
        fit = report["fit"]
        ids = report["id"]
        configs[ids] = dict(
            design=report["design"],
            frozen=report["frozen"],
            version=report["version"],
            fields=fit["fields"],
            weights=fit["shrunk"],
        )
        title = [POOLS[key], VARIANTS[case][0]]
        share = dict(zip(fit["fields"], fit["shrunk"], strict=True))
        metrics = {}
        scenarios = {}
        for field in FIELDS:
            meta = CATALOG[field]
            training, val, out = [
                report["phases"][s]["adjusted"][field] for s in ("train", "validation", "holdout")
            ]
            reason = fit["reasons"][field]
            note = FRIENDLY[reason["reason"]]
            if "peer" in reason:
                note += " · " + CATALOG[reason["peer"]][0]
            fields = [
                out[q]
                for q in (
                    "ic",
                    "low",
                    "high",
                    "p",
                    "q",
                    "by",
                    "coverage",
                    "spread",
                    "matched",
                    "entered",
                    "ex_small",
                    "weighted",
                    "weighted_low",
                    "weighted_high",
                    "weighted_q",
                    "weighted_n",
                    "valid",
                    "positive",
                    "turnover",
                )
            ]
            factors.append(
                [
                    *title,
                    field,
                    meta[0],
                    meta[4],
                    meta[1],
                    training["ic"],
                    training["ir"],
                    val["ic"],
                    val["recent"],
                    *fields,
                    int(out["confirmed"]),
                    note,
                    share.get(field, 0),
                    ids,
                ]
            )
            metrics[field] = dict(
                train=training["ic"],
                val=val["ic"],
                val_recent=val["recent"],
                note=note,
                weight=share.get(field),
                **{
                    k: out[k]
                    for k in (
                        "ic",
                        "low",
                        "high",
                        "p",
                        "q",
                        "by",
                        "confirmed",
                        "coverage",
                        "spread",
                        "weighted",
                        "weighted_q",
                        "ex_small",
                        "valid",
                        "entered",
                    )
                },
            )
        portfolios = {**report["portfolios"], "continuous": report["continuous"]}
        for phase, items in portfolios.items():
            pack = []
            for item in items:
                check_path(item)
                t = item["result"]
                label = report["labels"][item["key"]]
                take = (
                    "start",
                    "end",
                    "ending",
                    "return_pct",
                    "cagr",
                    "max_drawdown",
                    "volatility",
                    "sharpe",
                    "worst_month",
                    "trade_count",
                    "trade_cost",
                    "mean_cash",
                    "turnover_year",
                )
                runs.append(
                    [
                        *title,
                        PHASES[phase],
                        item["key"],
                        label,
                        *[t[k] for k in take],
                        item["stress"]["return_pct"],
                        (item.get("frozen") or {}).get("return_pct"),
                        ids,
                        t["run_id"],
                    ]
                )
                small = {k: t[k] for k in take}
                if case == "base":
                    small.update(
                        curve=[[v[0], v[1], v[2]] for v in t["curve"]],
                        frozen=(item.get("frozen") or {}).get("return_pct"),
                    )
                    for day, money, dd, cash in t["curve"]:
                        curves.append(
                            [title[0], PHASES[phase], label, day, money, dd, cash, t["run_id"]]
                        )
                pack.append(
                    dict(**small, key=item["key"], label=label, stress=item["stress"]["return_pct"])
                )
                for field, v in item.get("omissions", {}).items():
                    omissions.append(
                        [
                            *title,
                            PHASES[phase],
                            CATALOG[field][0],
                            v["without"],
                            v["added"],
                            v["drawdown"],
                            v["cost"],
                            v["mean"],
                            v["low"],
                            v["high"],
                            v["q"],
                            v["by"],
                            v["run_id"],
                        ]
                    )
            scenarios[phase] = pack
        record = dict(metrics=metrics, selected=fit["fields"], portfolios=scenarios, id=ids)
        if case == "base":
            a = fit["correlations"]
            record["pairs"] = {}
            for phase, items in portfolios.items():
                record["pairs"][phase] = compare_pairs(items)
                for v in record["pairs"][phase]:
                    pairs.append(
                        [
                            title[0],
                            PHASES[phase],
                            report["labels"][v["key"]],
                            report["labels"][v["other"]],
                            *[
                                v[k]
                                for k in (
                                    "n",
                                    "wins",
                                    "ties",
                                    "mean",
                                    "low",
                                    "high",
                                    "p",
                                    "q",
                                    "by",
                                    "corr",
                                )
                            ],
                            ids,
                        ]
                    )
            record.update(
                matrix=a,
                fields=FIELDS,
                removed={
                    part: next((x["omissions"] for x in items if "omissions" in x), {})
                    for part, items in report["portfolios"].items()
                },
            )
            record["annual"] = []
            for f in report["folds"]:
                desc = " / ".join(
                    f"{CATALOG[k][0]} {w}%" for k, w in zip(f["fields"], f["weights"], strict=True)
                )
                record["annual"].append(
                    dict(
                        year=f["year"],
                        through=f["through"],
                        desc=desc,
                        net={k: x["return_pct"] for k, x in f["tested"].items()},
                    )
                )
                for strategy, s in f["tested"].items():
                    weights.append(
                        [
                            title[0],
                            f["year"],
                            f["through"],
                            desc,
                            strategy,
                            s["months"],
                            s["return_pct"],
                            s["max_drawdown"],
                            s["trade_cost"],
                            ids,
                        ]
                    )
            for i, label in enumerate(FIELDS):
                matrix.append([title[0], label, CATALOG[label][0], *a[i]])
            for v in report["periods"]:
                for j, k in enumerate(FIELDS):
                    histories.append(
                        [
                            title[0],
                            PHASES.get(v["phase"], "隔离"),
                            v["signal"],
                            v["entry"],
                            v["end"],
                            k,
                            v["ic"][j],
                            v["raw_ic"][j],
                            v["spread"][j],
                            v["n"][j],
                            v["pool"],
                            v["blocked"],
                            v["missing"],
                            v["issued"],
                            v["unknown_industry"],
                            v["age"],
                        ]
                    )
        facts.setdefault(key, {})[case] = record
    if set(facts) != set(POOLS) or any(set(v) != set(VARIANTS) for v in facts.values()):
        raise Problem("研究范围不完整")
    joint = conjunction(
        {
            POOLS[k] + " · " + VARIANTS[case][0]: facts[k][case]["metrics"]
            for k in POOLS
            for case in VARIANTS
        }
    )
    combined = [
        [
            k,
            CATALOG[k][0],
            CATALOG[k][4],
            v["n"],
            v["passes"],
            v["conservative"],
            v["smallest"],
            v["weakest"],
            v["p"],
            v["q"],
            v["by"],
            int(v["sign"]),
        ]
        for k, v in joint.items()
    ]
    return dict(
        web=dict(
            results=facts,
            joint=joint,
            pools=POOLS,
            variants={k: v[0] for k, v in VARIANTS.items()},
            catalog=CATALOG,
            sha=tape.fingerprint,
            through=PROTOCOL["end"],
        ),
        settings=dict(
            protocol=PROTOCOL,
            configs=configs,
            data=tape.fingerprint,
            disclosures=tape.financial.summary["fingerprint"],
            filing_sources=tape.financial.summary["sources"],
            filing_dates={
                k: tape.financial.summary[k]
                for k in ("first", "latest", "through", "collected", "versions")
            },
            prices=tape.meta["fingerprint"],
            public_market={
                k: tape.summary[k]
                for k in (
                    "first",
                    "last",
                    "stocks",
                    "delisted",
                    "etfs",
                    "retired_etfs",
                    "edition",
                    "source",
                    "source_sha256",
                    "links",
                )
            },
            industry=report["industry_sha"],
            sources=report["sources"],
            diagnostics={
                "controls": {k: v[0] for k, v in VARIANTS.items()},
                "strategies": "Two-sided tests on aligned monthly return differences, adjusted over all unique pairs per market and phase.",
                "conjunction": "Largest two-sided IC p among 10 settings, missing = 1. Adjust over all 60 fields. Require the prescribed direction separately.",
                "post_hoc": [
                    "additional control settings",
                    "main-board breakpoints and value weighting",
                    "leave one out",
                    "continuous annual refitting",
                    "pairwise comparisons",
                    "conjunction",
                ],
            },
        ),
        tables={
            "conjunction": (
                "代码 指标 类别 有效设置数 BH及方向通过数 BY及方向通过数 最小留出IC 最大p对应设置 最大p 跨设置BH_q 跨设置BY_q 所有设置三段IC与组差均正".split(),
                combined,
            ),
            "paired": (
                "股票池 阶段 模拟方案 对照方案 月数 跑赢月数 持平月数 平均月差_百分点 月差下界 月差上界 p BH_q BY_q 月收益相关 实验编号".split(),
                pairs,
            ),
            "factors": (
                "股票池 口径 代码 指标 类别 方向 训练IC 训练ICIR 验证IC 验证IC_行业一年内 留出IC IC下界 IC上界 p BH_q BY_q 覆盖% 等权组差_百分点 同样本原始IC 可成交IC 去小市值IC 市值加权组差_百分点 加权下界 加权上界 加权BH_q 加权有效月 IC有效月 正IC占比% 高分组换出% 通过BH 训练结论 入选权重% 实验编号".split(),
                factors,
            ),
            "strategies": (
                "股票池 口径 阶段 代码 方案 起始 结束 期末资产 累计收益% 年化% 最大回撤% 年化波动% 夏普 最差月% 成交笔数 总成本 平均现金% 年双边换手倍 压力收益% 冻结首年收益% 实验编号 回放编号".split(),
                runs,
            ),
            "omissions": (
                "股票池 口径 阶段 移除项 移除后收益% 保留贡献_百分点 移除后最大回撤% 移除后成本 平均月差 月差下界 月差上界 BH_q BY_q 回放编号".split(),
                omissions,
            ),
            "years": (
                "股票池 年度 训练截止 重估权重 方案 月数 收益% 回撤% 成本 实验编号".split(),
                weights,
            ),
            "daily": ("股票池 阶段 方案 日期 模拟资产 回撤% 现金 回放编号".split(), curves),
            "monthly": (
                "股票池 阶段 信号日 开盘日 月末 指标 处理后IC 原始IC 处理后分组差 样本 基础池 开盘未买入 未知收益 行业公告 未知行业 公告距信号日天数".split(),
                histories,
            ),
            "correlations": (["股票池", "代码", "指标", *FIELDS], matrix),
        },
    )


def export(folder, data):
    folder = Path(folder).absolute()
    if folder.exists() or folder.is_symlink():
        raise Problem("请指定一个尚不存在的输出目录")
    template = Path(__file__).with_name("factor_study.html").read_text(encoding="utf-8")
    payload = dump(data["web"]).replace("<", r"\u003c")
    if template.count("__PUBLIC_RESULTS__") != 1:
        raise Problem("报告模板缺少数据槽")
    with tempfile.TemporaryDirectory(dir=folder.parent) as d:
        root = Path(d) / "report"
        root.mkdir(mode=0o700)
        (root / "index.html").write_text(
            template.replace("__PUBLIC_RESULTS__", payload), encoding="utf-8", newline="\n"
        )
        (root / "method.json").write_text(
            dump(data["settings"]) + "\n", encoding="utf-8", newline="\n"
        )
        for stem, (header, rows) in data["tables"].items():
            with (root / (stem + ".csv")).open("x", encoding="utf-8-sig", newline="") as f:
                writer = csv.writer(f)
                writer.writerow(header)
                for row in rows:
                    if len(row) != len(header):
                        raise Problem(stem + " 数据列与表头不一致")
                    writer.writerow(row)
        manifest = "".join(
            hashlib.sha256(p.read_bytes()).hexdigest() + "  " + p.name + "\n"
            for p in sorted(root.iterdir())
        )
        (root / "sha256.txt").write_text(manifest, encoding="utf-8", newline="\n")
        for p in root.iterdir():
            p.chmod(0o600)
        root.rename(folder)


if __name__ == "__main__":
    os.umask(0o077)
    parser = argparse.ArgumentParser(description="只读取公开历史数据，生成独立交互报告和核对表")
    parser.add_argument("--to", required=True, type=Path)
    target = parser.parse_args().to
    if target.exists() or target.is_symlink():
        parser.error("请使用未占用的目录")
    library = Library(home())
    tape = library.market()
    data = collect(tape, run(library))
    library.market(tape.fingerprint)
    export(target, data)
    print("已生成", target / "index.html")
