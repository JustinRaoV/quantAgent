"""Slow independent checks on installed historical research. No ledger access."""

from __future__ import annotations

from datetime import date

import numpy as np

from ..db import Problem, dump
from .census import FIELDS, HIGH, Design, scan
from .diagnostics import correlate, returns
from .experiments import compact, refits
from .inference import train
from .neutral import PROTOCOL, codes_at, industry
from .research import universe
from .signals import percentiles, section
from .simulation import simulate
from .spec import Mandate
from .verification import past_only, validate_prefix


def independent(tape, design, period):
    """Direct dense least-squares with dummies, deliberately not the fast partial regression."""
    trade = tape.before_or_on(date.fromisoformat(period["entry"]))
    last = tape.before_or_on(date.fromisoformat(period["end"]))
    pool = design.pool()
    i = trade - 1
    cut = section(tape, i, pool)
    ids = cut.base
    values = universe(tape, i, pool.selector, cut)
    public, g = industry(tape.dates[i], codes_at(tape, i)[ids])
    if public["issued"] >= period["signal"] or public["issued"] != period["issued"]:
        raise Problem("行业公告时点复核失败")
    y, _ = returns(tape, ids, trade, last, pool.buy_gap_pct)
    checks = 0
    cap = values["market_cap"]
    for field in ("volatility60", "dividend365", "pe_core", "pb", "q_core_yoy", "cash_margin"):
        k = FIELDS.index(field)
        x = values[field]
        take = (g > 0) & np.isfinite(x) & np.isfinite(cap) & (cap > 0)
        c = np.bincount(g[take], minlength=100)
        take &= c[g] >= PROTOCOL["min_group"]
        industry_dummies = (g[take, None] == np.unique(g[take])).astype(float)
        exposures = np.column_stack((industry_dummies, np.log(cap[take])))
        a = x[take]
        median = np.median(a)
        radius = 3 * 1.4826 * np.median(abs(a - median))
        if radius:
            a = a.clip(median - radius, median + radius)
        else:
            lo, hi = np.quantile(a, [0.025, 0.975])
            if hi > lo:
                a = a.clip(lo, hi)
        b = np.linalg.lstsq(exposures, a, rcond=None)[0]
        r = a - exposures @ b
        ic = correlate(percentiles(np.round(r / r.std(), 9), HIGH[k]), y[take])["ic"]
        expected = period["ic"][k]
        if (
            (ic is None) != (expected is None)
            or (ic is not None and abs(ic - expected) > 0.000012)
            or period["n"][k] != int(take.sum())
        ):
            raise Problem(f"{period['entry']} {field} 截面回归复核不一致")
        checks += 1
    return checks


def verify(service, tape):
    reports = {}
    for slot in ("all", "main"):
        report = service.read(slot)
        if not report:
            continue
        design = Design(**report["design"])
        fit = report["fit"]
        cutoff = date.fromisoformat(fit["through"])
        limited = past_only(tape, tape.before_or_on(cutoff))
        rescan = scan(limited, design.model_copy(update={"end": cutoff}))
        if dump(train(rescan, design)) != dump(fit):
            raise Problem("移除训练期之后的价格和披露导致入选结果变化")
        rows = report["periods"]
        n = sum(independent(tape, design, rows[j]) for j in (0, len(rows) // 2, -1))
        if any(row["issued"] >= row["signal"] or row["signal"] >= row["entry"] for row in rows):
            raise Problem("时点先后关系异常")
        totals = 0
        for split, portfolios in report["portfolios"].items():
            start = report["phases"][split]["from_day"]
            end = report["phases"][split]["through"]
            mid = [v for v in rows if start <= v["entry"] <= end]
            day = date.fromisoformat(mid[len(mid) // 2]["end"])
            clipped = past_only(tape, tape.before_or_on(day))
            for row in portfolios:
                study = Mandate(**row["study"])
                full = simulate(study, tape)
                values = compact(full)
                if any(dump(values[k]) != dump(row["result"][k]) for k in values):
                    raise Problem("归档策略与当前独立回放不符")
                prefix = simulate(study.model_copy(update={"end": day}), clipped)
                if not all(v["ok"] for v in validate_prefix(full, prefix).values()):
                    raise Problem("截断后订单、成交或组合净值不符")
                for field, detail in row.get("omissions", {}).items():
                    dropped = Mandate(**detail["study"])
                    if set(dropped.selector.fields) != set(study.selector.fields) - {field}:
                        raise Problem("移除因子与记录不一致")
                    counter = compact(simulate(dropped, tape), series=False)
                    if (
                        counter["return_pct"] != detail["without"]
                        or counter["run_id"] != detail["run_id"]
                    ):
                        raise Problem("因子移除复算失败")
                totals += 1
        split = date.fromisoformat(report["phases"]["validation"]["through"])
        clipped = past_only(tape, tape.before_or_on(split))
        partial = scan(clipped, design.model_copy(update={"end": split}))
        early_folds = []
        for fold in report["folds"]:
            year = fold["year"]
            if year > split.year:
                break
            fresh = train(partial.prior(date(year, 1, 1)), design)
            snapshot = dict(
                year=year,
                through=fresh["through"],
                fields=fresh["fields"],
                equal=fresh["equal"],
                weights=fresh["shrunk"],
            )
            if any(fold[k] != v for k, v in snapshot.items()):
                raise Problem("截断历史后年度重估权重发生变化")
            early_folds.append(snapshot)
        for row in report["continuous"]:
            study = Mandate(**row["study"])
            full = simulate(study, tape, yearly=refits(design, report["folds"], row["key"]))
            early = simulate(
                study.model_copy(update={"end": split}),
                clipped,
                yearly=refits(design, early_folds, row["key"]),
            )
            if not all(v["ok"] for v in validate_prefix(full, early).values()):
                raise Problem("跨年持仓历史不一致")
            if any(dump(v) != dump(row["result"][k]) for k, v in compact(full).items()):
                raise Problem("年度回放结果不一致")
        reports[slot] = dict(
            carry_paths=len(report["continuous"]),
            training_cutoff=cutoff,
            train_months=len(rescan.periods),
            neutral_checks=n,
            tested_paths=totals,
            industry_sha=report["industry_sha"],
            id=report["id"],
        )
    if not reports:
        raise Problem("请先运行 study-factors")
    return reports
