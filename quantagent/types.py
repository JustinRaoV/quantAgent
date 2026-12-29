"""Shared, strict contracts at the HTTP, import and tool boundaries."""

from __future__ import annotations

import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal, Self

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    field_validator,
    model_validator,
)

from .db import today

Currency = Literal["CNY", "USD", "HKD", "EUR", "GBP", "JPY", "SGD", "AUD", "CAD", "CHF"]
Category = Literal["stock", "etf", "fund", "bond", "wealth", "gold", "other"]
Asset = Literal["stock", "etf", "fund", "bond", "wealth", "gold", "other", "cash"]
CATEGORIES = {
    "stock": "股票",
    "etf": "ETF",
    "fund": "场外基金",
    "bond": "债券",
    "wealth": "理财",
    "gold": "黄金",
    "other": "其他",
    "cash": "现金",
}
KINDS = {
    "deposit": "入金",
    "withdraw": "出金",
    "transfer": "转账",
    "open": "期初持仓",
    "buy": "买入",
    "sell": "卖出",
    "dividend": "分红",
    "interest": "利息",
    "fee": "费用",
    "split": "份额调整",
    "holding": "份额更正",
    "balance": "现金更正",
}
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
LISTED_ETF = r"(?:5[0-9]{5}\.SH|15[0-9]{4}\.SZ)"
Symbol = Annotated[
    str,
    StringConstraints(
        strip_whitespace=True, to_upper=True, pattern=r"^[a-zA-Z0-9][a-zA-Z0-9._-]{0,23}$"
    ),
]
Amount = Annotated[
    Decimal, Field(gt=0, le=Decimal("99999999999999.99"), decimal_places=2, allow_inf_nan=False)
]
Cash = Annotated[
    Decimal, Field(ge=0, le=Decimal("99999999999999.99"), decimal_places=2, allow_inf_nan=False)
]
Unit = Annotated[
    Decimal, Field(gt=0, le=Decimal("999999999999"), decimal_places=8, allow_inf_nan=False)
]
Pct = Annotated[Decimal, Field(ge=0, le=100, decimal_places=2, allow_inf_nan=False)]
Day = Annotated[date, Field(ge=date(1900, 1, 1), le=date(2200, 12, 31))]


class Model(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True, allow_inf_nan=False)

    @field_validator("*", mode="before")
    @classmethod
    def valid_input(cls, v, info):
        if isinstance(v, str) and (
            len(v) > 5000000 or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", v)
        ):
            raise ValueError("含非法字符或内容过长")
        if info.field_name in ("day", "maturity", "review", "deadline") and v is not None:
            if not isinstance(v, date) and not (
                isinstance(v, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", v)
            ):
                raise ValueError("日期须为 YYYY-MM-DD")
        if info.field_name == "day" and v is not None:
            if (v if isinstance(v, date) else date.fromisoformat(v)) > today():
                raise ValueError("不能记录未来的数据")
        return v


class Account(Model):
    name: Name
    currency: Currency = "CNY"


class Instrument(Account):
    symbol: Symbol
    category: Category
    maturity: Day | None = None

    @model_validator(mode="after")
    def validate_currency(self) -> Self:
        if self.symbol.startswith("FX."):
            raise ValueError("FX. 保留给汇率")
        for suffix, currency in {
            ".SH": "CNY",
            ".SZ": "CNY",
            ".BJ": "CNY",
            ".OF": "CNY",
            ".HK": "HKD",
            ".US": "USD",
        }.items():
            if self.symbol.endswith(suffix) and self.currency != currency:
                raise ValueError(f"{suffix} 应用 {currency} 计价")
        if self.symbol.endswith(".OF") and self.category != "fund":
            raise ValueError("场外基金请选择基金类型")
        return self


class Entry(Model):
    account: int = Field(gt=0, le=2**53)
    kind: Literal[
        "deposit",
        "withdraw",
        "transfer",
        "open",
        "buy",
        "sell",
        "dividend",
        "interest",
        "fee",
        "split",
    ]
    day: Day
    symbol: Symbol | None = None
    amount: Amount | None = None
    quantity: Unit | None = None
    price: Unit | None = None
    cost: Annotated[Decimal, Field(ge=0, le=Decimal("999999999999"), decimal_places=8)] | None = (
        None
    )
    fee: Cash = Decimal("0")
    destination: int | None = Field(None, gt=0, le=2**53)
    received: Amount | None = None
    note: str = Field("", max_length=500)
    ref: str = Field(min_length=1, max_length=128)

    @model_validator(mode="after")
    def fields_for_kind(self) -> Self:
        required = {
            "buy": {"symbol", "quantity", "price"},
            "sell": {"symbol", "quantity", "price"},
            "open": {"symbol", "quantity", "price"},
            "transfer": {"amount", "destination"},
            "dividend": {"symbol", "amount"},
            "split": {"symbol", "quantity"},
        }.get(self.kind, {"amount"})
        optional = {"open": {"cost"}, "transfer": {"received"}}.get(self.kind, set())
        supplied = {
            key
            for key in ("symbol", "amount", "quantity", "price", "cost", "destination", "received")
            if getattr(self, key) is not None
        }
        if not required <= supplied or supplied - required - optional:
            raise ValueError(
                f"{KINDS[self.kind]}必填字段为 {'、'.join(sorted(required))}，请移除无关字段"
            )
        if self.kind not in {"buy", "sell", "transfer", "dividend", "interest"} and self.fee:
            raise ValueError("此类记录不单列费用")
        if self.kind in {"dividend", "interest"} and self.fee > self.amount:
            raise ValueError("扣费不能超过收入")
        if self.account == self.destination:
            raise ValueError("请选不同的转入账户")
        return self


class Price(Model):
    symbol: Symbol
    day: Day
    price: Unit
    source: str = Field("手动估值", min_length=1, max_length=100)


class Policy(Model):
    reserve: Cash | None = None
    cap: Pct | None = None
    drawdown: Pct | None = None
    targets: dict[Asset, Pct] = Field(default_factory=dict)
    tolerance: Pct = Decimal("5")
    label: str = Field("", max_length=60)
    goal: Amount | None = None
    deadline: Day | None = None
    horizon: str = Field("", max_length=150)
    risk: str = Field("", max_length=250)

    @model_validator(mode="after")
    def target_total(self) -> Self:
        if self.targets and sum(self.targets.values()) != 100:
            raise ValueError("资产配置目标合计必须等于 100%")
        if self.deadline and self.goal is None:
            raise ValueError("请先填写目标金额")
        return self


class Scenario(Model):
    shocks: dict[Asset, Annotated[Decimal, Field(ge=-100, le=300, decimal_places=2)]]
    fx: Annotated[Decimal, Field(ge=-100, le=300, decimal_places=2)] = Decimal("0")
    contribution: Cash = Decimal("0")
