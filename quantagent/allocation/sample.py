"""Synthetic daily bars for offline allocation comparisons only."""

from __future__ import annotations

from datetime import date, timedelta
from functools import lru_cache
from random import Random

from ..history import Bar, Series
from .four_assets import BASKET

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
