"""Combine disjoint simulated cash accounts on a single pinned exchange calendar."""

from __future__ import annotations

import hashlib
from collections import Counter, defaultdict

from ..backtest import daily_correlations, month_table, percentage, performance
from ..db import Problem, dump
from ..ledger import ZERO
from .archive import Market
from .simulation import ENGINE, benchmark_path, participation, research_source, simulate
from .spec import Basket

COMPOSITE = ENGINE + "-portfolio"
BALANCES = ("cash", "receivable", "stock", "etf", "frozen")
TOTALS = (
    "turnover",
    "trade_count",
    "trade_cost",
    "blocked",
    "reviews",
    "delistings",
    "exchanges",
    "liquidations",
    "distributions",
)


def compose(spec: Basket, market: Market, *, observe=None, observe_close=None):
    start, end = market.interval(spec)
    days = market.dates[start : end + 1]
    totals = Counter()
    costs = Counter()
    same_day = defaultdict(lambda: [0, 0])
    positions = {}
    reference = None
    if spec.benchmark:
        reference, line = benchmark_path(market, spec.benchmark, start, end, spec.capital)
    records = []
    paths = []
    closes = [dict.fromkeys(BALANCES, ZERO) for _ in days]
    skipped = Counter()
    for k, study in enumerate(spec.investments()):
        try:
            run = (
                simulate(study, market, observe_close=observe_close)
                if observe_close
                else simulate(study, market)
            )
        except Problem as exc:
            raise Problem(f"「{study.name}」无法参与组合。{exc}") from exc
        if (
            tuple(v["day"] for v in run["curve"]) != tuple(days)
            or run["fingerprint"] != market.fingerprint
        ):
            raise Problem("子策略交易日或版本不一致")
        if observe:
            observe(study.name, run)
        stats = run["stats"]
        totals.update({key: stats[key] for key in TOTALS})
        costs.update(stats["costs"])
        for bar, combined in zip(run["curve"], closes, strict=True):
            for key in BALANCES:
                combined[key] += bar[key]
            combined["stale"] = bar["stale"] or combined.get("stale", False)
        for order in run["orders"]:
            if order["reason"]:
                skipped[order["reason"]] += 1
            else:
                same_day[order["day"], order["symbol"]][int(order["side"] == "buy")] += order[
                    "quantity"
                ]
        for p in run["positions"]:
            row = positions.setdefault(
                p["key"],
                dict(
                    key=p["key"],
                    symbol=p["symbol"],
                    kind=p["kind"],
                    shares=0,
                    value=ZERO,
                    pnl=ZERO,
                    members=[],
                    frozen=p["frozen"],
                ),
            )
            for field in ("shares", "value", "pnl"):
                row[field] += p[field]
            if p["shares"]:
                row["members"].append(dict(index=k, shares=p["shares"], value=p["value"]))
        paths.append([bar["value"] for bar in run["curve"]])
        records.append(
            dict(
                study=study.model_dump(),
                run_id=run["run_id"],
                stats=stats,
                curve=[
                    {
                        key: bar[key]
                        for key in ("day", "value", "return_pct", "drawdown", "cash", "receivable")
                    }
                    for bar in run["curve"]
                ],
                contribution=percentage(stats["pnl"] / spec.capital),
            )
        )
    values = [sum(points, ZERO) for points in zip(*paths, strict=True)]
    stats, curve = performance(days, values, spec.capital)
    if reference:
        for tick, base in zip(curve, line, strict=True):
            tick.update(benchmark=base["return_pct"], benchmark_drawdown=base["drawdown"])
    for tick, assets in zip(curve, closes, strict=True):
        if tick["value"] != assets["cash"] + assets["receivable"] + assets["stock"] + assets["etf"]:
            raise Problem("组合资产未对平")
        tick.update(assets)
    stats.update(
        **totals,
        costs=dict(costs),
        cash=closes[-1]["cash"],
        pending=closes[-1]["receivable"],
        frozen=closes[-1]["frozen"],
        stale_days=sum(b["stale"] for b in closes),
    )
    # Single accounts can fit yet together exceed the day's *entire* traded volume.
    stats["peak_participation"] = max(
        (
            participation(market, day, symbol, side, qty)
            for (day, symbol), amounts in sorted(same_day.items())
            for side, qty in zip(("sell", "buy"), amounts, strict=True)
            if qty
        ),
        key=lambda item: item["pct"],
        default=None,
    )
    if (
        sum((p["pnl"] for p in positions.values()), ZERO) != stats["pnl"]
        or sum((r["stats"]["pnl"] for r in records), ZERO) != stats["pnl"]
        or sum(costs.values(), ZERO) != stats["trade_cost"]
    ):
        raise Problem("子策略盈亏或费用未对平")
    for p in positions.values():
        p.update(
            contribution=percentage(p["pnl"] / spec.capital),
            weight=percentage(p["value"] / values[-1]) if values[-1] else 0,
        )
    conflicts = [
        dict(day=day, symbol=symbol, sold=sold, bought=bought)
        for (day, symbol), (sold, bought) in sorted(same_day.items())
        if sold and bought
    ]
    return dict(
        engine=COMPOSITE,
        run_id=hashlib.sha256(
            dump(
                [
                    COMPOSITE,
                    market.fingerprint,
                    spec.model_dump(),
                    [research_source(s.study) for s in spec.sleeves],
                ]
            ).encode()
        ).hexdigest(),
        start=days[0],
        end=days[-1],
        sessions=len(days),
        fingerprint=market.fingerprint,
        stats=stats,
        curve=curve,
        months=month_table(days, values, spec.capital),
        benchmark=reference,
        positions=sorted(positions.values(), key=lambda v: (-v["value"], -v["pnl"], v["symbol"])),
        members=records,
        correlations=daily_correlations(paths),
        conflicts=conflicts,
        skipped=dict(skipped),
    )
