"""One dated universe for all 60 hypotheses; decisions are fixed before observing a return."""

from __future__ import annotations

from bisect import bisect_left, bisect_right
from calendar import monthrange
from dataclasses import dataclass
from datetime import date
from typing import Self

import numpy as np
from pydantic import ConfigDict, Field, model_validator

from ..db import Problem
from ..types import Model
from .diagnostics import returns
from .fundamentals import CATALOG
from .neutral import PROTOCOL as P
from .neutral import Control, Controls, codes_at, industry
from .research import universe
from .signals import section
from .spec import Factor, Feature, Mandate, StockBoard

FIELDS = tuple(CATALOG)
HIGH = np.asarray([CATALOG[k][1] == "high" for k in FIELDS])
IC, NAMES, TOTAL, TURN, SPREAD, MATCH, LARGE, FILLED, VALUE_SPREAD, GROUP = range(10)
# Five group means follow GROUP. All means, spreads and turnover are in percent.
WIDTH = GROUP + 5


def months(d):
    return d.year * 12 + d.month - 1


class Design(Model):
    model_config = ConfigDict(validate_default=True)
    capital: int = Field(P["capital"], ge=10000, le=100000000, strict=True)
    start: date = date.fromisoformat(P["start"])
    validation: date = date.fromisoformat(P["validation"])
    holdout: date = date.fromisoformat(P["holdout"])
    end: date = date.fromisoformat(P["end"])
    control: Control = P["control"]
    boards: list[StockBoard] = Field(
        default_factory=lambda: list(P["boards"]), min_length=1, max_length=4
    )
    require_calendar: bool = Field(False, strict=True)
    min_amount: int = Field(P["min_amount"], ge=0, le=1000000, strict=True)
    min_ic: float = Field(P["screen"]["min_ic"], ge=0, le=0.20)
    coverage: int = Field(P["screen"]["min_coverage_pct"], ge=1, le=100, strict=True)
    correlation: float = Field(P["screen"]["max_absolute_correlation"], ge=0.15, le=0.95)
    factor_count: int = Field(P["screen"]["max_factors"], ge=2, le=8, strict=True)
    candidates: list[Feature] = Field(default_factory=list, max_length=len(FIELDS))
    reference: list[Factor] = Field(
        default_factory=lambda: [
            Factor(field=k, direction=CATALOG[k][1], weight=25) for k in P["reference_factors"]
        ],
        min_length=1,
        max_length=8,
    )
    stock_count: int = Field(P["portfolio"]["stock_count"], ge=2, le=30, strict=True)
    buffer: int = Field(P["portfolio"]["buffer"], ge=0, le=100, strict=True)
    max_per_industry: int = Field(P["portfolio"]["max_per_industry"], ge=0, le=30, strict=True)
    fee_bps: float = Field(P["portfolio"]["fee_bps"], ge=0, le=30)
    min_fee: float = Field(P["portfolio"]["min_fee"], ge=0, le=50)
    slippage_bps: float = Field(P["portfolio"]["slippage_bps"], ge=0, le=40)
    stock_pct: int = Field(40, ge=10, le=100, strict=True)

    @model_validator(mode="after")
    def valid(self) -> Self:
        if len(set(self.boards)) != len(self.boards) or len(set(self.candidates)) != len(
            self.candidates
        ):
            raise ValueError("板块和因子不能重复")
        self.boards.sort(key=P["boards"].index)
        self.candidates.sort(key=FIELDS.index)
        for f in self.reference:
            f.weight = f.weight.normalize()
        reference = {x.field for x in self.reference}
        if len(reference) != len(self.reference):
            raise ValueError("自选对照不能重复使用同一因子")
        if "market_cap" in reference and self.control in ("industry_size", "size"):
            raise ValueError("市值不能对自己做中性化，请换一个对照因子")
        if (
            any(v.day != 1 for v in (self.start, self.validation, self.holdout))
            or self.end.day != monthrange(self.end.year, self.end.month)[1]
        ):
            raise ValueError("研究从月初开始，截止日需为月末")
        if self.validation.month != 1 or self.holdout.month != 1:
            raise ValueError("验证和留出阶段都从 1 月开始")
        if (
            self.start < date.fromisoformat(P["start"])
            or months(self.validation) - months(self.start) < 37
        ):
            raise ValueError("研究最早从 2016 年 2 月起，扣除隔离月后训练至少 36 个月")
        if (
            self.validation < date(2020, 1, 1)
            or self.validation >= self.holdout
            or months(self.end) - months(self.holdout) < 11
        ):
            raise ValueError("验证阶段最早从 2020 年起，验证与留出阶段各需至少一年")
        if any(
            abs(x * 100 - round(x * 100)) > 1e-8
            for x in (self.min_fee, self.fee_bps, self.slippage_bps)
        ):
            raise ValueError("交易费用最多两位小数")
        return self

    def panels(self):
        return self.model_dump(
            include={"start", "end", "control", "boards", "require_calendar", "min_amount"}
        )

    def pool(self):
        # A common price, corporate action and listing warm-up for the complete directory.
        return Mandate(
            name="因子横截面",
            capital=self.capital,
            start=self.start,
            end=self.end,
            benchmark=None,
            selector=dict(
                boards=self.boards,
                min_age=P["min_age"],
                min_amount=self.min_amount,
                factors=[
                    dict(field=k, weight=50, direction="high")
                    for k in ("momentum252_21", "dividend365")
                ],
                count=self.stock_count,
                require_calendar=self.require_calendar,
            ),
        )


