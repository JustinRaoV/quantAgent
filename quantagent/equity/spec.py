"""Mixed research mandates are deliberately separate from executable ETF allocation plans."""

from __future__ import annotations

import json
from decimal import Decimal as D
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import Field, StringConstraints, model_validator

from ..db import Problem, now, save_setting, setting, today
from ..rebalance import split
from ..types import Amount, Cash, Day, Model, Name, Pct
from .fundamentals import CATALOG, FINANCIAL, WINDOW
from .neutral import Control

StockBoard = Literal["沪市主板", "深市主板", "创业板", "科创板"]
EquityCode = Annotated[
    str,
    StringConstraints(
        to_upper=True, pattern=r"^(?:6[08]\d{4}\.SH|(?:00|30)\d{4}\.SZ|5\d{5}\.SH|15\d{4}\.SZ)$"
    ),
]
Feature = Literal[*CATALOG]
Limit = Annotated[D, Field(ge=-(10**9), le=10**9, decimal_places=6, allow_inf_nan=False)]


class Bound(Model):
    field: Feature
    scale: Literal["value", "percentile"] = "value"
    minimum: Limit | None = None
    maximum: Limit | None = None

    @model_validator(mode="after")
    def valid(self) -> Self:
        if self.minimum is None and self.maximum is None:
            raise ValueError("请至少填写一个筛选边界")
        if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
            raise ValueError("筛选下限不能高于上限")
        if self.scale == "percentile" and any(
            not 0 <= x <= 100 for x in (self.minimum, self.maximum) if x is not None
        ):
            raise ValueError("分位数必须在 0 至 100 之间")
        return self


class Factor(Model):
    field: Feature
    weight: Pct = Field(gt=0)
    direction: Literal["high", "low"]


class Selector(Model):
    boards: list[StockBoard] = Field(min_length=1, max_length=4)
    factors: list[Factor] = Field(min_length=1, max_length=8)
    bounds: list[Bound] = Field(default_factory=list, max_length=8)
    max_report_days: int = Field(default=240, ge=30, le=365, strict=True)
    require_calendar: bool = Field(default=False, strict=True)
    count: int = Field(ge=1, le=30, strict=True)
    min_age: int = Field(default=120, ge=20, le=750, strict=True)
    min_amount: Annotated[Cash, Field(le=D(10000000))] = D(3000)  # 万元
    exclude_st: bool = Field(default=True, strict=True)
    affordable: bool = Field(default=False, strict=True)
    liquid_top: int = Field(default=0, ge=0, le=6000, strict=True)
    buffer: int = Field(default=0, ge=0, le=100, strict=True)
    weighting: Literal["equal", "inverse_vol"] = "equal"
    neutralize: Control = "none"
    max_per_industry: int = Field(default=0, ge=0, le=30, strict=True)

    @property
    def by_industry(self):
        return self.max_per_industry > 0 or self.neutralize in ("industry", "industry_size")

    @property
    def by_size(self):
        return self.neutralize in ("size", "industry_size")

    @property
    def fields(self):
        return list(dict.fromkeys(f.field for f in [*self.factors, *self.bounds]))

    @property
    def financial(self):
        return self.by_size or bool(FINANCIAL.intersection(self.fields))

    @property
    def lookback(self):
        return max(
            60 if self.weighting == "inverse_vol" else 20, *(WINDOW.get(k, 0) for k in self.fields)
        )

    @property
    def dividends(self):
        return "dividend365" in self.fields

    @model_validator(mode="after")
    def valid(self) -> Self:
        if len(set(self.boards)) != len(self.boards):
            raise ValueError("股票池的板块不能重复")
        if len({f.field for f in self.factors}) != len(self.factors):
            raise ValueError("每个因子只能计分一次")
        if len({b.field for b in self.bounds}) != len(self.bounds):
            raise ValueError("请把同一因子的上下限合并到一条条件")
        if self.liquid_top and self.liquid_top < self.count:
            raise ValueError("流动性范围不能小于入选只数")
        if self.by_size and any(f.field == "market_cap" for f in self.factors):
            raise ValueError("总市值不能对自身做市值中性化，可改为仅行业处理或取消该项评分")
        return self


class Anchor(Model):
    symbol: EquityCode
    weight: Pct = Field(gt=0)


Lookback = Annotated[int, Field(ge=20, le=750, strict=True)]


class Parity(Model):
    method: Literal["risk_budget"]
    lookback: Lookback = 126
    shrink_pct: Pct = D(25)


class Inverse(Model):
    method: Literal["inverse_vol"]
    lookback: Lookback = 126


class Rotation(Model):
    method: Literal["relative", "momentum"]
    lookback: Lookback = 126
    top: int = Field(default=2, ge=1, le=20, strict=True)


class Trend(Model):
    method: Literal["trend"]
    months: int = Field(default=10, ge=2, le=36, strict=True)


AllocationRule = Parity | Inverse | Rotation | Trend


