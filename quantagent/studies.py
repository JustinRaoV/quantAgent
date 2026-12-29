"""Versioned local research definitions. Combinations own their component rules, never ledger cash."""

from __future__ import annotations

import json
from decimal import Decimal as D
from typing import Annotated, Literal, Self
from uuid import uuid4

from pydantic import Field, model_validator

from .db import Problem, now, save_setting, setting, today
from .rebalance import ListedCode
from .types import Amount, Cash, Day, Model, Name, Pct

StudyId = Annotated[str, Field(pattern="^[0-9a-f]{32}$")]


class Allocation(Model):
    symbol: ListedCode
    weight: Pct | None = Field(default=None, gt=0)

    @property
    def key(self):
        return self.symbol


class Part(Model):
    name: Name
    weight: Pct = Field(gt=0)
    mode: Literal["hold", "rebalance", "band", "buy_only", "ma", "momentum"]
    frequency: Literal["weekly", "monthly", "quarterly"] = "monthly"
    lookback: int = Field(default=60, ge=2, le=500, strict=True)
    top: int = Field(default=1, ge=1, le=12, strict=True)
    band_pct: Pct = Field(default=D(5), gt=0)
    band_scope: Literal["all", "asset"] = Field(default="all", exclude_if=lambda v: v == "all")
    targets: list[Allocation] = Field(min_length=1, max_length=12)

    @property
    def key(self):
        return self.name

    @property
    def warmup(self):
        if self.mode == "ma":
            return self.lookback
        if self.mode == "momentum":
            return self.lookback + 1
        return 1  # Even a fixed allocation needs a prior close for its opening tickets.

    @model_validator(mode="after")
    def valid(self) -> Self:
        if self.band_scope == "asset" and self.mode != "band":
            raise ValueError("仅阈值再平衡可按单项检查")
        if len({t.symbol for t in self.targets}) != len(self.targets):
            raise ValueError("同一策略内不能重复添加同一只 ETF")
        if self.mode == "momentum":
            if self.top > len(self.targets) or len(self.targets) < 2:
                raise ValueError("动量轮动至少需要 2 只 ETF，入选数不能超过标的数")
            if any(t.weight is not None for t in self.targets):
                raise ValueError("动量轮动按入选名额等权分配，不接受固定权重")
        elif (
            any(t.weight is None for t in self.targets)
            or sum(t.weight for t in self.targets) != 100
        ):
            raise ValueError("每条策略的标的权重须合计 100%")
        return self


class Study(Model):
    name: Name
    capital: Annotated[Amount, Field(le=D("10000000000"))]
    start: Day
    end: Day
    benchmark: ListedCode | None = "510300.SH"
    fee_bps: Pct = D(2)
    min_fee: Annotated[Cash, Field(le=D(1000))] = D(5)
    slippage_bps: Pct = D(2)
    buy_gap_pct: Pct = Field(default=D(2), le=20)
    parts: list[Part] = Field(min_length=1, max_length=8)

    @property
    def symbols(self):
        symbols = {a.symbol for part in self.parts for a in part.targets}
        if self.benchmark:
            symbols.add(self.benchmark)
        return sorted(symbols)

    @model_validator(mode="after")
    def valid(self) -> Self:
        if self.end > today() or self.start >= self.end:
            raise ValueError("请选定有效的历史日期区间，结束日不能晚于今天")
        if len({p.name for p in self.parts}) != len(self.parts):
            raise ValueError("组合中各策略名称不能重复")
        if sum(p.weight for p in self.parts) != 100:
            raise ValueError("各策略的资金占比须合计 100%")
        if any(self.capital * p.weight < 1 for p in self.parts):
            raise ValueError("每条策略至少分配 0.01 元")
        if len(self.symbols) > 24:
            raise ValueError("一次回测最多可使用 24 个不同代码，含基准")
        return self


def studies(c):
    items = [
        json.loads(r[0]) for r in c.execute("SELECT value FROM settings WHERE key GLOB 'study:*'")
    ]
    return sorted(items, key=lambda r: (r["updated"], r["id"]), reverse=True)


def _check(c, key, version):
    saved = setting(c, "study:" + key)
    if not saved or version != saved["version"]:
        raise Problem("研究方案已在其他页面修改或删除，请刷新工作台后重试")
    return saved


def save(c, study: Study, key=None, version=0):
    if key:
        old = _check(c, key, version)
        if (len(study.parts) > 1) != (len(old["study"]["parts"]) > 1):
            raise Problem("请把新的策略类型另存为独立方案")
    for item in studies(c):
        other = item["study"]
        if (
            item["id"] != key
            and study.name == other["name"]
            and (len(study.parts) > 1) == (len(other["parts"]) > 1)
        ):
            raise Problem("已存在同名方案，请换一个名称")
    record = {
        "id": key or uuid4().hex,
        "version": version + 1,
        "updated": now(),
        "study": study.model_dump(),
    }
    save_setting(c, "study:" + record["id"], record)
    return record


def remove(c, key, version):
    _check(c, key, version)
    c.execute("DELETE FROM settings WHERE key=?", ("study:" + key,))