@dataclass
class Panel:
    periods: list[dict]
    raw: np.ndarray
    adjusted: np.ndarray
    correlations: np.ndarray

    def take(self, index):
        ids = np.arange(len(self.periods))[index]
        if len(ids) == 0:
            raise Problem("没有符合条件的完整月份")
        return Panel(
            [self.periods[i] for i in ids],
            self.raw[ids],
            self.adjusted[ids],
            self.correlations[ids],
        )

    def prior(self, cutoff):
        # E.g. a 2024-01-01 fit can know completed outcomes only through November 2023.
        limit = months(cutoff) - P["exclude_months_before_split"]
        return self.take(
            np.array([months(date.fromisoformat(r["end"])) < limit for r in self.periods])
        )


def rank01(x):
    """Same midranks as the trading engine. Precondition: nonempty finite input."""
    n = len(x)
    if n < 2:
        return np.full(n, 0.5)
    order = np.argsort(x, kind="stable")
    sorted_x = x[order]
    change = sorted_x[1:] != sorted_x[:-1]
    r = np.empty(n)
    if change.all():
        r[order] = np.arange(n)
    else:
        ends = np.r_[0, np.flatnonzero(change) + 1, n]
        r[order] = np.repeat((ends[:-1] + ends[1:] - 1) / 2, np.diff(ends))
    return r / (n - 1)


def rho(x, y):
    if len(x) < P["min_section"]:
        return np.nan
    a = rank01(x) - 0.5
    b = rank01(y) - 0.5
    denom = np.sqrt((a @ a) * (b @ b))
    return float((a @ b) / denom) if denom > 1e-12 else np.nan


def pairs(x):
    """Pairwise correlations of within-universe percentile scores on shared names."""
    m = np.isfinite(x).astype(float)
    z = np.where(m > 0, x, 0)
    n = m @ m.T
    sums = z @ m.T
    with np.errstate(all="ignore"):
        cov = z @ z.T - sums * sums.T / n
        ss = (z * z) @ m.T - sums**2 / n
        return np.where(
            (n >= P["min_section"]) & (ss > 1e-10) & (ss.T > 1e-10),
            np.clip(cov / np.sqrt(ss * ss.T), -1, 1),
            np.nan,
        )


def scores(matrix):
    out = np.full_like(matrix, np.nan)
    for j, x in enumerate(matrix):
        good = np.isfinite(x)
        if good.any():
            v = rank01(x[good])
            out[j, good] = v if HIGH[j] else 1 - v
    return out


def value_spread(x, caps, main, outcomes):
    """Diagnostic only. Set main-board breakpoints before looking at any missing outcomes."""
    pool = np.isfinite(x) & np.isfinite(caps) & (caps > 0)
    base = x[pool & main]
    if len(base) < P["min_section"]:
        return np.nan
    lo, hi = np.quantile(base, [0.2, 0.8])
    if lo >= hi:
        return np.nan

    def leg(take):
        ids = take & pool & np.isfinite(outcomes)
        if np.count_nonzero(ids) < 10:
            return np.nan
        return np.average(outcomes[ids], weights=caps[ids])

    return leg(x >= hi) - leg(x <= lo)


