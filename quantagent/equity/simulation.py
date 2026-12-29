"""Chronological portfolio replay: previous-close selection, auction orders and settlement."""

from __future__ import annotations

import hashlib
from decimal import Decimal as D

import numpy as np

from ..backtest import month_table, percentage, performance, period
from ..db import Problem, dump
from ..ledger import ZERO, money
from ..strategy import within_asset_band
from .archive import LISTED, TRADED, UNCERTAIN, Market
from .broker import Book, price
from .neutral import INDUSTRY_SHA, PROTOCOL
from .policy import VERSION as POLICY_VERSION
from .policy import policy
from .signals import rank
from .spec import Factor, Mandate

ENGINE = "mixed-4"


def research_source(study):
    sel = study.selector
    if not sel or (sel.neutralize == "none" and not sel.by_industry):
        return POLICY_VERSION if study.rule else None
    sources = (INDUSTRY_SHA if sel.by_industry else None, PROTOCOL["version"])
    return (*sources, POLICY_VERSION) if study.rule else sources


def participation(tape, day, symbol, side, quantity):
    """End-of-day feasibility check only. Never feed realised volume into order sizing or fills."""
    i = tape.before_or_on(day)
    j = tape.lookup_at(symbol, i)
    volume = int(tape.volume[i, j])
    if quantity > volume:
        label = "买入" if side == "buy" else "卖出"
        raise Problem(
            f"{day} {symbol} 同向模拟{label} {quantity:,} 股或份，超过全天成交量 {volume:,}。"
            "未发布收益，也未按事后数据缩单。请调低参与比例或资金规模。"
        )
    return dict(
        day=day,
        symbol=symbol,
        side=side,
        quantity=quantity,
        volume=volume,
        pct=percentage(D(quantity) / volume),
    )


def audit_fills(tape, orders):
    peak = None
    for order in orders:
        if order["reason"]:
            continue
        row = participation(tape, order["day"], order["symbol"], order["side"], order["quantity"])
        order.update(day_volume=row["volume"], volume_pct=row["pct"])
        if not peak or row["pct"] > peak["pct"]:
            peak = row
    return peak


def boundary(day, freq):
    if freq == "once":
        return None
    if freq == "annual":
        return day.year
    if freq == "semiannual":
        return day.year, (day.month - 1) // 6
    return period(day, freq)


def benchmark_path(tape, symbol, start, end, capital):
    """Theoretical ETF total return: the first open, no prior overnight return or fees."""
    j = tape.lookup(symbol)
    if j < tape.stock_count:
        raise Problem("请选择历史覆盖完整的 ETF 作为基准")
    flags = tape.flags[start : end + 1, j]
    if (
        not flags[0] & TRADED
        or np.any(flags & LISTED == 0)
        or np.any(flags[1:] & UNCERTAIN)
        or any("liquidation" in tape.actions.get(i, {}).get(j, {}) for i in range(start, end + 1))
    ):
        raise Problem(f"{symbol} 在回测期内的基准数据不足，请换基准或缩短区间")
    value = capital * price(tape.close[start, j]) / price(tape.opening[start, j])
    values = [value]
    for i in range(start + 1, end + 1):
        value *= 1 + D(str(float(tape.change[i, j])))
        values.append(value)
    return performance(tape.dates[start : end + 1], values, capital)


def allocate(tape, study, i, held):
    ranked = {}
    report = None
    if study.selector:
        ranked, report = rank(tape, i, study, held)
    detail = None
    if study.rule:
        weights, detail = policy(tape, i, study)
    else:
        weights = {}
        for x in study.fixed:
            j = tape.fixed_at(x.symbol, i)
            weights[j] = weights.get(j, ZERO) + x.weight
    weights.update(ranked)
    return weights, report, detail


