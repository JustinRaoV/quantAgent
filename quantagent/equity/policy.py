"""Dated ETF policies for the same cash book used by stock and fixed-weight studies."""

from __future__ import annotations

from decimal import Decimal as D

import numpy as np

from ..db import Problem
from .archive import LISTED, TRADED, UNCERTAIN, Market
from .spec import Inverse, Mandate, Parity, Rotation, Trend

VERSION = "etf-policy-1"


def risk_share(cov, weights):
    marginal = cov @ weights
    variance = weights @ marginal
    if not variance > 1e-18:
        raise Problem("组合历史波动接近零，无法估计风险贡献")
    return weights * marginal / variance


def risk_budget(cov, budget):
    """Positive solution of x_i (C x)_i = b_i. Scale to correlations for conditioning."""
    sigma = np.sqrt(np.diag(cov))
    if not np.isfinite(sigma).all() or min(sigma) < 1e-8:
        raise Problem("标的历史波动不足，不能估计风险预算")
    corr = cov / np.outer(sigma, sigma)
    if np.linalg.eigvalsh(corr)[0] < 1e-9:
        raise Problem("历史相关矩阵接近奇异，请增加收缩比例或调整候选池")
    b = np.asarray(budget, dtype=float)
    if not (b > 0).all() or not np.isfinite(b).all():
        raise Problem("风险预算须为正")
    b = b / b.sum()
    x = np.sqrt(b)
    # Cyclic coordinate descent of .5 x'R x - sum(b_i log x_i).
    for _ in range(512):
        for k in range(len(x)):
            linear = corr[k] @ x - x[k]
            root = np.hypot(linear, 2 * np.sqrt(b[k]))
            x[k] = (root - linear) / 2 if linear < 0 else 2 * b[k] / (root + linear)
        if np.max(np.abs(x * (corr @ x) - b)) < 1e-10:
            w = x / sigma
            return w / w.sum()
    raise Problem("风险预算未收敛，无法发布本次回测")


def month_offsets(dates, i, count):
    """At a non-month-end cutoff use the latest observable close for that partial month."""
    marks = [i]
    for j in range(i - 1, -1, -1):
        if (dates[j].year, dates[j].month) != (dates[j + 1].year, dates[j + 1].month):
            marks.append(j)
            if len(marks) == count:
                return marks[::-1]
    raise Problem(f"均线需要 {count} 个月的可见收盘价，请推迟开始日")


def decimals(weights, total):
    """Preserve the complete ETF budget to the last millionth of a percentage point."""
    out = [D(str(round(float(w) * float(total), 6))) for w in weights]
    out[int(np.argmax(weights))] += total - sum(out)
    return out


def policy(tape: Market, i: int, study: Mandate):
    """Return invested target percentages and a dated, auditable explanation. No future input."""
    rule = study.rule
    cols = [tape.lookup_at(x.symbol, i) for x in study.fixed]
    if min(cols) < tape.stock_count:
        raise Problem("动态配置池仅支持场内 ETF，个股可使用因子选股预算")
    if isinstance(rule, Trend):
        marks = month_offsets(tape.dates, i, rule.months)
        start = marks[0]
    else:
        start = i - rule.lookback
    if start < 0:
        raise Problem(f"截至 {tape.dates[i]} 缺少足够的历史信号数据，请推迟开始日")
    flags = tape.flags[start : i + 1, cols]
    changes = np.array(tape.change[start + 1 : i + 1, cols], dtype=float)
    problem = (
        np.any(((flags & LISTED) == 0) | ((flags & UNCERTAIN) != 0), axis=0)
        | np.any(~np.isfinite(changes) | (changes <= -1), axis=0)
        | (np.count_nonzero(flags & TRADED, axis=0) < len(flags) * 0.9)
    )
    if problem.any():
        invalid = "、".join(tape.code(cols[k], i) for k in np.flatnonzero(problem))
        raise Problem(
            f"{tape.dates[i]} {invalid} 历史不足、权益待核或成交日不足九成。请推迟开始日或更换标的"
        )
    budget = sum(x.weight for x in study.fixed)
    base = np.array([float(x.weight / budget) for x in study.fixed])
    rows = [dict(symbol=x.symbol, budget=float(x.weight)) for x in study.fixed]
    if isinstance(rule, (Parity, Inverse)):
        cov = np.cov(changes, rowvar=False)
        sigma = np.sqrt(np.diag(cov))
        if np.min(sigma) < 1e-8:
            raise Problem(f"{tape.dates[i]} 波动接近零，请延长窗口或更换标的")
        if isinstance(rule, Parity):
            alpha = float(rule.shrink_pct / 100)
            cov = (1 - alpha) * cov + alpha * np.diag(np.diag(cov))
            weights = risk_budget(cov, base)
        else:
            weights = (1 / sigma) / sum(1 / sigma)
        targets = decimals(weights, budget)
        for row, vol, share in zip(rows, sigma, risk_share(cov, weights), strict=True):
            row.update(
                vol=round(float(vol * np.sqrt(250) * 100), 6), risk=round(float(share * 100), 6)
            )
    elif isinstance(rule, Rotation):
        ret = np.expm1(np.log1p(changes).sum(axis=0))
        order = sorted(range(len(cols)), key=lambda k: (-ret[k], rows[k]["symbol"]))
        targets = [D(0)] * len(cols)
        seats = decimals(np.full(rule.top, 1 / rule.top), budget)
        for n, k in enumerate(order):
            rows[k].update(score=round(float(ret[k] * 100), 6), rank=n + 1)
            if n < rule.top and (rule.method == "relative" or ret[k] > 0):
                targets[k] = seats[n]
    else:
        levels = np.vstack((np.ones(len(cols)), np.cumprod(1 + changes, axis=0)))
        gap = levels[-1] / levels[np.array(marks) - start].mean(axis=0) - 1
        targets = []
        for k, row in enumerate(rows):
            row.update(score=round(float(gap[k] * 100), 6))
            targets.append(study.fixed[k].weight if gap[k] > 0 else D(0))
    for target, row in zip(targets, rows, strict=True):
        row["weight"] = float(target)
    if min(targets) < 0 or sum(targets) > budget:
        raise Problem("动态配置权重超出预算，回测已停止")
    return dict(zip(cols, targets, strict=True)), dict(
        method=rule.method,
        start=tape.dates[start],
        through=tape.dates[i],
        bars=i - start,
        cash=float(budget - sum(targets)),
        assets=rows,
    )
