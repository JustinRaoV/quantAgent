"""All inputs are decimal monthly total returns. Reports use percentage points."""

from __future__ import annotations

from itertools import groupby

import numpy as np

from ..inference import intervals
from . import CAPITAL, PROTOCOL, add
from .parse import require


def pct(x, digits=5):
    return round(100 * float(x), digits)


def cagr(values, n):
    return float(values ** (12 / n) - 1)


def mix(panel, weights, periods, *, every=1, friction=0.0, override=None, phase=0):
    """Hold drifted weights between calendar rebalances. Charge each traded leg.

    The entry is funded from cash. No exit assumption, lending or use of the
    current month's return in setting the month's starting target.
    """
    w = np.array(list(weights.values()), dtype=np.float64) / 100
    require(abs(w.sum() - 1) < 1e-10 and np.all(w >= 0), "权重之和须为 100%")
    require(
        every in (1, 3, 6, 12) and friction in (0, 1, 2) and 0 <= phase < every, "调仓及成本参数"
    )
    risky = np.array([k != "cash" for k in weights], dtype=float)
    override = override or {}
    matrix = np.column_stack(
        [override[k] if k in override else panel.take(k, periods) for k in weights]
    )
    require(
        len(matrix) == len(periods) > 0 and np.isfinite(matrix).all() and np.min(matrix) > -1,
        "持有期",
    )
    if every == 1 and not friction:
        return matrix @ w
    roll = np.ones(len(matrix))
    current = np.zeros_like(w)
    for i, (m, r) in enumerate(zip(periods, matrix, strict=True)):
        if not i or (int(m[-2:]) - 1) % every == phase:
            # Self-financing fee estimate, charged against capital before the returns accrue.
            ratio = 1.0
            for _ in range(5):
                ratio = 1 - friction * 0.0004 * (abs(ratio * w - current) @ risky)
            roll[i] *= ratio
            current = w
        pos = current * (1 + r) * (1 - 0.004 * friction) ** (risky / 12)
        post = pos.sum()
        require(post > 0, "组合价值归零")
        roll[i] *= post
        current = pos / post
    return roll - 1


def stats(returns):
    wealth = np.r_[1.0, np.cumprod(1.0 + np.asarray(returns))]
    require(len(wealth) > 1 and np.isfinite(wealth).all() and np.all(wealth > 0), "净值")
    high = np.maximum.accumulate(wealth)
    return wealth, wealth / high - 1.0


def peak_detail(wealth, dd, periods):
    days = [add(periods[0], -1), *periods]
    lo = int(dd.argmin())
    hi = int(np.flatnonzero(dd[: lo + 1] >= -1e-12)[-1])
    past = np.flatnonzero(dd[lo:] >= -1e-12)
    recovery = lo + int(past[0]) if len(past) else None
    tick = np.arange(len(dd))
    elapsed = tick - np.maximum.accumulate(np.where(dd >= -1e-12, tick, 0))
    j = int(elapsed.argmax())
    duration = int(elapsed[j])
    base = j - duration
    return dict(
        peak=days[hi],
        trough=days[lo],
        recovered=days[recovery] if recovery is not None else None,
        peakBalance=round(CAPITAL * float(wealth[hi]), 2),
        troughBalance=round(CAPITAL * float(wealth[lo]), 2),
        underwater=duration,
        waitFrom=days[base],
        waitTo=days[j + 1] if j < len(periods) else None,
        openMonths=int(elapsed[-1]),
    )


def measure(x, periods, *, prices=None, detail=False):
    x = np.asarray(x)
    n = len(x)
    require(n == len(periods) > 0, "观察数")
    wealth, dd = stats(x)
    result = dict(
        total=pct(wealth[-1] - 1),
        cagr=pct(cagr(wealth[-1], n)),
        drawdown=pct(dd.min()),
        vol=pct(x.std(ddof=1) * np.sqrt(12)) if n > 1 else None,
        final=round(CAPITAL * float(wealth[-1]), 2),
    )
    if detail:
        result.update(peak_detail(wealth, dd, periods))
        result.update(
            worst=pct(x.min()), worstAt=periods[int(x.argmin())], down=int(sum(x < 0)), months=n
        )
    if prices is not None:
        require(len(prices) == len(wealth) and min(prices) > 0, "物价指数")
        real = wealth * prices[0] / prices
        result.update(
            real=pct(cagr(real[-1], n)),
            realFinal=round(CAPITAL * float(real[-1]), 2),
            realDD=pct(np.min(real / np.maximum.accumulate(real) - 1)),
        )
    return result


def rolling(x, periods, h, prices=None, *, include=False):
    if len(periods) < h:
        return None
    v, _ = stats(x)
    ratios = v[h:] / v[:-h]
    rates = ratios ** (12 / h) - 1
    j = int(rates.argmin())
    low, q10, mid, q90, high = np.quantile(rates, [0, 0.10, 0.50, 0.90, 1])
    # Adjacent start months overlap heavily. Count the disjoint windows starting at index zero as well.
    result = dict(
        h=h,
        n=len(rates),
        disjoint=len(rates[::h]),
        disjointLoss=int(sum(rates[::h] < 0)),
        start=periods[j],
        end=periods[j + h - 1],
        minimum=pct(low),
        median=pct(mid),
        maximum=pct(high),
        p10=pct(q10),
        p90=pct(q90),
        loss=int(sum(rates < 0)),
        balance=round(CAPITAL * float(ratios[j]), 2),
    )
    if prices is not None:
        real = ratios * prices[:-h] / prices[h:]
        j2 = int(real.argmin())
        result.update(
            realLoss=int(sum(real < 1)),
            realMin=pct(cagr(real[j2], h)),
            realStart=periods[j2],
            realEnd=periods[j2 + h - 1],
            realBalance=round(CAPITAL * float(real[j2]), 2),
        )
    if include:
        result["rates"] = np.round(rates * 100, 5).tolist()
    return result


def returns_by_year(x, periods):
    return {
        year: pct(np.prod(1 + x[list(idx)]) - 1)
        for year, idx in groupby(range(len(periods)), lambda i: periods[i][:4])
    }


def joint(paths):
    config = PROTOCOL["tests"]
    settings = dict(seed=config["seed"], resamples=config["draws"], alpha=0.05)
    obs = np.column_stack([(paths[a] - paths[b]) * 1200 for a, b in config["pairs"]])
    contrasts = [
        dict(candidate=a, control=b, difference=round(float(z), 6), bands=[])
        for (a, b), z in zip(config["pairs"], obs.mean(axis=0), strict=True)
    ]
    for size in config["blocks"]:
        bands, _ = intervals(obs, size, settings=settings)
        for row, band in zip(contrasts, bands, strict=True):
            row["bands"].append(dict(block=size, **band) if band else None)
    return contrasts


def quantiles(x):
    """Distribution within an ex-post state. No multiplication across separate episodes."""
    if len(x) == 0:
        return None
    a = np.asarray(x)
    return dict(
        n=len(a),
        avg=pct(a.mean()),
        median=pct(np.median(a)),
        low=pct(a.min()),
        high=pct(a.max()),
        losses=int(sum(a < 0)),
    )


def relation(a, b):
    if len(a) < 3 or np.std(a) == 0 or np.std(b) == 0:
        return None
    return round(float(np.corrcoef(a, b)[0, 1]), 5)
