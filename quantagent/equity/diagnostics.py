"""Ex-post tests. No module that ranks, allocates or trades imports this module."""

from __future__ import annotations

from statistics import fmean, stdev

import numpy as np

from ..db import Problem
from .archive import LISTED, PRICE_SCALE, TRADED, UNCERTAIN
from .signals import percentiles, section
from .simulation import boundary


def returns(tape, picks, start, last, gap, *, entries=False):
    """One unit of cash per candidate, attempted at the next open, measured at the next signal.

    No trading-cost, capacity, whole-lot or retained-position model here. It tests direction,
    not implementable profit. A failed opening entry remains cash. A non-merger delisting
    is a total loss. Unexplained actions are explicitly missing rather than imputed.
    """
    flags = tape.flags[start, picks]
    opening = tape.opening[start, picks].astype(np.int64)
    upper, lower = tape.upper[start, picks], tape.lower[start, picks]
    ref = tape.close[start - 1, picks].astype(np.int64)
    cent = PRICE_SCALE // 100
    ceiling = (ref * (10000 + int(gap * 100)) // (10000 * cent)) * cent
    enter = (
        ((flags & LISTED) != 0)
        & ((flags & TRADED) != 0)
        & (opening > 0)
        & (opening < upper)
        & (lower > 0)
        & (opening >= lower)
        & (opening <= ceiling)
    )
    for j, item in tape.actions.get(start, {}).items():
        if "split" in item or "placement" in item:
            enter[picks == j] = False
    unknown = (flags & UNCERTAIN) != 0
    enter &= ~unknown
    subsequent = tape.flags[start + 1 : last + 1, :][:, picks]
    unknown |= enter & np.any(subsequent & UNCERTAIN != 0, axis=0)
    multiple = np.ones(len(picks))
    multiple[enter] = tape.close[start, picks[enter]] / opening[enter]
    span = tape.change[start + 1 : last + 1, :][:, picks]
    multiple[enter] *= np.prod(1 + span[:, enter], axis=0)
    retired = enter & (tape.flags[last, picks] & LISTED == 0)
    for slot in np.flatnonzero(retired):
        j = picks[slot]
        swap = tape.assets[j].get("conversion")
        if not swap:
            multiple[slot] = 0
            continue
        # Until delivery the holder has a frozen claim valued at the old mark.
        if swap["available"] > tape.meta["dates"][last]:
            continue
        other = tape.lookup(swap["successor"])
        delivery = tape.meta["dates"].index(swap["available"])
        through = tape.flags[delivery : last + 1, other]
        if np.any((through & UNCERTAIN) != 0) or np.any((through & LISTED) == 0):
            unknown[slot] = True
            continue
        exit_day = tape.meta["dates"].index(tape.assets[j]["exit"])
        multiple[slot] *= (
            float(swap["received"])
            / float(swap["units"])
            * tape.close[delivery, other]
            / tape.close[exit_day - 1, j]
            * np.prod(1 + tape.change[delivery + 1 : last + 1, other])
        )
    result = (multiple - 1) * 100
    result[unknown] = np.nan
    if entries:
        return result, enter
    return result, int((~enter & ~unknown).sum())


def correlate(scores, outcomes):
    """Cross-sectional Spearman IC with midranks. All-tie samples have no coefficient."""
    valid = np.isfinite(outcomes)
    x = scores[valid]
    y = outcomes[valid]
    bins = np.minimum((percentiles(scores, True) / 20).astype(int), 4)[valid]
    groups = [y[bins == k] for k in range(5)]
    means = [round(float(v.mean()), 6) if len(v) else None for v in groups]
    ic = None
    if len(y) >= 5:
        a = percentiles(x, True) - 50
        b = percentiles(y, True) - 50
        divisor = np.linalg.norm(a) * np.linalg.norm(b)
        if divisor > 1e-9:
            ic = round(float(a @ b / divisor), 6)
    return dict(ic=ic, means=means, counts=[len(v) for v in groups])


def summary(rows, key):
    factors = [v["tests"][key] for v in rows]
    valid = [v["ic"] for v in factors if v["ic"] is not None]
    pairs = [v["means"] for v in factors if v["means"][0] is not None and v["means"][4] is not None]

    def average(xs):
        return round(fmean(xs), 6) if xs else None

    volatility = stdev(valid) if len(valid) > 1 else None

    return dict(
        ic=average(valid),
        ic_std=round(volatility, 6) if volatility is not None else None,
        ir=round(fmean(valid) / volatility, 6) if volatility and volatility > 1e-9 else None,
        turnover=average([v["turnover"] for v in factors if v.get("turnover") is not None]),
        valid=len(valid),
        positive=average([100 * (x > 0) for x in valid]),
        groups=[
            average([v["means"][k] for v in factors if v["means"][k] is not None]) for k in range(5)
        ],
        spread=average([v[4] - v[0] for v in pairs]),
        pairs=len(pairs),
    )


def diagnose(study, tape):
    if not study.selector or study.frequency == "once":
        raise Problem("因子检验需要多因子规则与至少两期调仓")
    start, end = tape.interval(study)
    checks = [start] + [
        i
        for i in range(start + 1, end + 1)
        if boundary(tape.dates[i], study.frequency) != boundary(tape.dates[i - 1], study.frequency)
    ]
    if len(checks) < 2:
        raise Problem("至少需要两期调仓。请延长区间或缩短调仓周期")
    rows = []
    # Only this retrospective audit gets to know who left the exchange during the test.
    seen = np.zeros(tape.stock_count, dtype=bool)
    departed = np.array(
        [a.get("exit", "9999") <= tape.meta["dates"][end] for a in tape.assets[: tape.stock_count]]
    )
    cases = {}
    keys = ["composite"] + [f.field for f in study.selector.factors]
    previous = {}
    for first, stop in zip(checks[:-1], checks[1:], strict=True):
        # Finalize universe and scores BEFORE asking for any realized prices.
        cut = section(tape, first - 1, study)
        seen[cut.picks] = True
        ranked = cut.picks[cut.order]
        retiring = np.flatnonzero(departed[ranked])
        for position in retiring:
            j = int(ranked[position])
            asset = tape.assets[j]
            record = cases.setdefault(
                j, dict(exit=asset["exit"], converted=bool(asset.get("conversion")), appearances=0)
            )
            record["appearances"] += 1
            if record.get("best", len(ranked) + 1) > position + 1:
                record.update(
                    best=int(position + 1),
                    signal=tape.dates[first - 1],
                    entry=tape.dates[first],
                    symbol=tape.code(j, first - 1),
                )
        outcomes, cash = returns(tape, cut.picks, first, stop - 1, study.buy_gap_pct)
        tests = {
            k: correlate(cut.score if k == "composite" else cut.ranks[k], outcomes) for k in keys
        }
        for k in keys:
            scores = cut.score if k == "composite" else cut.ranks[k]
            group = set(cut.picks[percentiles(scores, True) >= 80])
            last = previous.get(k)
            tests[k]["turnover"] = (
                round(100 * len(last - group) / len(last), 6) if last and group else None
            )
            previous[k] = group
        rows.append(
            dict(
                signal=tape.dates[first - 1],
                entry=tape.dates[first],
                end=tape.dates[stop - 1],
                size=len(cut.picks),
                base=len(cut.base),
                blocked=cash,
                missing=int(np.count_nonzero(~np.isfinite(outcomes))),
                tests=tests,
            )
        )
    return dict(
        fingerprint=tape.fingerprint,
        periods=rows,
        summary={k: summary(rows, k) for k in keys},
        universe=dict(
            ranked=int(seen.sum()),
            departed=sorted(cases.values(), key=lambda v: (v["best"], v["exit"], v["symbol"])),
        ),
    )
