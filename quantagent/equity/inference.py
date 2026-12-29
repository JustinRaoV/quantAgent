"""Multiple-testing diagnostics and training-only, constrained signal selection."""

from __future__ import annotations

from itertools import combinations

import numpy as np

from .census import (
    FIELDS,
    FILLED,
    GROUP,
    IC,
    LARGE,
    MATCH,
    NAMES,
    SPREAD,
    TOTAL,
    TURN,
    VALUE_SPREAD,
)
from .fundamentals import CATALOG
from .neutral import PROTOCOL as P


def finite(value, precision=7):
    return round(float(value), precision) if np.isfinite(value) else None


def mean(data, axis=0):
    count = np.isfinite(data).sum(axis=axis)
    return np.where(count > 0, np.nansum(data, axis=axis) / np.maximum(1, count), np.nan)


def adjust(probabilities, *, arbitrary=False):
    """Benjamini-Hochberg (and Benjamini-Yekutieli as a dependence sensitivity).

    Every hypothesis counts, even empty columns. No choice of sign after the fact.
    """
    n = len(probabilities)
    p = np.asarray(probabilities, dtype=float)
    order = np.argsort(p)
    factor = np.sum(1 / np.arange(1, n + 1)) if arbitrary else 1
    scaled = np.where(np.isfinite(p[order]), p[order], 1) * n * factor / np.arange(1, n + 1)
    result = np.empty(n)
    result[order] = np.minimum(1, np.minimum.accumulate(scaled[::-1])[::-1])
    result[~np.isfinite(p)] = np.nan
    return result


