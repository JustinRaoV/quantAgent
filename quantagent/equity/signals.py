"""All features are trailing, calculated on one historical cross-section at a time."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal as D

import numpy as np

from ..db import Problem
from .archive import LISTED, PRICE_SCALE, ST, TRADED, UNCERTAIN, Market
from .broker import largest_reference
from .fundamentals import FINANCIAL, WINDOW, asof, calculate
from .neutral import Controls, codes_at, industry
from .spec import Mandate, Selector

REASONS = {
    "fixed": "固定持仓已占用",
    "young": "上市时长或因子历史不足",
    "st": "信号日为 ST 或 *ST",
    "inactive": "信号日停牌或无成交",
    "sparse": "近 20 日不足 18 日成交",
    "rights": "回看期内权益未能核清",
    "illiquid": "日均成交额低于门槛",
    "ticket": "每只初始预算不足一笔",
    "outside": "未进成交额前列",
    "unpublished": "信号日前没有已披露财报",
    "stale": "最近报告期已超出期限",
    "incomplete": "财报缺项、股本不足或分母无效",
    "bounds": "未达到因子筛选条件",
    "invalid": "所需因子无法计算",
    "classification": "信号日前尚无行业归属",
    "neutral": "市值无效、同行不足或中性化后无差异",
}


def percentiles(values, high):
    """Mid-ranked empirical percentile, including ties, independent of ticker ordering."""
    n = len(values)
    if n <= 1:
        return np.full(n, 50.0)
    ordered = np.sort(values)
    rank = (
        np.searchsorted(ordered, values, "left") + np.searchsorted(ordered, values, "right") - 1
    ) / 2
    return (rank if high else n - 1 - rank) * 100 / (n - 1)


def factors(market: Market, i: int, model: Selector, picks, amount, *, view=None, fields=None):
    fields = set(model.fields if fields is None else fields)
    financial = fields & FINANCIAL
    if financial and view is None:
        view = asof(
            market, i, picks, model.max_report_days, require_calendar=model.require_calendar
        )
    if model.weighting == "inverse_vol":
        fields.add("volatility60")
    # Gather only the required backward window, ending at this close. An excluded stock
    # cannot change another stock's percentile, even when it later enters the universe.
    lookback = max([model.lookback, *(WINDOW.get(k, 0) for k in fields)])
    change = market.change[i - lookback + 1 : i + 1, :][:, picks]
    values = {key: calculate(view, key) for key in sorted(financial)}
    for days in (20, 60, 120):
        name = f"momentum{days}"
        if name in fields:
            values[name] = (np.prod(1 + change[-days:], axis=0) - 1) * 100
    if "momentum252_21" in fields:
        values["momentum252_21"] = (np.prod(1 + change[-252:-21], axis=0) - 1) * 100
    if "volatility60" in fields:
        values["volatility60"] = np.std(change[-60:], axis=0, ddof=1) * np.sqrt(250) * 100
    if "drawdown120" in fields or "trend120" in fields:
        growth = np.cumprod(1 + change[-120:], axis=0)
        if "drawdown120" in fields:
            high = np.maximum(np.maximum.accumulate(growth, axis=0), 1)
            values["drawdown120"] = np.max(1 - growth / high, axis=0) * 100
        if "trend120" in fields:
            values["trend120"] = (growth[-1] / np.mean(growth, axis=0) - 1) * 100
    if "dividend365" in fields:
        values["dividend365"] = market.trailing[i, picks].astype(float)
    if "sharpe120" in fields:
        changes = change[-120:]
        with np.errstate(divide="ignore", invalid="ignore"):
            values["sharpe120"] = (
                changes.mean(axis=0) / np.std(changes, axis=0, ddof=1) * np.sqrt(250)
            )
    if "turnover20" in fields:
        values["turnover20"] = amount[picks]
    return values


def exposure(model: Selector, picks, values, selected, budget):
    if not len(selected):
        return {}
    per_name = budget / D(model.count)
    if model.weighting == "equal":
        return {int(picks[k]): per_name for k in selected}
    inv = [D(1) / D(str(float(values["volatility60"][k]))) for k in selected]
    return {
        int(picks[k]): per_name * len(selected) * w / sum(inv)
        for k, w in zip(selected, inv, strict=True)
    }


@dataclass
class Section:
    picks: np.ndarray
    amounts: np.ndarray
    raw: dict
    ranks: dict
    score: np.ndarray
    order: np.ndarray
    report: dict
    base: np.ndarray
    base_values: dict
    view: object | None
    positions: np.ndarray
    metrics: dict
    groups: np.ndarray | None


def filing(view, pos):
    if view is None or not (idx := view.current[pos]):
        return None
    r = view.f.rows[idx]
    return dict(
        period=int(r["period"]),
        published=int(r["published"]),
        known=int(r["known"]),
        confirmed=bool(r["matched"]),
    )


def section(market: Market, i: int, study: Mandate, *, full=False):
    """One score vector, fixed at the signal close, shared by selection and diagnostics."""
    model = study.selector
    if not model or i < 0 or i >= len(market.dates):
        raise Problem("请先选择有效的因子股票池与信号日")
    cutoff = market.dates[i]
    if i < model.lookback or (model.dividends and (cutoff - market.dates[0]).days < 365):
        raise Problem("本期之前的日线不足以计算所选因子，请将开始日后移")
    n = market.stock_count
    codes = codes_at(market, i)
    history = market.flags[: i + 1, :n]
    flags = history[-1]
    eligible = ((flags & LISTED) != 0) & np.isin(market.boards, model.boards)
    total = int(eligible.sum())
    excluded = {}
    removed = {}

    def reject(reason, mask):
        hit = eligible & mask
        excluded[reason] = int(hit.sum())
        if full:
            removed[reason] = np.flatnonzero(hit).tolist()
        eligible[hit] = False

    fixed = np.zeros(n, dtype=bool)
    for slot in study.fixed:
        j = market.fixed_at(slot.symbol, i)
        if j < n:
            fixed[j] = True
    reject("fixed", fixed)
    past = max(model.lookback, model.min_age - 1)
    if model.dividends:
        first = cutoff - timedelta(days=365)
        past = max(past, i - market.before_or_on(first))
    reject("young", i - market.listing[:n] < past)
    if model.exclude_st:
        reject("st", flags & ST != 0)
    reject("inactive", flags & TRADED == 0)
    reject("sparse", np.count_nonzero(history[-20:] & TRADED, axis=0) < 18)
    window = max(
        model.lookback,
        i - market.before_or_on(cutoff - timedelta(days=365)) if model.dividends else 0,
    )
    reject("rights", np.any(history[-window:] & UNCERTAIN, axis=0))
    amounts = np.mean(market.amount[i - 19 : i + 1, :n], axis=0, dtype=np.float64)
    reject("illiquid", amounts < float(model.min_amount))
    if model.affordable:
        # This explicit universe filter is fixed at inception for comparability with
        # ex-post factor groups. No dependence on realized NAV, fills or the next open.
        budget = study.capital * study.ranked_pct / 100 / model.count
        limit = np.where(
            market.boards == "科创板",
            largest_reference(study, cutoff, budget, 200),
            largest_reference(study, cutoff, budget, 100),
        )
        reject("ticket", market.close[i, :n] > limit)
    if model.liquid_top:
        s = np.flatnonzero(eligible)
        keep = s[np.lexsort((codes[s], -amounts[s]))[: model.liquid_top]]
        mask = np.ones(n, dtype=bool)
        mask[keep] = False
        reject("outside", mask)
    picks = np.flatnonzero(eligible)
    base = picks
    meta = groups = None
    if model.by_industry:
        meta, groups = industry(cutoff, codes[picks])
    view = (
        asof(market, i, picks, model.max_report_days, require_calendar=model.require_calendar)
        if model.financial
        else None
    )
    raw = factors(market, i, model, picks, amounts, view=view)
    base_values = raw
    issues = {}
    metrics = {}

    def explain(mask, field, metric=None):
        if not full:
            return
        for pos in np.flatnonzero(mask & eligible[picks]):
            j = int(picks[pos])
            if str(j) in issues:
                continue
            x = raw[field][pos]
            issues[str(j)] = dict(
                field=field,
                value=round(float(x), 8) if np.isfinite(x) else None,
                metric=round(float(metric[pos]), 8) if metric is not None else None,
                filing=filing(view, pos) if field in FINANCIAL else None,
            )

    def exclude_local(reason, mask):
        bad = np.zeros(n, dtype=bool)
        bad[picks[mask]] = True
        reject(reason, bad)

    if view is not None and FINANCIAL.intersection(model.fields):
        for k in model.fields:
            if k in FINANCIAL:
                explain(~np.isfinite(raw[k]), k)
        if FINANCIAL.intersection(model.fields) - {"market_cap"}:
            exclude_local("unpublished", view.absent)
            exclude_local("stale", view.old)
        exclude_local(
            "incomplete",
            ~np.logical_and.reduce([np.isfinite(raw[k]) for k in model.fields if k in FINANCIAL]),
        )
    valid = np.logical_and.reduce([np.isfinite(v) for v in raw.values()])
    if model.weighting == "inverse_vol":
        valid &= raw["volatility60"] > 1e-8
        explain(raw["volatility60"] <= 1e-8, "volatility60")
    for k in raw:
        if k not in FINANCIAL:
            explain(~np.isfinite(raw[k]), k)
    exclude_local("invalid", ~valid)
    scored = raw
    if groups is not None:
        exclude_local("classification", groups == 0)
        valid &= groups != 0
    if model.neutralize != "none":
        control = Controls(model.neutralize, groups, view.market_value if model.by_size else None)
        # Fit each factor on its own visible observations, before the user's
        # thresholds. Thresholds retain the original units and raw percentiles.
        scored = {f.field: control.transform(raw[f.field], f.field) for f in model.factors}
        available = np.logical_and.reduce([np.isfinite(v) for v in scored.values()])
        exclude_local("neutral", ~available)
        valid &= available
    constraints = []
    if model.bounds:
        passed = valid.copy()
        for b in model.bounds:
            values = raw[b.field]
            keep = np.isfinite(values)
            if b.scale == "percentile":
                # Per-date, per-factor percentiles, independent of other thresholds,
                # Score direction and future/missing observations cannot shift these cutoffs.
                finite = keep.copy()
                metric = np.full(len(values), np.nan)
                metric[finite] = percentiles(values[finite], True)
                values = metric
                metrics[b.field] = values
            if b.minimum is not None:
                keep &= values >= float(b.minimum)
            if b.maximum is not None:
                keep &= values <= float(b.maximum)
            lost = int(np.count_nonzero(passed & ~keep))
            explain(passed & ~keep, b.field, values)
            passed &= keep
            constraints.append(dict(field=b.field, failed=lost, remaining=int(passed.sum())))
        exclude_local("bounds", ~passed)
        valid = passed
    picks = picks[valid]
    raw = {field: v[valid] for field, v in raw.items()}
    ranks = {
        f.field: percentiles(scored[f.field][valid], f.direction == "high") for f in model.factors
    }
    denominator = float(sum(f.weight for f in model.factors))
    score = sum(ranks[f.field] * float(f.weight) for f in model.factors) / denominator
    order = np.lexsort((codes[picks], -score))
    report = dict(
        signal=cutoff, pool=total, eligible=len(picks), excluded=excluded, slots=model.count
    )
    if meta is not None:
        report["industry"] = meta
    if model.neutralize != "none":
        report["neutralize"] = model.neutralize
    if model.financial or model.bounds or full:
        report.update(
            base=len(base),
            constraints=constraints,
            coverage={k: int(np.isfinite(base_values[k]).sum()) for k in model.fields},
        )
    if full:
        report["removed"] = removed
        report["issues"] = issues
    return Section(
        picks,
        amounts,
        raw,
        ranks,
        score,
        order,
        report,
        base,
        base_values,
        view,
        np.flatnonzero(valid),
        metrics,
        groups[valid] if groups is not None else None,
    )


def choose(cut, model, held):
    """Keep buffered names first. Occupied sector slots are never silently relaxed."""
    order, picks = cut.order, cut.picks
    used = {}
    chosen, keep = [], []
    for retain in (True, False):
        if retain and not held:
            continue
        candidates = order[: model.count + model.buffer] if retain else order
        for k in candidates:
            if len(chosen) >= model.count:
                break
            if k in chosen or (retain and picks[k] not in held):
                continue
            if model.max_per_industry:
                sector = int(cut.groups[k])
                if used.get(sector, 0) >= model.max_per_industry:
                    continue
                used[sector] = used.get(sector, 0) + 1
            chosen.append(int(k))
            if retain:
                keep.append(int(k))
    return chosen, keep


def rank(market: Market, i: int, study: Mandate, held, *, full=False):
    """Allocate at most one slot per stock. Empty slots stay cash, including failed future fills."""
    cut = section(market, i, study, full=full)
    picks, raw, ranks, score, order = cut.picks, cut.raw, cut.ranks, cut.score, cut.order
    model = study.selector
    chosen, keep = choose(cut, model, held)
    weights = exposure(model, picks, raw, chosen, study.ranked_pct)
    display = order if full or model.max_per_industry else order[: model.count + 5 + model.buffer]
    samples = []
    for pos, k in enumerate(display, 1):
        j = int(picks[k])
        if not full and pos > model.count + 5 and j not in weights:
            continue
        details = {}
        if cut.groups is not None:
            details["industry_code"] = int(cut.groups[k])
        if record := filing(cut.view, cut.positions[k]):
            details["filing"] = record
        if model.bounds:
            details["filtered"] = [round(float(raw[b.field][k]), 6) for b in model.bounds]
            details["quantiles"] = {
                field: round(float(v[cut.positions[k]]), 6) for field, v in cut.metrics.items()
            }
        samples.append(
            dict(
                **details,
                id=j,
                symbol=market.code(j, i),
                rank=pos,
                score=round(float(score[k]), 6),
                selected=j in weights,
                kept=k in keep,
                weight=round(float(weights.get(j, 0)), 6),
                values=[round(float(raw[f.field][k]), 6) for f in model.factors],
                percentiles=[round(float(ranks[f.field][k]), 4) for f in model.factors],
                amount=round(float(cut.amounts[j]), 2),
                price=int(market.close[i, j]) / PRICE_SCALE,
            )
        )
    # "id" is just a lookup handle in a single fingerprint, never used to break ties.
    return weights, {**cut.report, "selected": len(chosen), "rows": samples}
