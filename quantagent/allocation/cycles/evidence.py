"""Hold weights fixed while changing one premise at a time."""

from __future__ import annotations

import numpy as np

from . import END, PLANS, START, add, months
from .metrics import measure, mix, pct, relation
from .parse import require

CORE = (
    "equal",
    "equalCN",
    "equalUS",
    "weather",
    "weatherUS",
    "permanent",
    "split",
    "splitUS",
    "eq40",
)
ALTERNATES = {
    "us5": ("四等份 · 美债 3–7 年", {"ndx": 25, "div": 25, "gold": 25, "us5": 25}),
    "allUS": ("全天候 · 两档美债", {"ndx": 15, "div": 15, "gold": 15, "us5": 15, "us7": 40}),
    "goodsCN": (
        "全天候 · 中债和海外商品",
        {"ndx": 15, "div": 15, "gold": 7.5, "cn5": 15, "cn7": 40, "goods": 7.5},
    ),
    "goodsUS": (
        "全天候 · 两档美债和海外商品",
        {"ndx": 15, "div": 15, "gold": 7.5, "us5": 15, "us7": 40, "goods": 7.5},
    ),
    "ultra": (
        "全天候 · 超长美债和海外商品",
        {"ndx": 15, "div": 15, "gold": 7.5, "us5": 15, "us20": 40, "goods": 7.5},
    ),
    "permanentLong": ("永久组合 · 境内长债", {"broad": 25, "gold": 25, "cn10p": 25, "cash": 25}),
    "splitLongCN": (
        "双市场 · 10 年以上中债",
        {"ndx": 12.5, "div": 12.5, "gold": 25, "cn10p": 25, "cash": 25},
    ),
    "splitShortCN": (
        "双市场 · 短债替现金",
        {"ndx": 12.5, "div": 12.5, "gold": 25, "cn7": 25, "cn1": 25},
    ),
}


def detrend(x):
    """An explicit hindsight stress, never offered as a tradable series."""
    log = np.log1p(x)
    return np.expm1(log - log.mean())


def variant(panel, plan, t, changes):
    override = {}
    for name, ref in changes.items():
        if name not in plan:
            continue
        if ref == "flat":
            override[name] = detrend(panel.take(name, t))
        else:
            override[name] = panel.take(ref, t)
    return mix(panel, plan, t, override=override)


def sensitivities(panel, keys=CORE):
    t = months(START, END)
    changes = {
        "goldFlat": {"gold": "flat"},
        "techFlat": {"ndx": "flat"},
        "bothFlat": {"ndx": "flat", "gold": "flat"},
        "broad": {"div": "broad"},
        "divWide": {"div": "divWide"},
        "spot": {"gold": "goldSpot"},
        "noFX": {"us7": "us7USD"},
        "noGold": {"gold": "cash"},
        "noTech": {"ndx": "cash"},
    }
    result = {}
    phases = {}
    for k in keys:
        w = PLANS[k]
        phases[k] = {
            str(n): [measure(mix(panel, w, t, every=n, phase=offset), t) for offset in range(n)]
            for n in (3, 6, 12)
        }
        cases = {}
        for tag, mutation in changes.items():
            if set(w) & set(mutation):
                cases[tag] = variant(panel, w, t, mutation)
        cases.update({f"every{freq}": mix(panel, w, t, every=freq) for freq in (1, 3, 6, 12)})
        for scale in (1, 2):
            cases[f"fee{scale}"] = mix(panel, w, t, friction=scale)
        result[k] = {tag: measure(x, t) for tag, x in cases.items()}
    matched = {}
    for code, start, mutate in [
        ("sge", "2008-09", {"gold": "sge"}),
        ("sseBonds", "2009-01", {"cn7": "sse10", "cn5": "sse5"}),
        ("large", START, {"div": "large"}),
        ("point", "2008-02", {"cn7": "point10", "cn5": "point5"}),
        ("money", "2017-04", {"cash": "money"}),
        ("issuer", START, {"us7": "us7Fund", "gold": "goldFund"}),
    ]:
        span = months(start, END)
        matched[code] = dict(
            first=start,
            last=END,
            rows={
                k: dict(
                    before=measure(mix(panel, PLANS[k], span), span),
                    after=measure(variant(panel, PLANS[k], span, mutate), span),
                )
                for k in keys
                if set(PLANS[k]) & set(mutate)
            },
        )
    extended = {}
    for label, start, end in [
        ("common", "2007-02", END),
        ("early", "2007-02", "2020-12"),
        ("seen", "2021-01", END),
    ]:
        span = months(start, end)
        variants = {
            **{k: PLANS[k] for k in (*keys, "equalLong", "splitLong")},
            **{k: v[1] for k, v in ALTERNATES.items()},
        }
        extended[label] = dict(
            first=start,
            last=end,
            rows={k: measure(mix(panel, w, span), span, detail=True) for k, w in variants.items()},
        )
    return dict(
        standard=result, phases=phases, matched=matched, extended=extended, plans=ALTERNATES
    )


def decompose(panel, x, periods, weights, detail):
    """Exact simple-return P&L at each month's opening capital, and volatility shares."""
    assets = np.column_stack([panel.take(k, periods) for k in weights])
    v = np.r_[1, np.cumprod(1 + x)]
    high = 0 if detail["peak"] == add(periods[0], -1) else periods.index(detail["peak"]) + 1
    low = 0 if detail["trough"] == add(periods[0], -1) else periods.index(detail["trough"]) + 1
    component = {}
    for i, (key, w) in enumerate(weights.items()):
        net = v[:-1] * assets[:, i] * w / 100
        risk = np.cov(assets[:, i], x)[0, 1] * (w / 100) / np.var(x, ddof=1)
        component[key] = dict(
            weight=w,
            pnl=pct(net.sum()),
            drawdown=pct(net[high:low].sum() / v[high]),
            volatility=pct(risk),
            corr=relation(assets[:, i], x),
        )
    require(
        abs(sum(q["pnl"] for q in component.values()) - detail["total"]) < 0.0001, "期末盈亏分解"
    )
    require(
        abs(sum(q["drawdown"] for q in component.values()) - detail["drawdown"]) < 0.0001,
        "回撤分解",
    )
    require(abs(sum(q["volatility"] for q in component.values()) - 100) < 0.0001, "波动率分解")
    return component