def bootstrap(values, *, seed, draws, block):
    """Circular moving-block resamples of whole months, common draws across all signals.

    Percentile intervals and a two-sided, centered bootstrap test of a zero mean.
    Reproduce the observed missingness in each resampled block.
    """
    n, k = values.shape
    rng = np.random.default_rng(seed)
    starts = rng.integers(n, size=(draws, (n + block - 1) // block))
    slots = (starts[:, :, None] + np.arange(block)) % n
    slots = slots.reshape(draws, -1)[:, :n]
    weights = np.zeros((draws, n))
    np.add.at(weights, (np.arange(draws)[:, None], slots), 1)
    ok = np.isfinite(values)
    mu = mean(values)
    den = weights @ ok.astype(float)
    with np.errstate(all="ignore"):
        sampled = weights @ np.where(ok, values, 0) / den
    out = np.full((k, 3), np.nan)
    for j in range(k):
        if ok[:, j].sum() < 12 or np.nanstd(values[:, j]) < 1e-10:
            continue
        x = sampled[:, j]
        x = x[np.isfinite(x)]
        p = (1 + np.sum(np.abs(x - mu[j]) >= abs(mu[j]))) / (1 + len(x))
        out[j, :2] = np.quantile(x, [0.025, 0.975])
        out[j, 2] = p
    return np.column_stack((out, adjust(out[:, 2]), adjust(out[:, 2], arbitrary=True)))


def summarize(periods, stats, *, infer=True):
    n = len(periods)
    pools = np.array([max(v["pool"], 1) for v in periods])
    years = np.array([v["entry"][:4] for v in periods])
    series = stats[:, :, IC]
    fresh = np.array([p.get("age", 0) <= 365 for p in periods])
    out = {}
    if infer:
        spec = P["confidence"]
        tests = bootstrap(series, seed=spec["seed"], draws=spec["draws"], block=spec["block"])
        vw = bootstrap(
            stats[:, :, VALUE_SPREAD], seed=spec["seed"], draws=spec["draws"], block=spec["block"]
        )
    for j, k in enumerate(FIELDS):
        v = stats[:, j, :]
        valid = np.isfinite(series[:, j])
        x = series[valid, j]
        sd = float(x.std(ddof=1)) if len(x) > 1 else 0
        yearly = {}
        for y in np.unique(years):
            z = series[valid & (years == y), j]
            if len(z) >= 6:
                yearly[str(y)] = finite(z.mean())
        row = dict(
            periods=n,
            valid=int(len(x)),
            ic=finite(x.mean()) if len(x) else None,
            ir=finite(x.mean() / sd) if sd > 1e-10 else None,
            positive=finite(100 * np.mean(x > 0), 3) if len(x) else None,
            years=yearly,
            coverage=finite(100 * np.mean(v[:, NAMES] / pools), 4),
            average_n=finite(np.mean(v[:, TOTAL]), 1),
            spread=finite(mean(v[:, SPREAD])),
            pairs=int(np.isfinite(v[:, SPREAD]).sum()),
            groups=[finite(a) for a in mean(v[:, GROUP:])],
            turnover=finite(mean(v[:, TURN]), 3),
        )
        if infer:
            row.update(zip(("low", "high", "p", "q", "by"), map(finite, tests[j]), strict=True))
            row.update(
                weighted=finite(mean(v[:, VALUE_SPREAD])),
                weighted_n=int(np.isfinite(v[:, VALUE_SPREAD]).sum()),
                weighted_low=finite(vw[j, 0]),
                weighted_high=finite(vw[j, 1]),
                weighted_q=finite(vw[j, 3]),
                recent_n=int(np.sum(fresh & valid)),
                recent=finite(mean(v[fresh, IC])),
                matched=finite(mean(v[:, MATCH])),
                ex_small=finite(mean(v[:, LARGE])),
                entered=finite(mean(v[:, FILLED])),
            )
        out[k] = row
    return out


def long_only(mu, cov):
    """Tangency portfolio on the positive orthant for <=8 signals, then shrink to equal."""
    n = len(mu)
    if n < 2:
        return np.ones(n)
    best = np.full(n, 1 / n)
    value = 0.0
    for width in range(1, n + 1):
        for subset in combinations(range(n), width):
            idx = np.array(subset)
            sub = mu[idx]
            x = np.linalg.solve(cov[np.ix_(idx, idx)], sub)
            if np.any(x <= 0):
                continue
            score = float(x @ sub)
            if score > value:
                value = score
                best = np.zeros(n)
                best[idx] = x / x.sum()
    prior = P["weight"]["equal_prior"]
    target = prior / n + (1 - prior) * best
    cap = max(P["weight"]["cap_pct"] / 100, 1 / n)
    # Euclidean projection onto a capped simplex. The prior leaves every weight positive.
    for _ in range(n):
        if max(target) <= cap + 1e-12:
            break
        free = target < cap
        excess = np.sum(np.maximum(target - cap, 0))
        target = np.minimum(target, cap)
        if np.any(free):
            target[free] += excess / free.sum()
    return target / target.sum()


def allocate(weights):
    """Largest remainders in hundredths of a percent; always exactly 100.00%."""
    scaled = weights * 10000
    units = np.floor(scaled).astype(int)
    units[np.argsort(units - scaled, kind="stable")[: 10000 - units.sum()]] += 1
    return [float(n) / 100 for n in units]


def train(sample, design):
    """No argument other than the (purged) training panel and declared rules is accessible."""
    summary = summarize(sample.periods, sample.adjusted, infer=False)
    correlations = mean(sample.correlations)
    screen = P["screen"]
    reasons = {}
    selected = []
    ordered = sorted(
        FIELDS, key=lambda k: (-(summary[k]["ir"] if summary[k]["ir"] is not None else -1000), k)
    )
    for k in ordered:
        r = summary[k]
        years = list(r["years"].values())
        if design.candidates and k not in design.candidates:
            why = "outside"
        elif r["valid"] < max(
            screen["min_training_months"], r["periods"] * screen["min_valid_pct"] / 100
        ):
            why = "months"
        elif r["coverage"] < design.coverage:
            why = "coverage"
        elif r["ic"] is None or r["ir"] is None or r["ic"] < design.min_ic:
            why = "ic"
        elif r["spread"] is None or r["spread"] <= 0:
            why = "spread"
        elif (
            not years
            or 100 * sum(x > 0 for x in years) < len(years) * screen["min_positive_years_pct"]
        ):
            why = "unstable"
        else:
            overlap = [(key, correlations[FIELDS.index(k), FIELDS.index(key)]) for key in selected]
            conflict = next(
                (
                    (other, v)
                    for other, v in overlap
                    if not np.isfinite(v) or abs(v) >= design.correlation
                ),
                None,
            )
            if conflict:
                other, v = conflict
                reasons[k] = {"reason": "related", "peer": other, "correlation": finite(v)}
                continue
            if sum(CATALOG[f][4] == CATALOG[k][4] for f in selected) >= screen["max_per_family"]:
                why = "family"
            elif len(selected) >= design.factor_count:
                why = "limit"
            else:
                selected.append(k)
                why = "selected"
        reasons[k] = {"reason": why}
    pos = [FIELDS.index(k) for k in selected]
    x = sample.adjusted[:, pos, IC]
    complete = x[np.isfinite(x).all(axis=1)]
    count = len(selected)
    equal = np.ones(count) / max(count, 1)
    weights = equal.copy()
    enough = len(complete) >= max(24, 4 * count)
    fallback = not enough or count < 2
    if not fallback:
        cov = np.cov(complete, rowvar=False, ddof=1)
        shrink = P["weight"]["covariance_shrinkage"]
        cov = (1 - shrink) * cov + shrink * np.diag(np.diag(cov))
        cov += np.eye(count) * max(1e-10, 1e-6 * np.trace(cov) / count)
        mu = complete.mean(axis=0)
        weights = long_only(mu, cov)
    return dict(
        fields=selected,
        equal=allocate(equal),
        shrunk=allocate(weights),
        fallback=fallback,
        reasons=reasons,
        months=len(sample.periods),
        joint=int(len(complete)) if count else 0,
        from_day=sample.periods[0]["entry"],
        through=sample.periods[-1]["end"],
        correlations=[[finite(v, 5) for v in row] for row in correlations],
    )
