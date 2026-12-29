"""Separate historical experiments. Nothing here extends the Chinese low-volatility series."""

from __future__ import annotations

import numpy as np

from . import END, PLANS, add, months
from .metrics import measure, mix, pct, relation, returns_by_year, rolling
from .parse import require

# The US thought experiment uses domestic broad equities and T-bills. It is not
# evidence for a specific Chinese fund, or for the original stock selection.
AMERICA = {
    "equal": {"stocks": 50, "metalUSD": 25, "model5USD": 25},
    "weather": {"stocks": 30, "metalUSD": 15, "model10USD": 40, "model5USD": 15},
    "split": {"stocks": 25, "metalUSD": 25, "model10USD": 25, "bills": 25},
    "balanced": {"stocks": 60, "model10USD": 40},
}
AMERICA_EVENTS = {
    "oil": ["石油冲击", "1973-01", "1974-12"],
    "inflation": ["通胀与紧缩", "1979-01", "1982-12"],
    "goldBear": ["黄金长期逆风", "1980-01", "1999-12"],
    "dotcom": ["互联网泡沫破裂", "2000-01", "2002-12"],
    "crisis": ["金融危机", "2008-01", "2008-12"],
    "tight": ["股债双跌", "2022-01", "2022-12"],
}
CHINA_EVENTS = {
    "asia": ["亚洲金融危机", "1997-07", "1998-12"],
    "dotcom": ["泡沫破裂三年", "2000-01", "2002-12"],
    "tech": ["纳指高点后", "2000-04", "2002-09"],
    "early": ["原回测之前", "1994-02", "2005-12"],
    "slump": ["A 股调整", "2001-07", "2005-06"],
    "crisis": ["金融危机", "2008-01", "2008-12"],
    "goldBear": ["黄金回落", "2011-09", "2015-12"],
    "tight": ["美联储加息", "2022-01", "2022-12"],
}


def china_proxy(ndx="ndxP", short="model5", long="model10"):
    return {
        "equal": {ndx: 25, "shanghai": 25, "goldSpot": 25, short: 25},
        "weather": {ndx: 15, "shanghai": 15, "goldSpot": 15, long: 40, short: 15},
        "split": {ndx: 12.5, "shanghai": 12.5, "goldSpot": 25, long: 25, "cash": 25},
    }


def experiment(panel, plans, first, last, units, events, assets, *, override=None):
    t = months(first, last)
    paths = {key: mix(panel, w, t, override=override) for key, w in plans.items()}
    for a in assets:
        paths[a] = override[a] if override and a in override else panel.take(a, t)
    table = {}
    data = {}
    index = "cpi" if units == "CNY" else "usCPI"
    for key, x in paths.items():
        row = measure(x, t, detail=True)
        before = panel.levels[index].get(add(first, -1))
        after = panel.levels[index].get(last)
        # Avoid inventing any intra-period marks when a CPI observation was omitted.
        if before and after:
            row["real"] = pct((np.prod(1 + x) * before / after) ** (12 / len(x)) - 1)
        row["rolling"] = [rolling(x, t, h) for h in (60, 120, 180, 240) if len(x) >= h]
        if key in plans:
            row["years"] = returns_by_year(x, t)
            data[key] = np.round(x * 100, 8).tolist()
        table[key] = row
    periods = []
    for code, (label, left, right) in events.items():
        if left < first or right > last:
            continue
        sl = slice(t.index(left), t.index(right) + 1)
        periods.append(
            dict(
                key=code,
                label=label,
                first=left,
                last=right,
                rows={k: measure(x[sl], t[sl], detail=True) for k, x in paths.items()},
            )
        )
    return dict(
        first=first,
        last=last,
        months=len(t),
        currency=units,
        plans=plans,
        table=table,
        events=periods,
        paths=data,
    )


def fit(panel, a, b, start, end):
    t = months(start, end)
    x = panel.take(a, t)
    y = panel.take(b, t)
    return dict(
        first=start,
        last=end,
        months=len(t),
        test=a,
        ref=b,
        corr=relation(x, y),
        tracking=pct(np.std(x - y, ddof=1) * np.sqrt(12)),
        gap=round(measure(x, t)["cagr"] - measure(y, t)["cagr"], 5),
        worst=pct(np.max(abs(x - y))),
        at=t[int(abs(x - y).argmax())],
    )


