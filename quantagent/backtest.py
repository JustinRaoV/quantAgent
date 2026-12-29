"""Daily long-only simulations, isolated from journal, quotes, scheduler and trading clients."""

from __future__ import annotations

import math
from bisect import bisect_left
from collections import defaultdict
from datetime import date
from decimal import ROUND_CEILING, ROUND_DOWN
from decimal import Decimal as D
from statistics import correlation, fmean, stdev

from .db import Problem
from .history import Series
from .ledger import ZERO, money
from .rebalance import fee, split
from .strategy import within_asset_band
from .studies import Allocation, Part, Study

LOT = 100


def period(day, frequency):
    if frequency == "weekly":
        return day.isocalendar()[:2]
    if frequency == "quarterly":
        return day.year, (day.month - 1) // 3
    return day.year, day.month


class Tape:
    """Forward-only total return for signals. Execution and valuation use actual traded prices."""

    def __init__(self, series: Series):
        self.days = [b.day for b in series.bars]
        self.bars = {b.day: b for b in series.bars}
        self.dividends, self.splits = series.events()
        self.index = {}
        self.returns = []
        value = D(1)
        for i, bar in enumerate(series.bars):
            self.index[bar.day] = i
            if i:
                div = self.dividends.get(bar.day)
                value *= (
                    self.splits.get(bar.day, 1)
                    * (bar.close + (div.cash if div else 0))
                    / series.bars[i - 1].close
                )
            self.returns.append(value)


class Coverage(Problem):
    """Offer a valid alternative only after a failed interval. Never silently shorten a study."""

    def __init__(self, reason, config, tapes):
        super().__init__(reason)
        offsets = dict.fromkeys(tapes, 1)
        for p in config.parts:
            for t in p.targets:
                offsets[t.symbol] = max(offsets[t.symbol], p.warmup)
        common = set.intersection(*(set(t.days[offsets[k] :]) for k, t in tapes.items()))
        self.dates = None
        if len(common) >= 2:
            # Preserve the requested span as far as possible. If entirely outside, offer all.
            start, end = min(common), max(common)
            overlap = sorted(d for d in common if config.start <= d <= config.end)
            if len(overlap) >= 2:
                start, end = overlap[0], overlap[-1]
            self.dates = {"start": start, "end": end}


def calendar(config: Study, tapes: dict[str, Tape]):
    # Require a common entry session. Keep later suspensions in the daily risk series.
    first = max(t.days[0] for t in tapes.values())
    last = min(t.days[-1] for t in tapes.values())
    if (first - config.start).days > 12 or (config.end - last).days > 12:
        raise Problem(f"共同历史行情为 {first} 至 {last}，请调整日期或更新行情")
    days = sorted(
        {d for t in tapes.values() for d in t.days if config.start <= d <= min(last, config.end)}
    )
    start = next((i for i, d in enumerate(days) if all(d in t.index for t in tapes.values())), None)
    if start is None or len(days) - start < 2:
        raise Problem(f"至少需要两个交易日，共同行情为 {first} 至 {last}")
    days = days[start:]
    if config.benchmark and not tapes[config.benchmark].index[days[0]]:
        raise Problem("基准缺少建仓前一个交易日的收盘价，请推迟开始日")
    for p in config.parts:
        for target in p.targets:
            tape = tapes[target.symbol]
            if tape.index[days[0]] < p.warmup:
                earliest = str(tape.days[p.warmup]) if len(tape.days) > p.warmup else "暂无足够历史"
                raise Problem(
                    f"{p.name} 的 {target.symbol} 需要 {p.warmup} 个历史收盘价，最早可用日期为 {earliest}。请推迟开始日或缩短观察期"
                )
    return days


def signal(part: Part, tapes, day):
    """Only closes strictly before the execution session can affect the signal."""
    scores = {}
    if part.mode == "momentum":
        ranks = []
        for target in part.targets:
            t = tapes[target.symbol]
            i = bisect_left(t.days, day) - 1
            score = t.returns[i] / t.returns[i - part.lookback] - 1
            scores[target.symbol] = percentage(score)
            if score > 0:
                ranks.append((-score, target.symbol))
        return {s: D(100) / part.top for _, s in sorted(ranks)[: part.top]}, scores
    weights = {}
    for a in part.targets:
        if part.mode == "ma":
            t = tapes[a.symbol]
            end = bisect_left(t.days, day)
            mean = sum(t.returns[end - part.lookback : end]) / part.lookback
            scores[a.symbol] = percentage(t.returns[end - 1] / mean - 1)
            if t.returns[end - 1] <= mean:
                continue
        weights[a.symbol] = a.weight
    return weights, scores


