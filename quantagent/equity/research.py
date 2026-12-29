"""Research a dated, pre-score cross-section and explain exactly one calculation."""

from __future__ import annotations

from bisect import bisect_right
from datetime import timedelta

import numpy as np

from ..db import Problem
from .archive import LISTED, TRADED, UNCERTAIN
from .asof import iso, quarter_end
from .fundamentals import CATALOG, FINANCIAL, PER_SHARE, VALUATION, WINDOW, asof, calculate
from .notices import notice_url
from .signals import choose, factors, filing, percentiles, section
from .vintages import CLOSE, INPUTS, OBSERVED, PIT

SOURCES = {1: "历史公告快照", 2: "三表披露", 3: "后续披露版本", 4: "本机观测修订"}


def clean(x):
    return round(float(x), 8) if np.isfinite(x) else None


def position(tape, day):
    i = tape.before_or_on(day)
    if i < 0 or tape.dates[i] != day:
        raise Problem("请选择历史库内的交易日")
    return i


def distribution(values):
    finite = values[np.isfinite(values)]
    if not len(finite):
        return dict(valid=0, quantiles=[], bins=[])
    q = np.quantile(finite, [0, 0.01, 0.1, 0.25, 0.5, 0.75, 0.9, 0.99, 1])
    low, high = q[1], q[-2]
    if low == high:
        low, high = q[0], q[-1]
    if low == high:
        return dict(
            valid=len(finite),
            quantiles=list(map(clean, q)),
            bins=[len(finite)],
            lo=clean(low),
            hi=clean(high),
        )
    # Capped tails apply to the chart only. The profile distribution and eligibility filters keep original units.
    log = low > 0 and high > q[4] * 5
    edges = np.geomspace(low, high, 25) if log else np.linspace(low, high, 25)
    freq = np.histogram(np.clip(finite, low, high), bins=edges)[0]
    return dict(
        valid=len(finite),
        quantiles=list(map(clean, q)),
        bins=freq.tolist(),
        lo=clean(low),
        hi=clean(high),
        log=bool(log),
        edges=list(map(clean, edges)),
    )


def universe(tape, i, selector, cut):
    result = dict(cut.base_values)
    picks = cut.base
    can_report = (
        tape.financial is not None and tape.meta["dates"][i] <= tape.financial.summary["through"]
    )
    if can_report:
        view = cut.view or asof(
            tape, i, picks, selector.max_report_days, require_calendar=selector.require_calendar
        )
        for k in FINANCIAL:
            if k not in result:
                result[k] = calculate(view, k)
    extra = {k for k, w in WINDOW.items() if w <= i and k not in result}
    if (tape.dates[i] - tape.dates[0]).days < 365:
        extra.discard("dividend365")
    other = factors(tape, i, selector, picks, cut.amounts, fields=extra)
    for k in extra:
        w = (
            WINDOW[k]
            if k != "dividend365"
            else i - tape.before_or_on(tape.dates[i] - timedelta(days=365))
        )
        x = other[k]
        if w > selector.lookback:
            bad = (i - tape.listing[picks] < w) | np.any(
                tape.flags[i - w + 1 : i + 1, :][:, picks] & UNCERTAIN, axis=0
            )
            x = np.where(bad, np.nan, x)
        result[k] = x
    return result


def correlation(a, b):
    common = np.isfinite(a) & np.isfinite(b)
    if common.sum() < 3:
        return None
    x, y = percentiles(a[common], True) - 50, percentiles(b[common], True) - 50
    d = np.linalg.norm(x) * np.linalg.norm(y)
    return clean(x @ y / d) if d > 1e-9 else None


