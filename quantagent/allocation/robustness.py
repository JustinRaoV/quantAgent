"""Post-study diagnostics. Never select hypotheses or amend the fixed comparison using these runs."""

from datetime import date, timedelta
from decimal import Decimal

from ..db import Problem
from ..equity.broker import anniversary
from ..equity.spec import Basket
from .attribution import rounded, run_book
from .design import BASE, CATALOG, PROTOCOL, mandate

# The 12 overlapping starts use the same 60 months of *length*, each with newly funded orders.
# Participation is a cap using lagged volume, not the observed fraction of the execution day's prints.
CAPS = ("0.05", "0.1", "1", "5")
STARTS = tuple(date(2021, i, 1) for i in range(1, 13))
ONE_YEAR = tuple(date(y, m, 1) for y in range(2021, 2026) for m in range(1, 13))
VERSION = "execution-and-starts-3"
# Hold training coefficients fixed. These change only execution-time eligibility and ranking.
STOCK_CHECKS = {
    "strict": dict(require_calendar=True),
    "size": dict(neutralize="size", max_per_industry=0),
    "flat": dict(neutralize="none", max_per_industry=0),
}


def cap_order(study, cap):
    if not isinstance(study, Basket):
        return study.model_copy(update={"participation_pct": Decimal(cap)})
    return study.model_copy(
        update={
            "sleeves": [
                s.model_copy(update={"study": cap_order(s.study, cap)}) for s in study.sleeves
            ]
        }
    )


def summary(run):
    curve = run["curve"]
    cash = [
        (float(p["cash"] + p["receivable"]) / float(p["value"]) if p["value"] > 0 else 0)
        for p in curve
    ]
    stats = run["stats"]
    return dict(
        start=run["start"],
        end=run["end"],
        run_id=run["run_id"],
        return_pct=float(stats["return_pct"]),
        ending=float(stats["ending"]),
        max_drawdown=float(stats["max_drawdown"]),
        trade_cost=float(stats["trade_cost"]),
        trades=stats["trade_count"],
        first_cash=rounded(100 * cash[0]),
        cash=rounded(100 * sum(cash) / len(cash)),
    )


def stock_controls(tape, spec):
    out = {}
    for name, options in STOCK_CHECKS.items():
        windows = {}
        for period, span in PROTOCOL["windows"].items():
            plan = mandate(spec, *span)
            updated = plan.selector.model_copy(update=options)
            candidate = plan.model_copy(update={"selector": updated})
            windows[period] = summary(run_book(candidate, tape))
        out[name] = windows
    return out


def first_year(tape, spec, day):
    """Start with cash at each origin. Never splice returns from an existing position."""
    end = anniversary(day, 12) - timedelta(days=1)
    replay = run_book(mandate(spec, day, end), tape)
    curve = replay["curve"]
    low = min(curve, key=lambda tick: tick["value"])
    previous = PROTOCOL["capital"]
    if (
        replay["start"].replace(day=1) != day
        or replay["end"].replace(day=1) != end.replace(day=1)
        or replay["stats"]["initial"] != previous
    ):
        raise Problem("起投检查的首尾月份或本金不一致")
    return dict(
        **summary(replay),
        lowest=float(low["value"]),
        low_date=low["day"],
        principal_loss=float(max(0, previous - low["value"])),
    )


def checks(tape, rows, progress):
    first = {}
    result = {}
    for n, (key, spec) in enumerate(CATALOG.items()):
        progress("另测起投日和成交上限 · " + spec["name"], 44 + n * 53 // len(CATALOG))
        full = mandate(spec, *PROTOCOL["windows"]["full"])
        caps = {}
        for cap in CAPS:
            run = run_book(cap_order(full, cap), tape)
            caps[cap] = summary(run)
            if cap == "0.1" and (
                caps[cap]["ending"] != rows[key]["full"]["ending"]
                or abs(caps[cap]["cash"] - rows[key]["full"]["cash"]) > 0.00001
            ):
                raise Problem("成交限制基线与原试验未对平")
            if key == BASE:
                signal = run["cycles"][0]["signal"]
                first[cap] = [
                    {
                        k: o[k]
                        for k in (
                            "symbol",
                            "quantity",
                            "open",
                            "value",
                            "volume_cap",
                            "day",
                            "reason",
                        )
                    }
                    for o in run["orders"]
                    if o["cycle"] == signal
                ]
        starts = []
        for day in STARTS:
            end = anniversary(day, 60) - timedelta(days=1)
            starts.append(summary(run_book(mandate(spec, day, end), tape)))
        short = [first_year(tape, spec, day) for day in ONE_YEAR]
        for x, year in zip(short[::12], rows[key]["years"][:5], strict=True):
            if x["ending"] != year["ending"] or x["max_drawdown"] != year["max_drawdown"]:
                raise Problem("首年投入与同年独立回放未对平")
        result[key] = dict(starts=starts, first_year=short, caps=caps)
        if spec["group"] == "stock" and spec["frequency"] == "monthly":
            result[key]["controls"] = stock_controls(tape, spec)
    return dict(version=VERSION, opening=first, rows=result)