def decide(book, i):
    study = book.spec
    tape = book.tape
    nav = book.nav(i)
    stamp = tape.dates[i].isoformat()
    held = set(book.lots) | set(book.frozen)
    weights, screen, detail = allocate(tape, study, i, held)
    idle = D(str(detail["cash"])) if detail else ZERO
    reserve = money(nav * (study.reserve_pct + idle) / 100)
    sell = []
    to_buy = {}
    targets = []
    for j in sorted(held | set(weights), key=lambda k: tape.code(k, i)):
        current = book.value(j, i)
        weight = weights.get(j, ZERO)
        goal = money(nav * weight / 100)
        diff = goal - current
        reason = ""
        if j in book.frozen:
            reason = "换股等待上市"
        elif within_asset_band(current, goal, nav, study.drift_pct):
            reason = "偏差未达阈值"
        elif diff < 0:
            sell.append(book.ticket(stamp, i, j, diff))
        elif diff > 0:
            to_buy[j] = goal
        targets.append(
            dict(
                symbol=tape.code(j, i),
                weight=round(float(weight), 6),
                target=goal,
                before=current,
                prior=book.shares(j),
                reason=reason,
            )
        )
    info = dict(
        signal=stamp,
        nav=nav,
        cash=book.cash,
        prior=sorted(tape.code(j, i) for j in held),
        targets=targets,
        screen=screen,
        deferred=False,
    )
    if detail:
        info["policy"] = detail
    return info, sell, to_buy, reserve


def close_of_execution(book, signal, i, nav):
    """Post-trade marks are observations. Do not feed them back into the decision."""
    tape = book.tape
    positions = {}
    for j in sorted(set(book.lots) | set(book.frozen)):
        value = book.value(j, i)
        positions[tape.code(j, signal)] = dict(
            symbol=tape.code(j, i),
            shares=book.shares(j),
            value=value,
            weight=percentage(value / nav) if nav else None,
            frozen=j in book.frozen,
        )
    cash = book.cash + book.pending()
    if sum((p["value"] for p in positions.values()), cash) != nav:
        raise Problem("调仓后仓位与资产不符，结果未发布")
    return dict(
        day=tape.dates[i],
        nav=nav,
        cash=book.cash,
        receivable=book.pending(),
        liquid_weight=percentage(cash / nav) if nav else None,
        positions=positions,
    )


def prepare(book, signal):
    """Same prior-close reservation logic for the audit preview and the historical replay."""
    info, sells, buys, reserve = decide(book, signal)
    info["deferred"] = bool(buys and any(not t.reason for t in sells))
    if info["deferred"]:
        return info, sells, buys, reserve
    orders = book.purchases(info["signal"], signal, buys, reserve)
    return info, [*sells, *orders], {}, reserve


def preview(book, end, pending):
    """One hypothetical end-of-sample review. No additional session, fill or P&L."""
    if book.spec.frequency == "once":
        return None
    tape = book.tape

    def ticket(t):
        return dict(
            symbol=tape.code(t.col, end),
            quantity=t.shares,
            side="sell" if t.sell else "buy",
            reference=t.reference,
            volume_cap=t.volume_cap,
            limit=t.limit,
            reserved=t.reserved,
            reason=t.reason,
        )

    if pending:
        return dict(day=tape.dates[end], pending=[ticket(t) for t in pending])
    info, orders, _, _ = prepare(book, end)
    return dict(day=tape.dates[end], review=info, tickets=[ticket(t) for t in orders])


def contributions(book, end):
    tape = book.tape
    final = book.nav(end)
    data = []
    for j, flow in book.flow.items():
        value = book.value(j, end)
        data.append(
            dict(
                symbol=tape.code(j, end),
                key=tape.assets[j]["symbol"],
                shares=book.shares(j),
                frozen=j in book.frozen,
                kind=tape.assets[j]["kind"],
                value=value,
                pnl=value + flow,
                weight=percentage(value / final) if final else 0,
                contribution=percentage((value + flow) / book.spec.capital),
            )
        )
    if sum((r["pnl"] for r in data), ZERO) != final - book.spec.capital:
        raise Problem("逐笔现金与持仓贡献无法对账，结果未发布")
    return sorted(data, key=lambda r: (-r["value"], -r["pnl"], r["symbol"]))