def profile(query, tape):
    i = position(tape, query.signal)
    model = query.study.selector
    if not model:
        raise Problem("请在多因子选股中研究因子")
    cut = section(tape, i, query.study)
    all_values = universe(tape, i, model, cut)
    fields = model.fields
    active = query.field
    x = all_values.get(active, np.full(len(cut.base), np.nan))
    selected, _ = choose(cut, model, set())
    chosen = cut.positions[selected]
    counts = {k: int(np.isfinite(v).sum()) for k, v in all_values.items()}
    ranked = cut.positions[cut.order]
    leaders = []
    for pos, k in enumerate(cut.order):
        if pos >= max(model.count, 10) and k not in selected:
            continue
        j = int(cut.picks[k])
        leaders.append(
            dict(
                symbol=tape.code(j, i),
                rank=pos + 1,
                score=clean(cut.score[k]),
                selected=k in selected,
                industry_code=int(cut.groups[k]) if cut.groups is not None else None,
                value=clean(x[ranked[pos]]),
                values={field: clean(cut.raw[field][k]) for field in fields},
            )
        )
    direction = query.direction or CATALOG[active][1]
    ok = np.flatnonzero(np.isfinite(x))
    top = ok[
        np.lexsort(
            (
                [tape.code(int(j), i) for j in cut.base[ok]],
                x[ok] * (1 if direction == "low" else -1),
            )
        )
    ]
    candidates = [
        dict(
            symbol=tape.code(int(cut.base[p]), i),
            value=clean(x[p]),
            qualified=bool(p in cut.positions),
            selected=bool(p in chosen),
        )
        for p in top[:10]
    ]
    related = {k: correlation(x, all_values[k]) for k in fields if k != active}
    weights = sum(float(f.weight) for f in model.factors)
    exposure = []
    for f in model.factors:
        k = f.field
        avg = float(np.mean(cut.ranks[k][selected])) if len(selected) else np.nan
        exposure.append(
            dict(
                field=k,
                weight=clean(float(f.weight) / weights * 100),
                mean=clean(avg),
                points=clean(avg * float(f.weight) / weights),
            )
        )
    return dict(
        fingerprint=tape.fingerprint,
        signal=query.signal,
        field=active,
        available=active in all_values,
        screen={**cut.report, "base": len(cut.base), "selected": len(selected)},
        counts=counts,
        distribution=distribution(x),
        median=clean(np.median(x[chosen][np.isfinite(x[chosen])]))
        if np.isfinite(x[chosen]).any()
        else None,
        leaders=leaders,
        candidates=candidates,
        correlations=related,
        exposure=exposure,
    )


def publication(tape, row):
    known = iso(row["known"])
    start = bisect_right(tape.meta["dates"], known)
    effective = tape.meta["dates"][start] if 0 < start < len(tape.dates) else None
    return dict(
        period=iso(row["period"]),
        published=iso(row["published"]),
        known=known,
        effective=effective,
        confirmed=bool(row["matched"]),
        source=SOURCES[int(row["source"])],
        document=notice_url(row["document"].decode()) if row["document"] else None,
    )


def exposures(query, tape):
    """Post-simulation only. No forward prices, user balances or strategy weights are needed."""
    i = position(tape, query.signal)
    ids = [tape.lookup_at(s, i) for s in query.symbols]
    if len(set(ids)) != len(ids) or any(j >= tape.stock_count for j in ids):
        raise Problem("期末财务分析仅支持不重复的股票")
    view = asof(tape, i, ids, query.max_report_days, require_calendar=query.require_calendar)
    values = {key: calculate(view, key) for key in sorted(FINANCIAL)}
    rows = {}
    for pos, (symbol, j) in enumerate(zip(query.symbols, ids, strict=True)):
        listed = bool(tape.flags[i, j] & LISTED)
        rows[symbol] = dict(
            listed=listed,
            filing=filing(view, pos) if listed else None,
            values={k: clean(x[pos]) for k, x in values.items()} if listed else {},
        )
    return dict(fingerprint=tape.fingerprint, signal=query.signal, rows=rows)


def fields_of(row, keys):
    names = set(keys)
    if row["source"] != PIT:
        if "roa_ytd" in names:
            names.update(["net", "assets", "begin_assets"])
        if "asset_turn" in names:
            names.update(["revenue", "assets", "begin_assets"])
    if row["source"] == PIT or "equity" in names:
        for k in keys:
            if k in PER_SHARE and (row["source"] == PIT or k == "equity"):
                names.update(["shares", PER_SHARE[k]])
    return [
        dict(field=k, label=label, value=clean(row[k])) for k, label in INPUTS.items() if k in names
    ]


