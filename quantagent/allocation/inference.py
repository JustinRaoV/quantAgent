"""Matched monthly returns. One circular block draw across all contrasts, including stock controls."""

from __future__ import annotations

import math

import numpy as np

from ..db import Problem
from .design import BASE, PROTOCOL

CONFIG = PROTOCOL["inference"]


def intervals(excess, block, *, settings=CONFIG):
    """Studentize with the bootstrap SE of the mean; joint bands from centered max |t|."""
    x = np.asarray(excess, dtype=float)
    if x.ndim != 2 or not np.isfinite(x).all() or len(x) < 2 * block or block < 1:
        raise Problem("联合区间需要完整、对齐的月收益和足够的区块")
    n = len(x)
    mu = np.mean(x, axis=0)
    draws = settings["resamples"]
    rng = np.random.default_rng(settings["seed"] + block)
    start = rng.integers(0, n, size=(draws, math.ceil(n / block)))
    locations = ((start[..., None] + np.arange(block)) % n).reshape(draws, -1)[:, :n]
    freq = np.zeros((draws, n), dtype=np.int32)
    np.add.at(freq, (np.arange(draws)[:, None], locations), 1)
    null = freq @ (x - mu) / n
    sd = null.std(axis=0, ddof=1)
    scores = np.divide(np.abs(null), sd, out=np.zeros_like(null), where=sd > 1e-10)
    maximum = scores.max(axis=1)
    alpha = settings["alpha"]
    critical = float(np.quantile(maximum, 1 - alpha, method="higher"))
    out = []
    for j, (m, s) in enumerate(zip(mu, sd, strict=True)):
        band = None
        if s > 1e-10:
            statistic = abs(m / s)
            width = critical * s
            band = dict(
                low=round(float(m - width), 7),
                high=round(float(m + width), 7),
                se=round(float(s), 7),
                adjusted=(1 + int(np.sum(maximum >= statistic))) / (draws + 1),
                single=(1 + int(np.sum(scores[:, j] >= statistic))) / (draws + 1),
            )
        out.append(band)
    return out, critical


def paired(rows):
    base = rows[BASE]
    matches = [(k, BASE, "reference") for k in rows if k != BASE]
    matches.extend((k, r["pair"], "matched") for k, r in rows.items() if r.get("pair"))
    results = []
    excess = []
    for k, b, desc in matches:
        row = rows[k]
        control = rows[b]
        rr = row["late"]
        cb = control["late"]
        if (rr["start"], rr["end"]) != (base["late"]["start"], base["late"]["end"]) or len(
            rr["monthly"]
        ) != 35:
            raise Problem("后段配对月份不齐，未发布检验")
        x = np.subtract(rr["monthly"], cb["monthly"])
        excess.append(x)
        years = [
            round(a["return_pct"] - c["return_pct"], 6)
            for a, c in zip(row["years"], control["years"], strict=True)
        ]
        wins = sum(delta > 0 for delta in years)
        delta = {
            w: round(row[w]["return_pct"] - control[w]["return_pct"], 6)
            for w in PROTOCOL["windows"]
        }
        costs = {
            w: round(row[w]["stress"]["return_pct"] - control[w]["stress"]["return_pct"], 6)
            for w in PROTOCOL["windows"]
        }
        results.append(
            dict(
                kind=desc,
                candidate=k,
                control=b,
                monthly=round(float(np.mean(x)), 7),
                years=years,
                wins=wins,
                delta=delta,
                stress=costs,
                bands=[],
            )
        )
    critical = []
    for block in CONFIG["block_months"]:
        bands, value = intervals(np.array(excess).T, block)
        critical.append(value)
        for test, band in zip(results, bands, strict=True):
            test["bands"].append(band)
    for test in results:
        test["consistent"] = (
            test["wins"] >= 4
            and all(b is not None and b["low"] > 0 for b in test["bands"])
            and all(
                test[metric][w] > 0 for metric in ("delta", "stress") for w in ("early", "late")
            )
        )
        rows[test["candidate"]][test["kind"]] = test
    return dict(
        contrasts=len(results),
        critical=critical,
        passed=sum(t["consistent"] for t in results),
        methods=CONFIG,
        months=35,
    )