def extensions(panel):
    # Start the RMB stress after the January 1994 exchange-rate unification jump.
    historical = experiment(
        panel,
        china_proxy(),
        "1994-02",
        END,
        "CNY",
        CHINA_EVENTS,
        ["ndxP", "shanghai", "goldSpot", "model5"],
    )
    # Keep both share price indices aligned for the main early comparison, then add distributions on Nasdaq.
    nasdaq = experiment(
        panel,
        china_proxy("ndx"),
        "1999-04",
        "2005-12",
        "CNY",
        CHINA_EVENTS,
        ["ndx", "shanghai", "goldSpot", "model5"],
    )
    domestic = experiment(
        panel,
        china_proxy("ndx", "cn5", "cn7"),
        "2002-02",
        END,
        "CNY",
        CHINA_EVENTS,
        ["ndx", "shanghai", "goldSpot", "cn5", "cn7"],
    )
    # A second stock proxy makes the cross-country test possible on a longer, total-return basis.
    # Keep this additional exercise segregated from every pre-specified comparison.
    sleeve = {"div": "large", "gold": "goldSpot"}
    broad_plans = {
        name: {sleeve.get(k, k): v for k, v in PLANS[name].items()}
        for name in [
            "equal",
            "equalCN",
            "equalUS",
            "equalMix",
            "weather",
            "weatherUS",
            "split",
            "splitUS",
            "eq40",
        ]
    }
    whole = experiment(
        panel,
        broad_plans,
        "2002-08",
        END,
        "CNY",
        {
            "first": ["红利低波基日前", "2002-08", "2005-12"],
            "pre": ["2021 年之前", "2002-08", "2020-12"],
            **CHINA_EVENTS,
        },
        ["ndx", "large", "goldSpot", "cn5", "cn7", "us7", "us7USD", "fx"],
    )
    # US-only, pre-ETF broad assets. Limited to the last month in the French archive.
    end = "2026-10"
    usd = {}
    for code, start, metal in (
        ("long", "1968-05", "earlyGold"),
        ("post", "1972-01", "earlyGold"),
        ("spot", "1980-01", "spot"),
    ):
        # After Dec 1979 use independently quoted month-end spot returns instead of synthetic GLD history.
        t = months(start, end)
        g = np.array([panel.r[metal if m < "1980-01" else "spot"][m] for m in t])
        usd[code] = experiment(
            panel,
            AMERICA,
            start,
            end,
            "USD",
            AMERICA_EVENTS,
            ["stocks", "metalUSD", "model10USD", "bills"],
            override={"metalUSD": g},
        )
    # One actual growth-equity series in USD. Price and broad total return are
    # deliberately different tests, with no switch to the Nasdaq TR series after 1999.
    us_ndx = {}
    for k, w in AMERICA.items():
        us_ndx[k] = {**w, "stocks": w["stocks"] / 2, "ndxPrice": w["stocks"] / 2}
    extended_events = {
        "crash": ["1987 年股灾", "1987-08", "1987-12"],
        "rally": ["科技股上行", "1995-01", "1999-12"],
        "lost": ["世纪初十年", "2000-01", "2009-12"],
        **AMERICA_EVENTS,
    }
    ndates = months("1986-02", end)
    usd["growth"] = experiment(
        panel,
        us_ndx,
        ndates[0],
        end,
        "USD",
        extended_events,
        ["stocks", "ndxPrice", "metalUSD", "model10USD", "bills"],
        override={"metalUSD": panel.take("spot", ndates)},
    )
    checks = [
        fit(panel, "earlyGold", "spot", "1980-01", "2004-11"),
        fit(panel, "goldSpot", "gold", "2005-02", END),
        fit(panel, "model10USD", "us7USD", "2002-08", END),
        fit(panel, "model5USD", "us5USD", "2007-02", END),
    ]
    require(all(x["corr"] > 0.85 for x in checks), "长样本代理与重叠期相差过大")
    return dict(
        early=historical, tech=nasdaq, domestic=domestic, whole=whole, usd=usd, checks=checks
    )
