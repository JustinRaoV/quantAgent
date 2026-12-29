"""Intramonth risk audit. Use only US closes already known by the mainland close."""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from datetime import date

import numpy as np

from . import END, PLANS, START, months, parse
from .metrics import measure, pct
from .parse import require
from .validation import linked


def marks(data, days, *, previous=False):
    ordered = sorted(data)
    output = []
    find = bisect_left if previous else bisect_right
    for d in days:
        j = find(ordered, d) - 1
        require(
            j >= 0 and 0 <= (date.fromisoformat(d) - date.fromisoformat(ordered[j])).days <= 8,
            "日度定价日期 " + d,
        )
        output.append(data[ordered[j]])
    out = np.asarray(output, dtype=float)
    require(np.isfinite(out).all() and out.min() > 0, "逐日价格")
    return out


def extremes(nav, days):
    loss = nav / np.maximum.accumulate(nav) - 1
    trough = int(loss.argmin())
    high = int(np.flatnonzero(loss[: trough + 1] >= -1e-12)[-1])
    back = np.flatnonzero(loss[trough:] >= -1e-12)
    return dict(
        drawdown=pct(loss[trough]),
        peak=days[high],
        trough=days[trough],
        recovered=days[trough + int(back[0])] if len(back) else None,
    )


def audit_days(panel, src):
    dividend = parse.csi(src, "div", daily=True)
    days = sorted(d for d in dividend if "2005-12-30" <= d <= "2026-11-30")
    require(days[0] == "2005-12-30" and days[-1] == "2026-11-30", "日线区间")
    times = months(START, END)
    last = {d[:7]: i for i, d in enumerate(days)}
    require(list(last) == ["2005-12", *times], "逐日月份缺口")
    ends = np.array(list(last.values()))
    gold = {}
    for year in (2005, 2008, 2011):
        gold.update(parse.spot(src, "goldDay" + str(year)))
    # Index-only legs up to each ETF's first full month, then observed market returns.
    series = {}
    fx = parse.fred(src, "fx", daily=True)
    us = parse.fred(src, "xndx", daily=True)
    gov = src.json("cgb")
    for leg in ["div", "broad", "gold", "ndx", "cn5", "cn7"]:
        k = ends[times.index(panel.funds[leg]["first"])]
        early = days[: k + 1]
        if leg in ("gold", "ndx"):
            before = [
                marks(gold if leg == "gold" else us, early, previous=True)
                * marks(fx, early, previous=True)
            ]
        elif leg in ("cn5", "cn7"):
            before = [
                marks(parse.bond(gov, "CFZS", term, label, daily=True), early)
                for term, label in (
                    [("03", "3-5年"), ("04", "5-7年")] if leg == "cn5" else [("05", "7-10年")]
                )
            ]
        else:
            before = [marks(dividend if leg == "div" else parse.csi(src, leg, daily=True), early)]
        actual = marks(panel.fund_marks[leg], days[k:])
        combined = []
        for series1 in before:
            combined.append(np.r_[series1, series1[-1] * actual[1:] / actual[0]])
        series[leg] = np.column_stack(combined)
    series["cash"] = np.ones((len(days), 1))
    ratios = {}
    for k, v in series.items():
        out = np.ones(len(days))
        for a, b in zip(ends[:-1], ends[1:], strict=True):
            out[a + 1 : b + 1] = (v[a + 1 : b + 1] / v[a]).mean(axis=1)
        ratios[k] = out
    results = {}
    for key in ("equal", "equalCN", "weather", "split", "permanent", "eq40", "balanced"):
        weights = PLANS[key]
        factors = sum(x / 100 * ratios[a] for a, x in weights.items())
        wealth = np.ones(len(days))
        for a, b in zip(ends[:-1], ends[1:], strict=True):
            wealth[a + 1 : b + 1] = wealth[a] * factors[a + 1 : b + 1]
        monthly = wealth[ends[1:]] / wealth[ends[:-1]] - 1
        first = max(panel.funds[q]["first"] for q in weights if q != "cash")
        cut = times.index(first)
        require(
            np.max(abs(monthly[cut:] - linked(panel, weights, times[cut:], actual=True))) < 1e-9,
            key + " 逐日与月度基金总回报不一致",
        )
        subset = ends[cut]
        results[key] = dict(
            daily=extremes(wealth, days),
            monthly=measure(monthly, times, detail=True),
            fromFund=first,
            listed=extremes(wealth[subset:], days[subset:]),
            monthlyListed=measure(monthly[cut:], times[cut:]),
        )
    return dict(first=days[0], last=days[-1], count=len(days) - 1, rows=results)
