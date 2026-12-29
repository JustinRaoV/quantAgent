"""A first replay with deterministic synthetic bars, no account or market cache access."""

from __future__ import annotations

from datetime import date, timedelta
from functools import lru_cache
from random import Random

from ..backtest import simulate
from ..history import Bar, Series
from .four_assets import BASKET, Budget, Cadence, fixed_rule

# Internal keys let the normal ETF engine apply lot rules. No series can be
# saved to History. Dates and prices here do not represent exchange observations.
SAMPLE_PARAMETERS = {
    "513100.SH": (2.0, 0.014),
    "518880.SH": (4.0, 0.008),
    "511010.SH": (100.0, 0.0015),
    "512890.SH": (1.2, 0.009),
}
START = date(2023, 1, 1)
END = date(2024, 12, 31)


class Practice(Budget):
    frequency: Cadence = "monthly"


class Sample:
    @staticmethod
    @lru_cache(maxsize=4)
    def get(symbol):
        code, name = symbol, dict(BASKET)[symbol]
        level, sigma = SAMPLE_PARAMETERS[symbol]
        rng = Random("QuantAgent practice / " + code)
        bars = []
        day = START - timedelta(days=7)
        while day <= END:
            if day.weekday() < 5:
                opening = level * (1 + sigma * rng.gauss(0, 0.3))
                level = opening * (1 + 0.00012 + sigma * rng.gauss(0, 1))
                bars.append(Bar(day=day, open=f"{opening:.3f}", close=f"{level:.3f}"))
            day += timedelta(days=1)
        series = Series(
            symbol=code,
            name=name + "示例",
            fetched="2025-01-01T00:00:00+08:00",
            bars=bars,
            dividends=[],
            splits=[],
        )
        return series, {"symbol": code}


def practice(config: Practice):
    study = fixed_rule("离线练习", config.frequency, config.capital, config.weights, START, END)
    result = simulate(study, Sample())
    initial = result["opening"]
    fills = {p["symbol"]: p for p in initial["positions"]}
    stats = result["stats"]
    return {
        "synthetic": True,
        "config": config.model_dump(),
        "ending": stats["ending"],
        "return_pct": stats["return_pct"],
        "max_drawdown": stats["max_drawdown"],
        "trade_cost": stats["trade_cost"],
        "trade_count": stats["trade_count"],
        "opening_cash": initial["cash"],
        "positions": [
            {
                "name": name,
                "symbol": code,
                "shares": fills.get(code, {}).get("quantity", 0),
                "value": fills.get(code, {}).get("gross", 0),
            }
            for code, name in BASKET
        ],
        "curve": [
            {
                "month": (p["day"].year - START.year) * 12 + p["day"].month,
                "gain": p["return_pct"],
                "loss": p["drawdown"],
            }
            for p in result["curve"]
        ],
    }
