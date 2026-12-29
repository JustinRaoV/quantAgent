"""A first replay with deterministic synthetic bars, no account or market cache access."""

from __future__ import annotations

from datetime import date, timedelta
from functools import lru_cache
from random import Random
from typing import Literal, Self

from pydantic import Field, StrictInt, model_validator

from .backtest import simulate
from .history import Bar, Series
from .studies import Allocation, Part, Study
from .types import Model

# Internal keys let the normal ETF engine apply lot rules. No series can be
# saved to History. Dates and prices here do not represent exchange observations.
ASSETS = (
    ("513100.SH", "纳指", 2.0, 0.014),
    ("518880.SH", "黄金", 4.0, 0.008),
    ("511010.SH", "人民币国债", 100.0, 0.0015),
    ("512890.SH", "红利低波", 1.2, 0.009),
)
START = date(2023, 1, 1)
END = date(2024, 12, 31)


class Practice(Model):
    capital: int = Field(100_000, ge=10_000, le=100_000_000, strict=True)
    weights: list[StrictInt] = Field(
        default_factory=lambda: [25, 25, 25, 25], min_length=4, max_length=4
    )
    frequency: Literal["monthly", "quarterly", "hold"] = "monthly"

    @model_validator(mode="after")
    def check(self) -> Self:
        if min(self.weights) < 0 or sum(self.weights) != 100:
            raise ValueError("四项权重应为非负整数，合计 100%。")
        return self


class Sample:
    @staticmethod
    @lru_cache(maxsize=4)
    def get(symbol):
        code, name, level, sigma = next(asset for asset in ASSETS if asset[0] == symbol)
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
    targets = [
        Allocation(symbol=item[0], weight=w)
        for item, w in zip(ASSETS, config.weights, strict=True)
        if w
    ]
    rule = Part(
        name="离线练习",
        weight=100,
        mode="hold" if config.frequency == "hold" else "rebalance",
        frequency="quarterly" if config.frequency == "quarterly" else "monthly",
        targets=targets,
    )
    study = Study(
        name=rule.name, capital=config.capital, start=START, end=END, benchmark=None, parts=[rule]
    )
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
            for code, name, _, _ in ASSETS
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