def observe(ranked, raw, ids, outcomes, entry, large, last, *, caps=None, main=None):
    result = np.full((len(ranked), WIDTH), np.nan)
    groups = []
    for j, x in enumerate(ranked):
        eligible = np.isfinite(x)
        valid = eligible & np.isfinite(outcomes)
        result[j, NAMES] = eligible.sum()
        result[j, TOTAL] = valid.sum()
        group = set(ids[eligible & (x >= 0.8)].tolist())
        groups.append(group)
        if last is not None and group and last[j]:
            result[j, TURN] = 100 * len(last[j] - group) / len(last[j])
        if valid.sum() < P["min_section"]:
            continue
        v, y = x[valid], outcomes[valid]
        result[j, IC] = rho(v, y)
        if raw is not None:
            result[j, MATCH] = rho(raw[j, valid], y)
            for col, take in ((LARGE, large), (FILLED, entry)):
                ok = valid & take
                result[j, col] = rho(x[ok], outcomes[ok])
        bins = np.minimum((v * 5).astype(int), 4)
        means = np.divide(
            np.bincount(bins, weights=y, minlength=5), np.maximum(1, np.bincount(bins, minlength=5))
        )
        means[np.bincount(bins, minlength=5) == 0] = np.nan
        result[j, GROUP:] = means
        result[j, SPREAD] = means[-1] - means[0]
        if caps is not None:
            result[j, VALUE_SPREAD] = value_spread(x, caps, main, outcomes)
    return result, groups


def schedule(tape, design):
    if tape.financial is None:
        raise Problem("请先同步历史财报与股本")
    if (
        design.end.strftime("%Y-%m")
        > min(tape.summary["last"], tape.financial.summary["through"])[:7]
    ):
        raise Problem("截止月份超出行情或财报库，需先同步")
    start = bisect_left(tape.dates, design.start)
    stop = bisect_right(tape.dates, design.end)
    if start < 252 or stop <= start or tape.dates[start - 1] >= design.start:
        raise Problem("回看日线不足，请后移训练起点")
    exits = [
        i
        for i in range(start, stop)
        if i == stop - 1 or months(tape.dates[i]) != months(tape.dates[i + 1])
    ]
    previous = start
    for last in exits:
        if months(tape.dates[previous]) != months(tape.dates[last]) or last == previous:
            raise Problem("交易日历缺少完整月份")
        yield previous, last
        previous = last + 1


def scan(tape, design, progress=lambda *_: None):
    calendar = list(schedule(tape, design))
    if len(calendar) != months(design.end) - months(design.start) + 1:
        raise Problem("交易月份不完整")
    study = design.pool()
    periods, raw_rows, adjusted_rows, corr = [], [], [], []
    last_raw = last_adj = None
    for n, (start, end) in enumerate(calendar):
        i = start - 1
        progress(
            f"按月检验 {tape.dates[start]:%Y-%m} · {n + 1}/{len(calendar)}",
            int(60 * n / len(calendar)),
        )
        cut = section(tape, i, study)
        ids = cut.base
        values = universe(tape, i, study.selector, cut)
        matrix = np.stack([values[k] for k in FIELDS])
        public, labels = industry(tape.dates[i], codes_at(tape, i)[ids])
        caps = values["market_cap"]
        valid = caps[np.isfinite(caps)]
        large = caps >= np.quantile(valid, 0.3) if len(valid) else np.zeros(len(ids), dtype=bool)
        main = np.isin(tape.boards[ids], P["boards"][:2])
        ctl = Controls(design.control, labels, caps)
        raw = scores(matrix)
        adjusted = scores(
            np.stack([ctl.transform(x, k) for k, x in zip(FIELDS, matrix, strict=True)])
        )
        corr.append(pairs(adjusted))
        # No calls to returns until the pool, factor values, ranks and correlations are fixed.
        outcomes, filled = returns(tape, ids, start, end, study.buy_gap_pct, entries=True)
        r, last_raw = observe(
            raw, None, ids, outcomes, filled, large, last_raw, caps=caps, main=main
        )
        a, last_adj = observe(
            adjusted, raw, ids, outcomes, filled, large, last_adj, caps=caps, main=main
        )
        raw_rows.append(r)
        adjusted_rows.append(a)
        periods.append(
            dict(
                signal=tape.meta["dates"][i],
                entry=tape.meta["dates"][start],
                end=tape.meta["dates"][end],
                pool=len(ids),
                industry=public["quarter"],
                issued=public["issued"],
                age=public["age"],
                unknown_industry=int((labels == 0).sum()),
                unknown_cap=int((~np.isfinite(caps)).sum()),
                blocked=int((~filled & np.isfinite(outcomes)).sum()),
                missing=int((~np.isfinite(outcomes)).sum()),
            )
        )
    return Panel(periods, np.stack(raw_rows), np.stack(adjusted_rows), np.stack(corr))