class Mandate(Model):
    name: Name
    capital: Annotated[Amount, Field(le=D("100000000"))]
    start: Day
    end: Day
    benchmark: EquityCode | None = "510300.SH"
    frequency: Literal["once", "weekly", "monthly", "quarterly", "semiannual", "annual"] = "monthly"
    fixed: list[Anchor] = Field(default_factory=list, max_length=20)
    selector: Selector | None = None
    rule: AllocationRule | None = Field(default=None, exclude_if=lambda v: v is None)
    not_before: Day | None = Field(default=None, exclude_if=lambda v: v is None)
    reserve_pct: Pct = D(0)
    fee_bps: Pct = D(2)
    min_fee: Annotated[Cash, Field(le=D(1000))] = D(5)
    etf_fee_bps: Pct | None = None
    etf_min_fee: Annotated[Cash, Field(le=D(1000))] | None = None
    slippage_bps: Pct = D(2)
    buy_gap_pct: Pct = Field(default=D(2), le=20)
    drift_pct: Pct = Field(default=D(0), le=20)
    participation_pct: Pct = Field(default=D("0.1"), gt=0, le=5)

    @property
    def ranked_pct(self) -> D:
        return D(100) - self.reserve_pct - sum(x.weight for x in self.fixed)

    @model_validator(mode="after")
    def valid(self) -> Self:
        if self.end > today() or self.start >= self.end:
            raise ValueError("请选择有效的历史区间，结束日不能晚于今天")
        if len({x.symbol for x in self.fixed}) != len(self.fixed):
            raise ValueError("固定持仓中不能重复添加同一标的")
        if self.not_before and self.start < self.not_before:
            raise ValueError(f"为隔离训练数据，本方案从 {self.not_before} 起可用")
        if self.rule:
            if len(self.fixed) < 2:
                raise ValueError("动态配置至少需要两只 ETF")
            if isinstance(self.rule, Rotation) and self.rule.top > len(self.fixed):
                raise ValueError("轮动席位数不能超过候选 ETF 数量")
            if isinstance(self.rule, (Rotation, Inverse)):
                weights = [x.weight for x in self.fixed]
                if max(weights) - min(weights) > D("0.01"):
                    raise ValueError("轮动和波动率倒数使用等分候选池，请先平分预算")
        if self.selector:
            if self.ranked_pct <= 0:
                raise ValueError("请给因子选股留出资金，固定持仓与现金合计须小于 100%")
        elif self.ranked_pct != 0 or not self.fixed:
            raise ValueError("固定组合需要至少一个标的，权重和现金须合计 100%")
        return self


class Sleeve(Model):
    study: Mandate
    weight: Pct = Field(gt=0)

    @property
    def key(self):
        return self.study.name


class Basket(Model):
    """Fixed initial cash budgets. Each rule keeps its own broker, calendar and orders."""

    name: Name
    capital: Annotated[Amount, Field(le=D("100000000"))]
    start: Day
    end: Day
    benchmark: EquityCode | None = "510300.SH"
    sleeves: list[Sleeve] = Field(min_length=2, max_length=8)

    @model_validator(mode="after")
    def valid(self) -> Self:
        if self.end > today() or self.start >= self.end:
            raise ValueError("组合起止日期无效")
        if len({s.key for s in self.sleeves}) != len(self.sleeves):
            raise ValueError("组合内的策略名称不能重复")
        if sum(s.weight for s in self.sleeves) != 100:
            raise ValueError("组合资金权重之和须为 100%")
        for s in self.sleeves:
            if s.study.not_before and self.start < s.study.not_before:
                raise ValueError(f"「{s.key}」要隔离训练数据，请从 {s.study.not_before} 起回测")
        if min(split(self.capital, self.sleeves).values()) <= 0:
            raise ValueError("请为各策略分配至少一分钱")
        return self

    def investments(self):
        budgets = split(self.capital, self.sleeves)
        return [
            s.study.model_copy(
                update=dict(
                    capital=budgets[s.key], start=self.start, end=self.end, benchmark=self.benchmark
                )
            )
            for s in self.sleeves
        ]


PREFIX = "equity-study:"


def saved(c, baskets=False):
    items = [
        json.loads(r[0])
        for r in c.execute("SELECT value FROM settings WHERE key GLOB 'equity-study:*'")
    ]
    return sorted(
        (r for r in items if ("sleeves" in r["study"]) == baskets),
        key=lambda r: (r["updated"], r["id"]),
        reverse=True,
    )


def check(c, key, version):
    old = setting(c, PREFIX + key)
    if not old or old["version"] != version:
        raise Problem("此方案已在其他页面更改或删除，请重新打开")
    return old


def save(c, mandate: Mandate | Basket, key=None, version=0):
    baskets = isinstance(mandate, Basket)
    if key:
        previous = check(c, key, version)
        if ("sleeves" in previous["study"]) != baskets:
            raise Problem("组合与单策略不能互相覆盖")
    if any(r["id"] != key and r["study"]["name"] == mandate.name for r in saved(c, baskets)):
        raise Problem("股票与 ETF 中有同名方案，请换一个名称")
    item = dict(
        id=key or uuid4().hex, version=version + 1, updated=now(), study=mandate.model_dump()
    )
    save_setting(c, PREFIX + item["id"], item)
    return item


def remove(c, key, version):
    check(c, key, version)
    c.execute("DELETE FROM settings WHERE key=?", (PREFIX + key,))