def proof(query, tape):
    i = position(tape, query.signal)
    j = tape.lookup_at(query.symbol, i)
    if j >= tape.stock_count or not tape.flags[i, j] & LISTED:
        raise Problem("该日不是这只股票的上市区间")
    field = query.field
    if field not in FINANCIAL:
        raise Problem("价格因子请在选股记录中核对")
    view = asof(
        tape, i, [j], query.max_report_days, trace=True, require_calendar=query.require_calendar
    )
    value = clean(calculate(view, field)[0])
    cap = view.capital[0]
    needs_report = field != "market_cap"
    reason = None
    if needs_report and view.absent[0]:
        reason = "信号日之前没有可见的财报"
    elif needs_report and view.old[0]:
        reason = f"报告期末距信号日超过 {query.max_report_days} 天"
    elif field in VALUATION and not tape.flags[i, j] & TRADED:
        reason = "当天没有成交，不使用停牌估值"
    elif field in VALUATION and view.gap[0]:
        reason = f"{iso(view.gap[0])} 除权后的总股本尚未核清，暂停计算估值"
    elif field in VALUATION and not np.isfinite(view.market_value[0]):
        reason = "无法核实当时总股本，或该证券为存托凭证"
    elif any(k == 0 for _, k in view.trace):
        reason = "所需财报在信号日前未披露或没有可信版本"
    elif query.require_calendar and any(not view.f.rows["matched"][k] for _, k in view.trace):
        reason = "所需报告的公告日未能与披露日历交叉核对"
    elif value is None:
        if any(
            not np.isfinite(view.f.rows[name][k])
            for (_, k), names in view.trace.items()
            for name in names
        ):
            reason = "原始字段或报告期股本缺失"
        else:
            reason = "计算分母、同比基数或复合增长端点非正，按缺失处理"
    periods = []
    # Research-only version list. Do not reveal even the *existence* of a future revision.
    if view.current[0] and needs_report:
        requested = {q: keys for (q, _), keys in view.trace.items()}
        recent = set(range(int(view.q[0]) - 7, int(view.q[0]) + 1))
        for q in sorted(recent | set(requested), reverse=True):
            versions = view.f.versions(j, q, view.day)
            keys = requested.get(q)
            if not len(versions) and not keys:
                continue
            detail = []
            for row in versions:
                fields = keys or ("sales", "parent", "core", "cash", "eps", "roe", "debt")
                values = fields_of(row, fields)
                names = {v["field"] for v in values}
                detail.append(
                    dict(
                        **publication(tape, row),
                        values=values,
                        opening=iso(row["begin_known"]) if "begin_assets" in names else None,
                        basis=iso(row["share_day"]) if "shares" in names else None,
                    )
                )
            periods.append(dict(period=iso(quarter_end(q)), used=keys is not None, versions=detail))
    capital = None
    if field in VALUATION and view.cap_index[0] and not view.gap[0]:
        capital = dict(
            shares=clean(cap["shares"]),
            day=iso(cap["end"]),
            notice=iso(cap["notice"]),
            source="当日收盘市值换算"
            if cap["source"] == CLOSE
            else "本机观测修订"
            if cap["source"] == OBSERVED
            else "股本变动公告",
            document=notice_url(cap["document"].decode()) if cap["document"] else None,
        )
    return dict(
        fingerprint=tape.fingerprint,
        symbol=query.symbol,
        signal=query.signal,
        field=field,
        value=None if reason else value,
        reason=reason,
        periods=periods,
        capital=capital,
        price=clean(view.price[0]),
        components={k: clean(x) for k, x in view.components.items()},
    )


def chronology(query, tape):
    """One issuer's values at earlier month-ends, and all visible report versions.

    Anchor the month boundary to the requested signal (never inspect the following
    session to decide if the selected date ends a month). The percentile compares
    against *previous* months, independent of the cross-section used for scoring.
    """
    i = position(tape, query.signal)
    j = tape.lookup_at(query.symbol, i)
    if j >= tape.stock_count or not tape.flags[i, j] & LISTED or query.field not in FINANCIAL:
        raise Problem("请选择信号日已上市的股票和基本面因子")
    values = []
    idx = i
    for _ in range(61):
        if idx < 0 or not tape.flags[idx, j] & LISTED:
            break
        day = tape.dates[idx]
        panel = asof(tape, idx, [j], query.max_report_days, require_calendar=query.require_calendar)
        if idx == i:
            cutoff = panel.day
            stream = panel.f
        value = clean(calculate(panel, query.field)[0])
        values.append(dict(day=day, symbol=tape.code(j, idx), value=value, filing=filing(panel, 0)))
        idx = tape.before_or_on(day.replace(day=1) - timedelta(days=1))
    prior = [p["value"] for p in values[1:] if p["value"] is not None]
    current = values[0]["value"]
    percentile = None
    if len(prior) >= 12 and current is not None:
        below = sum(x < current for x in prior)
        ties = sum(x == current for x in prior)
        percentile = clean((below + ties / 2) * 100 / len(prior))
    start, stop = np.searchsorted(stream.stock, [j, j + 1])
    visible = stream.rows[start:stop]
    reports = []
    for item in visible[visible["known"] < cutoff]:
        reports.append(
            dict(
                **publication(tape, item),
                **{
                    k: clean(item[k])
                    for k in ("sales", "parent", "core", "cash", "eps", "roe", "debt")
                },
            )
        )
    return dict(
        fingerprint=tape.fingerprint,
        signal=query.signal,
        symbol=query.symbol,
        field=query.field,
        percentile=percentile,
        valid=len(prior),
        values=values[::-1],
        reports=reports[::-1],
    )
