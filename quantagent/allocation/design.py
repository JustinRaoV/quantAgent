"""The reference study is declarative. A preset is a regular, editable research mandate."""

from __future__ import annotations

import hashlib
import json
from decimal import Decimal as D
from pathlib import Path

from ..equity.experiments import MAIN, ticket
from ..equity.spec import Basket, Mandate

RAW = Path(__file__).with_name("protocol.json").read_bytes()
PROTOCOL = json.loads(RAW)
SHA = hashlib.sha256(RAW).hexdigest()
BASE = PROTOCOL["reference"]
SYMBOLS = PROTOCOL["symbols"]
NAMES = {
    "us": "纳斯达克 100",
    "gold": "黄金",
    "gov": "5 年国债",
    "div": "红利低波",
    "cn": "沪深 300",
    "long": "10 年国债",
    "ultra": "30 年国债",
    "metal": "有色期货",
    "energy": "能化期货",
    "soy": "豆粕期货",
    "cash": "未投资现金",
    "stock": "主板选股",
}
FREQ = {"monthly": "月", "quarterly": "季", "semiannual": "半年", "annual": "年", "once": "仅建仓"}
MODEL = PROTOCOL["stock"]
FIT = dict(fields=list(MODEL["weights"]), shrunk=list(MODEL["weights"].values()))


def stock_selector():
    return ticket("selected_shrunk", MAIN, FIT, *PROTOCOL["windows"]["full"]).selector


def catalog():
    rows = {}
    for family, item in PROTOCOL["families"].items():
        for freq in PROTOCOL["frequency"]:
            key = family + "." + freq
            rows[key] = dict(
                **{k: v for k, v in item.items() if k not in ("mix", "pair")},
                id=key,
                family=family,
                frequency=freq,
                mix=item.get("mix", PROTOCOL["families"]["equal"]["mix"]),
                pair=item["pair"] + "." + freq if "pair" in item else None,
            )
    for key, variant in PROTOCOL["exceptions"].items():
        rows[key] = dict(
            **variant,
            id=key,
            family=key,
            group="cadence",
            mix=PROTOCOL["families"][variant["source"]]["mix"],
        )
    for key, combo in PROTOCOL["baskets"].items():
        rows[key] = dict(**combo, id=key, family=key, group="basket")
    return rows


CATALOG = catalog()


def mandate(row, start, end, *, capital=PROTOCOL["capital"], stress=False):
    if "parts" in row:
        return Basket(
            name=row["name"],
            capital=capital,
            start=start,
            end=end,
            benchmark=None,
            sleeves=[
                dict(
                    weight=w, study=mandate(CATALOG[k], start, end, capital=capital, stress=stress)
                )
                for k, w in row["parts"].items()
            ],
        )
    mix = row["mix"]
    costs = PROTOCOL["trading"].copy()
    if stress:
        for k in ("fee_bps", "min_fee", "slippage_bps"):
            costs[k] *= 2
    return Mandate(
        name=row["name"] + (" · 每" + FREQ[row["frequency"]] if row["group"] != "cadence" else ""),
        capital=capital,
        start=start,
        end=end,
        benchmark=None,
        frequency=row["frequency"],
        fixed=[dict(symbol=SYMBOLS[k], weight=w) for k, w in mix.items() if k in SYMBOLS],
        reserve_pct=mix.get("cash", 0),
        rule=row.get("rule"),
        selector=stock_selector() if "stock" in mix else None,
        not_before=MODEL["not_before"] if "stock" in mix else None,
        drift_pct=row.get("drift_pct", 0),
        **costs,
    )


def scale_costs(study):
    """Double every applicable rate and minimum, retaining statutory tax schedules."""
    if isinstance(study, Basket):
        return Basket(
            **{
                **study.model_dump(),
                "sleeves": [
                    dict(study=scale_costs(s.study), weight=s.weight) for s in study.sleeves
                ],
            }
        )
    options = study.model_dump()
    for k in ("fee_bps", "min_fee", "etf_fee_bps", "etf_min_fee", "slippage_bps"):
        if options[k] is not None:
            options[k] *= D(2)
    return Mandate(**options)
