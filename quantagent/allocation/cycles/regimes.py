"""Retrospective macro labels only. No trade or weights depend on these tables."""

from __future__ import annotations

from collections import defaultdict
from itertools import groupby

import numpy as np

from . import add, months
from .metrics import measure, pct, quantiles, relation
from .parse import require


def yoy(values, m):
    return pct(values[m] / values[add(m, -12)] - 1, 1)


def changes(panel, country, m):
    before = add(m, -3)
    cn = country == "CN"
    gdp = panel.levels["cnGDP" if cn else "usGDP"]
    cpi = panel.levels["cpi" if cn else "usCPI"]
    prior = gdp[before] if cn else yoy(gdp, before)
    now = gdp[m] if cn else yoy(gdp, m)
    prior_cpi, now_cpi = yoy(cpi, before), yoy(cpi, m)
    switch = cn and panel.gdp_vintage[m] != panel.gdp_vintage[before]
    return dict(
        growth=now,
        inflation=now_cpi,
        dg=round(now - prior, 1),
        di=round(now_cpi - prior_cpi, 1),
        vintageChange=switch,
    )


def grouping(labels, values):
    groups = defaultdict(list)
    for i, key in enumerate(labels):
        groups[key].append(i)
    rows = {}
    for key, idx in groups.items():
        if key:
            rows[key] = {name: quantiles(data[idx]) for name, data in values.items()}
    return rows


def regimes(panel, periods, paths, curve10):
    # Only whole quarters with published macro labels. No use of missing US Oct 2025 CPI.
    complete = []
    for _, idx in groupby(
        range(len(periods)), lambda i: periods[i][:4] + str((int(periods[i][-2:]) - 1) // 3)
    ):
        ix = list(idx)
        end = periods[ix[-1]]
        if len(ix) == 3 and end in panel.levels["usGDP"] and end in panel.levels["cnGDP"]:
            complete.append(ix)
    marks = []
    for ix in complete:
        m = periods[ix[-1]]
        row = {"end": m}
        for country in ("CN", "US"):
            c = changes(panel, country, m)
            c["state"] = ("up" if c["dg"] > 0 else "flat") + ("Up" if c["di"] > 0 else "Flat")
            row[country] = c
        for code, key in (("currency", "fx"), ("china", "yieldCN"), ("usa", "yield10")):
            levels = panel.levels[key]
            prior, now = levels[add(m, -3)], levels[m]
            row[code] = (
                pct(now / prior - 1) if code == "currency" else round((now - prior) * 100, 3)
            )
        # Matched sovereign 10-year par yields are available from March 2006.
        # Preserve the original maturity-bucket calculation as a separate comparison.
        row["china10"] = (
            round((curve10[m] - curve10[add(m, -3)]) * 100, 3) if add(m, -3) in curve10 else None
        )
        marks.append(row)
    quarterly = {key: np.prod(1 + v[complete], axis=1) - 1 for key, v in paths.items()}
    result = {}
    for c in ("CN", "US"):
        result[c] = grouping([row[c]["state"] for row in marks], quarterly)
    result["cleanCN"] = grouping(
        [
            None
            if row["CN"]["vintageChange"] or row["CN"]["dg"] == 0 or row["CN"]["di"] == 0
            else row["CN"]["state"]
            for row in marks
        ],
        quarterly,
    )
    result["rates"] = grouping(
        [
            ("up" if row["china"] > 0 else "flat") + ("Up" if row["usa"] > 0 else "Flat")
            for row in marks
        ],
        quarterly,
    )
    result["rates10"] = grouping(
        [
            None
            if row["china10"] is None
            else ("up" if row["china10"] > 0 else "flat") + ("Up" if row["usa"] > 0 else "Flat")
            for row in marks
        ],
        quarterly,
    )
    result["fx"] = grouping(
        ["strong" if row["currency"] > 0 else "weak" for row in marks], quarterly
    )
    monthly = {
        "recession": panel.take("recession", periods, levels=True) > 0,
        "equity": (paths["div"] + paths["ndx"]) < 0,
        "both": (paths["gold"] < 0) & (paths["ndx"] < 0),
        "goldDown": paths["gold"] < 0,
        "ndxDown": paths["ndx"] < 0,
    }
    result["months"] = {
        tag: {k: quantiles(v[mask]) for k, v in paths.items()} for tag, mask in monthly.items()
    }
    result["quarters"] = marks
    result["returns"] = {k: np.round(v * 100, 6).tolist() for k, v in quarterly.items()}
    return result


def relative(panel, first, last, cn, us):
    xs = months(first, last)
    local = panel.take(us + "USD", xs)
    fx = panel.take("fx", xs)
    dollar = panel.take(us, xs)
    domestic = panel.take(cn, xs)
    require(np.allclose((1 + fx) * (1 + local), 1 + dollar, atol=1e-12, rtol=0), "美元折算复核")
    ref = measure(domestic, xs)
    raw = measure(local, xs)
    breakeven = (1 + ref["cagr"] / 100) / (1 + raw["cagr"] / 100) - 1
    rows = {}
    for k, v in [("cn", domestic), ("dollar", local), ("fx", fx), ("rmb", dollar)]:
        rows[k] = measure(v, xs)

    # Independent five-year holdings at each monthly start. Windows overlap.
    def win(span):
        if len(xs) < span:
            return None
        rel = np.r_[1.0, np.cumprod((1 + dollar) / (1 + domestic))]
        quotient = rel[span:] / rel[:-span]
        return dict(n=len(quotient), wins=int(sum(quotient > 1)))

    return dict(
        first=first,
        last=last,
        local=cn,
        foreign=us,
        **rows,
        breakeven=pct(breakeven),
        five=win(60),
        ten=win(120),
        correlation=relation(domestic, dollar),
    )


def bond_study(panel, windows, periods):
    # IEI starts later. Never silently fill it with a model or a different maturity.
    contrasts = {
        key: relative(panel, left, right, "cn7", "us7") for key, (_, left, right) in windows.items()
    }
    end = periods[-1]
    compare = {
        key: relative(panel, left, end, local, abroad)
        for key, left, local, abroad in [
            ("longest", "2002-08", "cn7", "us7"),
            ("short", "2002-08", "cn1", "us1"),
            ("mid", "2007-02", "cn5", "us5"),
            ("point", "2008-02", "point5", "us5"),
            ("loose", "2002-08", "cn10p", "us20"),
        ]
    }
    common = {}
    for key, local, foreign in (
        ("short", "cn1", "us1"),
        ("mid", "cn5", "us5"),
        ("matched", "cn7", "us7"),
        ("loose", "cn10p", "us20"),
    ):
        row = relative(panel, "2007-02", end, local, foreign)
        duration = panel.take(local + "Duration", months("2007-02", end), levels=True)
        row["avgDuration"] = round(float(duration.mean()), 3)
        common[key] = row
    return dict(segments=contrasts, extra=compare, matched=common)