def simulate(
    study: Mandate,
    tape: Market,
    *,
    yearly: dict[int, list[Factor]] | None = None,
    observe_close=None,
):
    """One funded book. Optional dated refits change scoring only, never cash or held lots."""
    if yearly is not None and (study.selector is None or study.frequency != "monthly"):
        raise Problem("年度重估只适用于月度因子策略")
    if study.not_before and study.start < study.not_before:
        raise Problem(f"本方案样本隔离至 {study.not_before} 才能开始")
    applied = {}
    start, end = tape.interval(study)
    for anchor in study.fixed:
        j = tape.lookup(anchor.symbol)
        if not tape.flags[start - 1, j] & LISTED:
            raise Problem(f"{anchor.symbol} 在首个信号日未上市或已退市，请调整固定持仓或区间")
    if study.benchmark:
        reference, line = benchmark_path(tape, study.benchmark, start, end, study.capital)
    else:
        reference = None
    book = Book(study, tape)
    days = tape.dates[start : end + 1]
    cycles = []
    pending = []
    values = []
    balances = []
    for i in range(start, end + 1):
        day = tape.dates[i]
        new = i == start or boundary(day, study.frequency) != boundary(
            tape.dates[i - 1], study.frequency
        )
        if new:
            if pending:
                cycles[-1]["superseded"] = len(pending)
                pending = []
            signal = i - 1
            if yearly is not None and day.year not in applied:
                if not yearly.get(day.year):
                    raise Problem("缺少本年训练权重，不能连接跨年持仓")
                rules = study.selector.model_dump()
                rules["factors"] = [v.model_dump() for v in yearly[day.year]]
                book.spec = Mandate(**{**study.model_dump(), "selector": rules})
                applied[day.year] = rules["factors"]
            info, orders, buys, reserve = prepare(book, signal)
            info["first"] = day
            cycles.append(info)
            if any(not item.sell for item in orders):
                info["buy_day"] = day
            pending = []
        else:
            orders = pending
            if orders:
                cycles[-1]["buy_day"] = day
            pending = []
        book.begin(i)
        for item in orders:
            book.execute(item, i)
        previous_stale = book.stale_days
        book.finish(i)
        if new and buys:
            pending = book.purchases(info["signal"], i, buys, reserve)
        nav = book.nav(i)
        if new or orders:
            cycles[-1]["closing"] = close_of_execution(book, signal, i, nav)
        equity = sum(
            (
                book.value(j, i)
                for j in book.lots.keys() | book.frozen.keys()
                if j < tape.stock_count
            ),
            ZERO,
        )
        balances.append(
            dict(
                cash=book.cash,
                receivable=book.pending(),
                stock=equity,
                stale=book.stale_days != previous_stale,
                frozen=book.locked_value(),
                etf=nav - book.cash - book.pending() - equity,
            )
        )
        if observe_close:
            observe_close(book, i, nav)
        values.append(nav)
    if pending:
        cycles[-1]["pending"] = len(pending)
    stats, curve = performance(days, values, study.capital)
    for k, point in enumerate(curve):
        point.update(balances[k])
        if reference:
            point.update(benchmark=line[k]["return_pct"], benchmark_drawdown=line[k]["drawdown"])
    stats.update(
        cash=book.cash,
        peak_participation=audit_fills(tape, book.orders),
        pending=book.pending(),
        trade_count=len(book.orders) - book.blocked,
        blocked=book.blocked,
        turnover=book.turnover,
        costs=dict(book.cost),
        trade_cost=sum(book.cost.values(), ZERO),
        stale_days=book.stale_days,
        reviews=len(cycles),
        delistings=sum(e["kind"].startswith("终止上市") for e in book.events),
        exchanges=sum("successor" in e for e in book.events),
        liquidations=sum("installment" in e for e in book.events),
        frozen=book.locked_value(),
        distributions=sum((e["value"] for e in book.events if e["kind"] == "除息 · 应收"), ZERO),
    )
    by_cycle = {c["signal"]: c for c in cycles}
    for c in cycles:
        c.update(filled=0, skipped=0, cost=ZERO)
    for order in book.orders:
        c = by_cycle[order["cycle"]]
        c["skipped" if order["reason"] else "filled"] += 1
        c["cost"] += order.get("cost", ZERO)
    digest = hashlib.sha256(
        dump(
            [ENGINE, tape.fingerprint, study.model_dump(), research_source(study)]
            + ([applied] if applied else [])
        ).encode()
    ).hexdigest()
    return dict(
        engine=ENGINE,
        run_id=digest,
        fingerprint=tape.fingerprint,
        start=days[0],
        end=days[-1],
        sessions=len(days),
        stats=stats,
        benchmark=reference,
        curve=curve,
        months=month_table(days, values, study.capital),
        preview=preview(book, end, pending),
        cycles=cycles,
        positions=contributions(book, end),
        orders=book.orders,
        events=book.events,
    )
