"""One set of rules for introductory examples and the historical ETF comparison."""

from datetime import date
from typing import Literal, Self

from pydantic import Field, StrictInt, model_validator

from ..studies import Allocation, Part, Study
from ..types import Model

BASKET = (
    ("513100.SH", "纳指"),
    ("518880.SH", "黄金"),
    ("511010.SH", "人民币国债"),
    ("512890.SH", "红利低波"),
)
Cadence = Literal["monthly", "quarterly", "hold"]


class Budget(Model):
    capital: int = Field(100_000, ge=10_000, le=100_000_000, strict=True)
    weights: list[StrictInt] = Field(default_factory=lambda: [25] * 4, min_length=4, max_length=4)

    @model_validator(mode="after")
    def check(self) -> Self:
        if min(self.weights) < 0 or sum(self.weights) != 100:
            raise ValueError("四项权重应为非负整数，合计 100%。")
        return self


def fixed_rule(
    name: str,
    frequency: Cadence,
    capital: int,
    weights: list[int],
    start: date,
    end: date,
) -> Study:
    targets = [
        Allocation(symbol=symbol, weight=weight)
        for (symbol, _), weight in zip(BASKET, weights, strict=True)
        if weight
    ]
    rule = Part(
        name=name,
        weight=100,
        mode="hold" if frequency == "hold" else "rebalance",
        frequency="quarterly" if frequency == "quarterly" else "monthly",
        targets=targets,
    )
    return Study(name=name, capital=capital, start=start, end=end, benchmark=None, parts=[rule])
