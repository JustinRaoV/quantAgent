"""Request bodies specific to the web API. Domain models live with their validators."""

from __future__ import annotations

from typing import Literal

from pydantic import Field

from .. import parameters, rebalance, strategy
from ..db import today
from ..types import Account, Cash, Day, Entry, Instrument, Model, Name, Symbol


class PlanConfig(strategy.Strategy):
    instruments: list[Instrument] = Field(default_factory=list, max_length=50)


class ParameterText(Model):
    content: str = Field(max_length=parameters.MAX_BYTES)


class FundSearch(Model):
    query: Name


class FundProfile(Model):
    symbol: Symbol


class ListedQuote(Model):
    symbol: rebalance.ListedCode


class MarketWatch(ListedQuote):
    watching: bool


class MarketBatch(Model):
    symbols: list[rebalance.ListedCode] = Field(min_length=1, max_length=40)


class ScreenUpdate(Model):
    mode: Literal[
        "all", "listings", "quotes", "profiles", "financials", "history", "valuation", "quarters"
    ]
    kind: Literal["etf", "stock"] = "etf"
    # A substitution experiment can include six alternatives and eleven fixed slots.
    symbols: list[Symbol] = Field(default_factory=list, max_length=17)


class StockWatch(Model):
    symbol: Symbol
    watching: bool


class Quick(Model):
    strategy_id: strategy.StrategyId = "main"
    values: dict[strategy.Bucket, Cash]
    cash: Cash


class MonthReview(Model):
    strategy_id: strategy.StrategyId = "main"
    remember: bool = False
    note: str = Field("", max_length=1000)
    revision: str = Field(pattern="^[a-f0-9]{64}$")


class NewAccount(Account):
    attach: bool = True
    strategy_id: strategy.StrategyId = "main"
    provider: strategy.Provider | None = None
    balance: Cash = Field(default=0, validate_default=True)
    day: Day = Field(default_factory=today)


class PlanLink(Model):
    strategy_id: strategy.StrategyId = "main"
    month: str = Field(pattern=r"^\d{4}-\d{2}$")
    revision: str = Field(pattern=r"^[a-f0-9]{64}$")


class NewEntry(Entry):
    asset: Instrument | None = None
    link: PlanLink | None = None


class Correction(Model):
    reason: str = Field(min_length=1, max_length=300)


class Watch(Model):
    watching: bool


class Import(Model):
    text: str = Field(min_length=1, max_length=3000000)
    prices: bool = False
    confirm: str | None = Field(None, min_length=64, max_length=64)


class Outcome(Model):
    outcome: str = Field(min_length=1, max_length=2400)


class UpdateAsset(Model):
    name: Name
    maturity: Day | None = None


class Rename(Model):
    name: Name
