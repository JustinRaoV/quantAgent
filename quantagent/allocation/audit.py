"""Offline independent checks of the reported paths, the fixed contest and physical prefixes."""

from __future__ import annotations

import json
from datetime import date

import numpy as np

from ..db import Problem, dump
from ..equity.simulation import simulate
from ..equity.spec import Basket
from ..equity.verification import past_only, portfolio_checks, validate_prefix
from .analysis import WINDOWS, analyze, identity
from .design import CATALOG, mandate


def path_checks(row, marks):
    values = np.asarray(marks, dtype=float) / 100
    initial = row["initial"]
    high = np.maximum.accumulate(np.r_[initial, values])[1:]
    actual = (values / high - 1).min() * 100
    risk = row["risk"]["rows"]
    loss = row["risk"]["decline"]
    if (
        len(values) != row["sessions"]
        or abs(actual - row["max_drawdown"]) > 1e-6
        or abs(values[-1] - row["ending"]) > 0.001
        or abs(initial * np.prod(1 + np.array(row["monthly"]) / 100) - values[-1]) > 0.001
        or abs(sum(v["peak_to_trough"] for v in risk) - loss) > 0.001
        or abs(loss / (row["risk"]["high_water"] or initial) * 100 - actual) > 1e-6
        or abs(sum(v["mean"] for v in risk) - 100) > 0.0001
        or abs(sum(v["pnl"] for v in risk) + initial - values[-1]) > 0.001
        or abs(sum(row["costs"].values()) - row["trade_cost"]) > 0.001
        or (row["volatility"] and abs(sum(v["risk"] for v in risk) - 100) > 0.001)
    ):
        raise Problem("资金、风险归因、月收益或回撤复核失败")
    return len(values)


def prefix(tape, trimmed, study):
    until = trimmed.dates[-1]
    if isinstance(study, Basket):
        _, _, checks, _ = portfolio_checks(study, tape, until, trimmed)
    else:
        full = simulate(study, tape)
        part = simulate(study.model_copy(update={"end": until}), trimmed)
        checks = validate_prefix(full, part)
    if not all(c["ok"] for c in checks.values()):
        raise Problem(f"{study.name} 截断至 {until} 后，信号、成交、权益或净值改变")
    return checks["signals"]["count"]


def verify(trials, tape):
    old = trials._load("allocation")
    if not old or old["id"] != identity(tape):
        raise Problem("未找到本版行情的资产配置研究，请先重算")
    with trials._exclusive():
        fresh = json.loads(dump(analyze(trials.library, trials)))
        for k in (
            "rows",
            "tests",
            "paths",
            "calendar",
            "diagnostics",
            "refits",
            "main_id",
            "sensitivities",
        ):
            if fresh[k] != old[k]:
                raise Problem(f"研究复算与已发布的 {k} 不一致")
        days = signals = prefixes = 0
        for k, row in old["rows"].items():
            for w in WINDOWS:
                days += path_checks(row[w], old["paths"][k][w])
        dates = []
        for cutoff in ("2022-05-09", "2023-12-31", "2024-10-08", "2025-10-31"):
            trimmed = past_only(tape, tape.before_or_on(date.fromisoformat(cutoff)))
            dates.append(trimmed.dates[-1])
            for k, item in CATALOG.items():
                if cutoff != "2023-12-31" and k not in (
                    "dual.monthly",
                    "erc.monthly",
                    "trend.monthly",
                    "stock25.monthly",
                    "plus",
                    "inverse.monthly",
                    "weather.annual",
                    "rotate.quarterly",
                ):
                    continue
                signals += prefix(tape, trimmed, mandate(item, *WINDOWS["full"]))
                prefixes += 1
        trials.library.market(old["fingerprint"])
        return dict(
            id=old["id"],
            strategies=len(old["rows"]),
            sensitivity_runs=sum(
                len(x["starts"])
                + len(x["first_year"])
                + len(x["caps"])
                + sum(len(v) for v in x.get("controls", {}).values())
                for x in old["sensitivities"]["rows"].values()
            ),
            matched_tests=old["tests"]["contrasts"],
            days=days,
            signals=signals,
            cutoffs=dates,
            prefixes=prefixes,
            observation_matched=bool(
                fresh.get("observation") and old.get("observation") == fresh["observation"]
            ),
        )