def costs(config, price, quantity):
    gross = money(price * quantity)
    commission = fee(config, gross, "CNY")
    slippage = money(gross * config.slippage_bps / 10000)
    return gross, commission, slippage


def affordable(config, price, lots, cash):
    # Minimum commission and separately rounded costs can make the last lot unaffordable.
    low, high = 0, lots
    while low < high:
        mid = (low + high + 1) // 2
        if sum(costs(config, price, mid * LOT)) <= cash:
            low = mid
        else:
            high = mid - 1
    return low * LOT


class Account:
    """An independent simulated cash account. Trades in different components never net."""

    def __init__(self, config, part, initial, tapes):
        self.config, self.part = config, part
        self.tapes = {a.symbol: tapes[a.symbol] for a in part.targets}
        self.initial = self.cash = initial
        self.shares = dict.fromkeys(self.tapes, 0)
        self.closes = dict.fromkeys(self.tapes, ZERO)
        self.unpaid = defaultdict(lambda: ZERO)
        self.trades = []
        self.events = []
        self.pending = []
        self.unfilled = []
        self.values = []
        self.period = None
        self.decisions = []
        self.initial_targets = {}
        self.small = set()

    def nav(self, prices):
        return (
            self.cash
            + sum(self.unpaid.values())
            + sum(money(q * prices[s]) for s, q in self.shares.items())
        )

    def rights(self, day):
        for symbol, tape in self.tapes.items():
            qty = self.shares[symbol]
            if not qty:
                continue
            div = tape.dividends.get(day)
            if day in tape.splits:
                ratio = tape.splits[day]
                converted = qty * ratio
                # Series.events only admits a joint event after verifying its post-split
                # distribution and rounding convention against the manager's notice.
                self.shares[symbol] = int(
                    converted.to_integral_value(rounding=ROUND_CEILING) if div else converted
                )
                self.events.append(
                    {
                        "part": self.part.name,
                        "symbol": symbol,
                        "day": day,
                        "kind": "split",
                        "ratio": ratio,
                        "qty": qty,
                        "after": self.shares[symbol],
                    }
                )
            if div:
                qty = self.shares[symbol]
                amount = money(div.cash * qty)
                self.unpaid[div.pay] += amount
                self.events.append(
                    {
                        "part": self.part.name,
                        "symbol": symbol,
                        "day": day,
                        "kind": "dividend",
                        "pay": div.pay,
                        "qty": qty,
                        "unit": div.cash,
                        "amount": amount,
                    }
                )
        for pay in list(self.unpaid):
            if pay <= day:
                self.cash += self.unpaid.pop(pay)

    def order(self, day, signal_day, symbol, side, qty, price, placed, reference, limit):
        if not signal_day <= placed < day:
            raise Problem("委托依据必须早于成交日")
        gross, commission, slippage = costs(self.config, price, qty)
        direction = 1 if side == "buy" else -1
        change = -direction * gross - commission - slippage
        if self.cash + change < 0 or self.shares[symbol] + direction * qty < 0:
            raise Problem("交易成本超过可用资金，请调整费用或资金设置")
        self.cash += change
        self.shares[symbol] += direction * qty
        self.trades.append(
            {
                "part": self.part.name,
                "day": day,
                "signal_day": signal_day,
                "placed": placed,
                "reference": reference,
                "limit": limit,
                "symbol": symbol,
                "side": side,
                "quantity": qty,
                "price": price,
                "gross": gross,
                "fee": commission,
                "slippage": slippage,
                "cash": self.cash,
            }
        )

    def buy_tickets(self, signal_day, placed, desired, refs):
        # Freeze every quantity at the decision close. The unused portion of one
        # ticket's reservation cannot finance another ticket at the same auction.
        budget = self.cash
        pending = []
        for symbol, target in sorted(
            desired.items(), key=lambda t: (self.shares[t[0]] * refs[t[0]] - t[1], t[0])
        ):
            ref = refs[symbol]
            delta = target - money(ref * self.shares[symbol])
            if delta <= 0:
                continue
            limit = (ref * (1 + self.config.buy_gap_pct / 100)).quantize(
                D("0.001"), rounding=ROUND_DOWN
            )
            lots = int(delta // (ref * LOT))
            qty = affordable(self.config, limit, lots, budget)
            ticket = dict(
                signal_day=signal_day,
                placed=placed,
                symbol=symbol,
                side="buy",
                qty=qty,
                reference=ref,
                limit=limit,
            )
            if qty:
                budget -= sum(costs(self.config, limit, qty))
            else:
                # Freeze the reason at sizing time. Later fills and opening prices
                # cannot change this budget or make a zero-quantity order real.
                ticket["sizing"] = dict(
                    constraint="gap" if not lots else "budget",
                    gap=delta,
                    lot_value=money(ref * LOT),
                    budget=budget,
                    reserve=sum(costs(self.config, limit, LOT)),
                )
                if not self.shares[symbol]:
                    self.small.add(symbol)
            pending.append(ticket)
        return pending

    def skipped(self, ticket, day, reason=None, *, opening=None):
        if sizing := ticket.get("sizing"):
            reason = "目标差额不足一手" if sizing["constraint"] == "gap" else "预留资金不足"
        return dict(day=day, part=self.part.name, reason=reason, opening=opening, **ticket)

    def fill(self, day, tickets):
        for t in tickets:
            s = t["symbol"]
            if not t["qty"]:
                self.unfilled.append(self.skipped(t, day))
                continue
            tape = self.tapes[s]
            bar = tape.bars.get(day)
            if not bar:
                reason = "停牌或无开盘报价"
            elif day in tape.splits:
                reason = "份额折算日撤单"
            elif t["limit"] is not None and bar.open > t["limit"]:
                self.unfilled.append(self.skipped(t, day, "超过买入限价", opening=bar.open))
                continue
            else:
                self.order(day, price=bar.open, **t)
                continue
            self.unfilled.append(self.skipped(t, day, reason))

    def rebalance(self, day, previous_nav):
        part = self.part
        prior = {s: t.days[bisect_left(t.days, day) - 1] for s, t in self.tapes.items()}
        signal_day = max(prior.values())
        refs = {s: self.tapes[s].bars[d].close for s, d in prior.items()}
        decision = dict(
            part=part.name,
            day=day,
            signal_day=signal_day,
            trigger="scheduled" if self.values else "initial",
            gap=None,
            scores={},
            targets={},
        )
        self.decisions.append(decision)
        if part.mode == "band" and self.values:
            gap = max(
                abs(self.prev_holdings[t.symbol] * 100 - previous_nav * t.weight)
                for t in part.targets
            )
            decision["gap"] = round(float(gap / previous_nav), 6)
            if part.band_scope == "all" and gap < previous_nav * part.band_pct:
                decision["trigger"] = "inside_band"
                return [], {}
        weights, decision["scores"] = signal(part, self.tapes, day)
        decision["targets"] = {s: round(float(v), 6) for s, v in weights.items()}
        if not self.values:
            self.initial_targets = {s: previous_nav * w / 100 for s, w in weights.items()}
        sells = []
        desired = {}
        for s, ref in refs.items():
            target = money(previous_nav * weights.get(s, 0) / 100)
            owned = self.shares[s]
            delta = target - money(ref * owned)
            if part.band_scope == "asset" and within_asset_band(
                money(ref * owned), target, previous_nav, part.band_pct
            ):
                decision.setdefault("retained", []).append(s)
                continue
            if delta < 0 and part.mode != "buy_only":
                qty = owned if not target else int(-delta // (ref * LOT)) * LOT
                if qty:
                    sells.append(
                        dict(
                            signal_day=signal_day,
                            placed=signal_day,
                            symbol=s,
                            side="sell",
                            qty=min(qty, owned),
                            reference=ref,
                            limit=None,
                        )
                    )
            elif delta > 0:
                desired[s] = target
        if len(decision.get("retained", [])) == len(refs):
            decision["trigger"] = "inside_band"
        if sells:
            return sells, desired
        return self.buy_tickets(signal_day, signal_day, desired, refs), {}

    def step(self, day: date):
        previous_nav = self.values[-1] if self.values else self.initial
        current = period(day, self.part.frequency)
        tickets, self.pending = self.pending, []
        later = {}
        if not self.values or (self.part.mode != "hold" and current != self.period):
            for t in tickets:
                self.unfilled.append(self.skipped(t, day, "新信号替换"))
            tickets, later = self.rebalance(day, previous_nav)
            self.period = current
        # This is the first point at which the new session and its prints are read.
        self.rights(day)
        self.fill(day, tickets)
        for s, t in self.tapes.items():
            if day in t.index:
                self.closes[s] = t.bars[day].close
        if later:
            last = self.decisions[-1]
            self.pending = self.buy_tickets(last["signal_day"], day, later, self.closes)
            last["deferred"] = len(self.pending)
        ending = self.nav(self.closes)
        if ending <= 0:
            raise Problem(f"{self.part.name} 于 {day} 已无剩余资产，请核对费用、权益或资金设置")
        self.values.append(ending)
        self.prev_holdings = {s: money(q * self.closes[s]) for s, q in self.shares.items()}


def percentage(value):
    return round(float(value) * 100, 6)


def performance(days, values, initial):
    peak = prev = initial
    peak_day = days[0]
    trough = top = None
    worst = ZERO
    rets, series = [], []
    for day, nav in zip(days, values, strict=True):
        if nav > peak:
            peak, peak_day = nav, day
        dd = nav / peak - 1
        if dd < worst:
            worst, top, trough = dd, peak_day, day
        # A written-off portfolio can remain at zero for the rest of the sample.
        rets.append(float(nav / prev - 1) if prev else 0.0)
        series.append(
            {
                "day": day,
                "value": nav,
                "return_pct": percentage(nav / initial - 1),
                "drawdown": percentage(dd),
            }
        )
        prev = nav
    elapsed = (days[-1] - days[0]).days + 1
    factor = float(values[-1] / initial)
    deviation = stdev(rets) if len(rets) > 1 else 0
    stats = {
        "initial": initial,
        "ending": values[-1],
        "pnl": values[-1] - initial,
        "return_pct": percentage(values[-1] / initial - 1),
        "cagr": percentage(factor ** (365 / elapsed) - 1) if elapsed >= 30 else None,
        "max_drawdown": percentage(worst),
        "peak_day": top,
        "trough_day": trough,
        "volatility": percentage(deviation * math.sqrt(250)) if len(rets) > 1 else None,
        "sharpe": round(fmean(rets) / deviation * math.sqrt(250), 4)
        if deviation > 1e-12 and len(rets) >= 20
        else None,
    }
    return stats, series


def month_table(days, values, initial):
    ends = {}
    for d, v in zip(days, values, strict=True):
        ends[d.year, d.month] = v
    years = {}
    prev = year_start = initial
    for (year, month), v in ends.items():
        if year not in years:
            year_start = prev
            years[year] = {"year": year, "months": [None] * 12}
        years[year]["months"][month - 1] = percentage(v / prev - 1) if prev else None
        years[year]["total"] = percentage(v / year_start - 1) if year_start else None
        prev = v
    return list(reversed(years.values()))


def opening(accounts, day, initial):
    """First opening print, before price movements. Cash includes intentional uninvested seats."""
    items = {}
    for account in accounts:
        for symbol, target in account.initial_targets.items():
            row = items.setdefault(
                symbol,
                {
                    "symbol": symbol,
                    "price": account.tapes[symbol].bars[day].open,
                    "target": ZERO,
                    "quantity": 0,
                    "gross": ZERO,
                    "cost": ZERO,
                },
            )
            row["target"] += target
        for t in account.trades:
            if t["day"] != day:
                break
            row = items[t["symbol"]]
            row["quantity"] += t["quantity"]
            row["gross"] += t["gross"]
            row["cost"] += t["fee"] + t["slippage"]
    cash = planned = initial
    for row in items.values():
        planned -= row["target"]
        cash -= row["gross"] + row["cost"]
        row["target_pct"] = percentage(row["target"] / initial)
        row["filled_pct"] = percentage(row["gross"] / initial)
        row["gap"] = percentage((row["gross"] - row["target"]) / initial)
        row["target"] = money(row["target"])
    return {
        "cash": cash,
        "planned_cash": money(planned),
        "positions": sorted(items.values(), key=lambda row: -abs(row["gap"])),
    }


def correlations(accounts):
    """Pearson correlations of simultaneous post-cost close-to-close returns."""
    return daily_correlations([a.values for a in accounts])


def daily_correlations(paths):
    if len(paths) < 2:
        return []
    columns = []
    for path in paths:
        if any(v <= 0 for v in path[:-1]):
            columns.append(None)
            continue
        returns = [float(v / u - 1) for u, v in zip(path, path[1:], strict=False)]
        columns.append(returns if len(returns) >= 20 and stdev(returns) > 1e-12 else None)
    return [[round(correlation(x, y), 6) if x and y else None for y in columns] for x in columns]


def trading_cost(trades):
    return sum((t["fee"] + t["slippage"] for t in trades), ZERO)


def aggregate(config, days, accounts, benchmark):
    values = [sum(a.values[i] for a in accounts) for i in range(len(days))]
    stats, curve = performance(days, values, config.capital)
    reference = None
    benchmark_issue = None
    if benchmark and not benchmark.trades:
        why = benchmark.unfilled[0]["reason"] if benchmark.unfilled else "整手或预留资金不足"
        benchmark_issue = f"{config.benchmark} 基准未建仓（{why}），本次不计算基准及相对收益。"
    elif benchmark:
        reference, line = performance(days, benchmark.values, config.capital)
        reference.update(
            trade_count=len(benchmark.trades), trade_cost=trading_cost(benchmark.trades)
        )
        for row, b in zip(curve, line, strict=True):
            row.update(benchmark=b["return_pct"], benchmark_drawdown=b["drawdown"])
    trades = sorted((t for a in accounts for t in a.trades), key=lambda t: t["day"])
    unfilled = sorted((t for a in accounts for t in a.unfilled), key=lambda t: t["day"])
    for a in accounts:
        unfilled.extend(a.skipped(t, None, "期末待执行") for t in a.pending)
    events = sorted((e for a in accounts for e in a.events), key=lambda e: e["day"])
    stats.update(
        cash=sum(a.cash for a in accounts),
        pending=sum((sum(a.unpaid.values(), ZERO) for a in accounts), ZERO),
        distributions=sum((e["amount"] for e in events if e["kind"] == "dividend"), ZERO),
        fees=sum((t["fee"] for t in trades), ZERO),
        slippage=sum((t["slippage"] for t in trades), ZERO),
        turnover=sum((t["gross"] for t in trades), ZERO),
        trade_count=len(trades),
        trade_cost=trading_cost(trades),
    )
    parts = []
    holdings = {}
    for a in accounts:
        metrics, _ = performance(days, a.values, a.initial)
        parts.append(
            {
                **metrics,
                "name": a.part.name,
                "cash": a.cash,
                "reviews": len(a.decisions),
                "trade_count": len(a.trades),
                "trade_cost": trading_cost(a.trades),
                "small": sorted(a.small),
                "ending_pct": percentage(a.values[-1] / stats["ending"]),
                "contribution": percentage(metrics["pnl"] / config.capital),
            }
        )
        for s, quantity in a.shares.items():
            if not quantity:
                continue
            item = holdings.setdefault(
                s, {"symbol": s, "quantity": 0, "value": ZERO, "close": a.closes[s], "parts": []}
            )
            item["quantity"] += quantity
            item["value"] += a.prev_holdings[s]
            item["parts"].append(
                {"name": a.part.name, "quantity": quantity, "value": a.prev_holdings[s]}
            )
            item["weight"] = percentage(item["value"] / stats["ending"])
    return {
        "start": days[0],
        "end": days[-1],
        "sessions": len(days),
        "stats": stats,
        "benchmark": reference,
        "benchmark_issue": benchmark_issue,
        "curve": curve,
        "months": month_table(days, values, config.capital),
        "parts": parts,
        "opening": opening(accounts, days[0], config.capital),
        "correlations": correlations(accounts),
        "decisions": sorted((d for a in accounts for d in a.decisions), key=lambda d: d["day"]),
        "trades": trades,
        "unfilled": unfilled,
        "events": events,
        "holdings": sorted(holdings.values(), key=lambda h: -h["value"]),
    }


def simulate(config: Study, history):
    tapes = {}
    meta = []
    for s in config.symbols:
        series, info = history.get(s)
        tapes[s] = Tape(series)
        meta.append(dict(info))
    try:
        days = calendar(config, tapes)
    except Problem as exc:
        raise Coverage(str(exc), config, tapes) from exc
    for info in meta:
        t = tapes[info["symbol"]]
        info["missing"] = sum(d not in t.index for d in days)
    funds = split(config.capital, config.parts)
    accounts = [Account(config, p, funds[p.key], tapes) for p in config.parts]
    benchmark = None
    if config.benchmark:
        ref = Part(
            name="基准",
            weight=100,
            mode="hold",
            targets=[Allocation(symbol=config.benchmark, weight=100)],
        )
        benchmark = Account(config, ref, config.capital, tapes)
    for day in days:
        for account in accounts:
            account.step(day)
        if benchmark:
            benchmark.step(day)
    return {**aggregate(config, days, accounts, benchmark), "sources": meta}
