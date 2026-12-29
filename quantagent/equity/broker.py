"""A cash-only daily broker. Size and reserve each ticket before the execution session."""

from __future__ import annotations

from calendar import monthrange
from collections import defaultdict
from dataclasses import dataclass
from datetime import date
from decimal import ROUND_DOWN
from decimal import Decimal as D

from ..db import Problem
from ..ledger import ZERO, money
from .archive import LISTED, PRICE_SCALE, TRADED, UNCERTAIN, Market
from .spec import Mandate

BPS = D(10000)


def price(ticks):
    return D(int(ticks)) / PRICE_SCALE


def buy_limit(reference, study, stock):
    return (reference * (1 + study.buy_gap_pct / 100)).quantize(
        D("0.01" if stock else "0.001"), rounding=ROUND_DOWN
    )


def largest_reference(study, day, budget, units):
    """Largest prior close in stored units that fits a minimum ticket including fees."""
    low, high = 0, int(budget * PRICE_SCALE / units)
    while low < high:
        mid = (low + high + 1) // 2
        value = money(buy_limit(price(mid), study, True) * units)
        if value + sum(fees(study, day, True, False, value).values()) <= budget:
            low = mid
        else:
            high = mid - 1
    return low


def fees(study, day, equity, sell, notional):
    rate = study.fee_bps if equity or study.etf_fee_bps is None else study.etf_fee_bps
    minimum = study.min_fee if equity or study.etf_min_fee is None else study.etf_min_fee
    commission = max(minimum, money(notional * rate / BPS))
    transfer = (
        money(notional * (D("0.1") if day >= date(2022, 4, 29) else D("0.2")) / BPS)
        if equity
        else ZERO
    )
    stamp = (
        money(notional * (5 if day >= date(2023, 8, 28) else 10) / BPS) if equity and sell else ZERO
    )
    slippage = money(notional * study.slippage_bps / BPS)
    return dict(commission=commission, transfer=transfer, stamp=stamp, slippage=slippage)


def anniversary(when, months):
    year, month = divmod(when.year * 12 + when.month - 1 + months, 12)
    return date(year, month + 1, min(when.day, monthrange(year, month + 1)[1]))


def dividend_rate(bought, sold):
    if sold <= anniversary(bought, 1):
        return D("0.20")
    if sold <= anniversary(bought, 12):
        return D("0.10")
    return ZERO


@dataclass
class Lot:
    day: date
    shares: int
    taxable: D = ZERO


def sell_fifo(lots, count, day):
    due = ZERO
    while count > 0:
        lot = lots[0]
        if lot.day >= day:
            raise Problem("股票或 ETF 不允许回测当日回转")
        qty = min(count, lot.shares)
        base = lot.taxable * qty / lot.shares
        due += base * dividend_rate(lot.day, day)
        lot.taxable -= base
        count -= qty
        lot.shares -= qty
        if not lot.shares:
            lots.pop(0)
    return money(due)


def split_shares(lots, ratio, units=D(1)):
    """No invented proceeds on fractional pieces. Apportion whole shares by cumulative floor."""
    total = assigned = 0
    for lot in lots:
        total += lot.shares
        updated = int(total * ratio / units)
        lot.shares = updated - assigned
        assigned = updated
    lots[:] = [lot for lot in lots if lot.shares]
    return total * ratio / units - assigned


def round_order(board, desired, *, held=None):
    """Single auction ticket. Odd-lot sales are allowed only on full liquidation."""
    cap = {"科创板": 100000, "创业板": 300000}.get(board, 1000000)
    qty = min(int(desired), cap)
    if held is not None and qty >= held:
        return held
    if board == "科创板":
        return qty if qty >= 200 else 0
    return qty // 100 * 100


@dataclass(frozen=True)
class Order:
    cycle: str
    placed: int
    col: int
    sell: bool
    shares: int
    reference: D
    limit: D | None
    reserved: D
    volume_cap: int
    reason: str = ""


class Book:
    def __init__(self, study: Mandate, market: Market):
        self.spec = study
        self.tape = market
        self.cash = study.capital
        self.lots = {}
        self.frozen = {}
        self.claims = {}
        self.receivables = []
        self.events = []
        self.orders = []
        self.flow = defaultdict(lambda: ZERO)
        self.cost = defaultdict(lambda: ZERO)
        self.turnover = ZERO
        self.blocked = 0
        self.stale_days = 0

    def shares(self, j):
        lots = self.frozen[j][0] if j in self.frozen else self.lots.get(j, ())
        return sum(lot.shares for lot in lots)

    def value(self, j, i):
        if j in self.frozen:
            return self.frozen[j][1]
        return money(price(self.tape.close[i, j]) * self.shares(j))

    def locked_value(self):
        return sum((mark for _, mark in self.frozen.values()), ZERO)

    def pending(self):
        return sum((amount for _, _, amount in self.receivables), ZERO)

    def nav(self, i):
        return (
            self.cash
            + self.pending()
            + self.locked_value()
            + sum(self.value(j, i) for j in self.lots)
        )

    def event(self, kind, i, j, **detail):
        self.events.append(
            dict(day=self.tape.dates[i], symbol=self.tape.code(j, i), kind=kind, **detail)
        )

    def begin(self, i):
        # Only beneficial owners at the previous close participate in this session's events.
        tape = self.tape
        for j in tape.exits.get(i, ()):
            if j in self.lots:
                if swap := tape.assets[j].get("conversion"):
                    mark = self.value(j, i - 1)
                    self.frozen[j] = (self.lots.pop(j), mark)
                    self.event(
                        "换股 · 原股注销" if j < tape.stock_count else "份额转换 · 冻结",
                        i,
                        j,
                        shares=self.shares(j),
                        value=mark,
                        successor=swap["successor"],
                        source=swap["source"],
                    )
                    continue
                if j >= tape.stock_count:
                    raise Problem(
                        f"{tape.code(j, i)} 于 {tape.dates[i]} 终止上市，未核清份额转换或单位清算款。请缩短区间，不假设按零回收或末价卖出。"
                    )
                self.event(
                    "终止上市 · 按零回收", i, j, shares=self.shares(j), value=-self.value(j, i - 1)
                )
                del self.lots[j]
        for j in list(self.lots):
            flag = tape.flags[i, j]
            if not flag & LISTED or not tape.close[i, j] or flag & UNCERTAIN:
                if tape.actions.get(i, {}).get(j, {}).get("placement"):
                    raise Problem(
                        f"{tape.dates[i]} {tape.code(j, i)} 重整后普通股东可得股份或到账日期未核清，已停止回测。详见「回测数据与假设」。"
                    )
                if j >= tape.stock_count and tape.assets[j].get("last_trade"):
                    raise Problem(
                        f"{tape.code(j, i)} 自 {tape.dates[i]} 缺少可靠的停牌估值或清算依据，请缩短区间"
                    )
                raise Problem(
                    f"{tape.dates[i]} {tape.code(j, i)} 持仓行情或除权依据不足，已停止回测，未删除该持仓"
                )
            if j in tape.aliases and i == tape.aliases[j][0]:
                self.event("证券换码", i, j, previous=tape.aliases[j][1], shares=self.shares(j))
            action = tape.actions.get(i, {}).get(j)
            if not action:
                continue
            qty = self.shares(j)
            if action.get("placement") and not action.get("split"):
                self.event(
                    "重整 · 持股不变",
                    i,
                    j,
                    shares=qty,
                    after=qty,
                    announcement=action["notice"],
                    source=action["source"],
                )
            if "reset_nav" in action:
                self.event(
                    "复牌 · 参考价重设",
                    i,
                    j,
                    shares=qty,
                    source=action["source"],
                    reset_nav=action["reset_nav"],
                )
            if action.get("cash_after_split"):
                ratio = D(action["split"])
                remainder = split_shares(self.lots[j], ratio)
                if remainder:
                    self.lots[j][-1].shares += 1
                self.event(
                    "拆分 · 先于分红",
                    i,
                    j,
                    shares=qty,
                    ratio=ratio,
                    after=self.shares(j),
                    source=action["source"],
                )
                qty = self.shares(j)
            if "subscription" in action:
                self.event(
                    "配股 · 不参与认购",
                    i,
                    j,
                    shares=qty,
                    ratio=action["subscription"],
                    offer=action["subscription_price"],
                    announcement=action["notice"],
                )
            if "cash" in action:
                gross = D(action["cash"])
                due = money(gross * qty)
                if j < tape.stock_count:
                    for lot in self.lots[j]:
                        lot.taxable += lot.shares * gross
                pay = date.fromisoformat(action["pay"])
                self.receivables.append((pay, j, due))
                self.flow[j] += due
                self.event(
                    "除息 · 应收",
                    i,
                    j,
                    shares=qty,
                    per_share=gross,
                    value=due,
                    pay=pay,
                    announcement=action.get("announcement"),
                    source=action.get("source"),
                )
            if "split" in action and not action.get("cash_after_split"):
                ratio = D(action["split"])
                if "bonus" in action:
                    for lot in self.lots[j]:
                        lot.taxable += lot.shares * D(action["bonus"])
                remainder = split_shares(self.lots[j], ratio)
                self.event(
                    "特殊分配 · 普通股东" if action.get("placement") else "送转或折算",
                    i,
                    j,
                    shares=qty,
                    ratio=ratio,
                    after=self.shares(j),
                    fraction=remainder,
                    bonus=action.get("bonus"),
                    announcement=action.get("notice"),
                    source=action.get("source"),
                )
                if not self.lots[j]:
                    del self.lots[j]

    def deliver(self, i):
        """A frozen entitlement cannot fund orders. Credit the successor only after its first session."""
        tape = self.tape
        for j, (lots, mark) in list(self.frozen.items()):
            swap = tape.assets[j]["conversion"]
            if tape.meta["dates"][i] < swap["available"]:
                continue
            new = tape.lookup(swap["successor"])
            if (
                not tape.flags[i, new] & LISTED
                or tape.flags[i, new] & UNCERTAIN
                or not tape.close[i, new]
            ):
                raise Problem(f"{swap['successor']} 换股日价格或权益未核清")
            prior = self.shares(j)
            remainder = split_shares(lots, D(swap["received"]), D(swap["units"]))
            size = sum(lot.shares for lot in lots)
            if size:
                existing = self.lots.setdefault(new, [])
                existing.extend(lots)
                existing.sort(key=lambda lot: lot.day)
            # Transfer contribution at the frozen mark, without generating cash or turnover.
            self.flow[j] += mark
            self.flow[new] -= mark
            del self.frozen[j]
            self.event(
                "换股 · 新股上市" if j < tape.stock_count else "份额转换 · 到账",
                i,
                new,
                shares=prior,
                after=size,
                fraction=remainder,
                previous=tape.code(j, i),
                units=swap["units"],
                received=swap["received"],
                source=swap["listing"],
                value=money(price(tape.close[i, new]) * size),
            )

    def liquidate_funds(self, i):
        """Cancel the units on the first payment. Keep the original count for later installments."""
        for j, item in self.tape.actions.get(i, {}).items():
            if "liquidation" not in item:
                continue
            first = item["installment"] == 1
            if first and j in self.lots:
                self.claims[j] = self.shares(j)
                del self.lots[j]
            qty = self.claims.get(j)
            if not qty:
                continue
            per_unit = D(item["liquidation"])
            value = money(qty * per_unit)
            self.cash += value
            self.flow[j] += value
            self.event(
                "ETF 清算款" if first else "ETF 后续分配",
                i,
                j,
                shares=qty,
                after=0,
                value=value,
                per_share=per_unit,
                installment=item["installment"],
                announcement=item["announcement"],
                source=item["source"],
            )

    def finish(self, i):
        self.liquidate_funds(i)
        self.deliver(i)
        pending = []
        for pay, j, due in self.receivables:
            if pay <= self.tape.dates[i]:
                self.cash += due
                self.event("分红到账", i, j, value=due, pay=pay)
            else:
                pending.append((pay, j, due))
        self.receivables = pending
        if self.frozen or any(not self.tape.flags[i, j] & TRADED for j in self.lots):
            self.stale_days += 1
        if self.cash < 0:
            raise Problem("回测出现负现金，已停止计算")

    def ticket(self, cycle, i, j, delta):
        """No forward index beyond i for price, cash, lot count or ADV."""
        study, tape = self.spec, self.tape
        sell = delta < 0
        ref = price(tape.close[i, j])
        flag = tape.flags[i, j]
        stock = j < tape.stock_count
        board = tape.assets[j]["board"]
        cap = int(
            D(int(tape.volume[max(0, i - 19) : i + 1, j].sum())) * study.participation_pct / 2000
        )
        qty = 0
        limit = None if sell else buy_limit(ref, study, stock)
        reason = ""
        if not flag & LISTED or not ref:
            reason = "尚未上市或已终止上市"
        elif flag & UNCERTAIN:
            reason = "当日权益未核清"
        elif not sell and (i < 19 or not tape.flags[i - 19, j] & LISTED):
            reason = "上市不足 20 个交易日"
        elif not sell and not flag & TRADED:
            reason = "下单依据日无成交"
        else:
            held = self.shares(j) if sell else None
            units = held if sell and -delta >= self.value(j, i) else int(abs(delta) / ref)
            qty = round_order(board, min(units, cap), held=held)
            if not qty:
                reason = "流动性上限不足一笔" if cap < units else "差额不足交易单位"
        return Order(cycle, i, j, sell, qty, ref, limit, ZERO, cap, reason)

    def reserve(self, order, qty):
        if not qty:
            return ZERO
        value = money(qty * order.limit)
        # Previous day's fee schedule is known. A rate cut never frees funds before it occurs.
        costs = fees(
            self.spec,
            self.tape.dates[order.placed],
            order.col < self.tape.stock_count,
            False,
            value,
        )
        return value + sum(costs.values())

    def purchases(self, cycle, i, targets, reserve):
        """Reserve the worst case at each buy limit. Released cash never sizes another same-open order."""
        orders = []
        for j, value in targets.items():
            delta = value - self.value(j, i)
            if delta > 0:
                orders.append(self.ticket(cycle, i, j, delta))
        budget = max(ZERO, self.cash - reserve)
        needed = sum((self.reserve(t, t.shares) for t in orders), ZERO)
        scale = budget / needed if needed > budget else D(1)
        sizes = [round_order(self.tape.assets[t.col]["board"], t.shares * scale) for t in orders]
        used = [self.reserve(t, q) for t, q in zip(orders, sizes, strict=True)]
        left = budget - sum(used)
        # Rounding and commission minima can make proportional allocation slightly too large.
        for k in sorted(range(len(orders)), key=lambda x: used[x], reverse=True):
            if left >= 0:
                break
            t = orders[k]
            while sizes[k] and left < 0:
                sizes[k] = round_order(self.tape.assets[t.col]["board"], sizes[k] - 1)
                reduction = self.reserve(t, sizes[k])
                left += used[k] - reduction
                used[k] = reduction
        # Redistribute residual budget deterministically without drawing on hypothetical fills.
        for k in sorted(range(len(orders)), key=lambda x: sizes[x] / (orders[x].shares or 1)):
            t = orders[k]
            low, high = sizes[k], t.shares
            while low < high:
                mid = (low + high + 1) // 2
                if self.reserve(t, mid) <= left + used[k]:
                    low = mid
                else:
                    high = mid - 1
            sizes[k] = round_order(self.tape.assets[t.col]["board"], low)
            nxt = self.reserve(t, sizes[k])
            left += used[k] - nxt
            used[k] = nxt
        return [
            Order(
                t.cycle,
                t.placed,
                t.col,
                False,
                q,
                t.reference,
                t.limit,
                cost,
                t.volume_cap,
                t.reason or ("预留现金后不足一笔" if not q else ""),
            )
            for t, q, cost in zip(orders, sizes, used, strict=True)
        ]

    def execute(self, order: Order, i: int):
        """Check only the next opening print, published limits and stock status; never high/low/close."""
        if order.placed + 1 != i:
            raise Problem("模拟委托只能在下一交易日生效")
        j = order.col
        day = self.tape.dates[i]
        tape = self.tape
        entry = dict(
            cycle=order.cycle,
            placed=tape.dates[order.placed],
            day=day,
            symbol=tape.code(j, i),
            side="sell" if order.sell else "buy",
            quantity=order.shares,
            reference=order.reference,
            limit=order.limit,
            reserved=order.reserved,
            volume_cap=order.volume_cap,
        )
        reason = order.reason
        if not reason:
            flag = tape.flags[i, j]
            opened = price(tape.opening[i, j])
            top = price(tape.upper[i, j])
            bottom = price(tape.lower[i, j])
            entry.update(
                open=opened if flag & TRADED else None, up=top or None, down=bottom or None
            )
            if not flag & LISTED:
                reason = "已终止上市"
            elif not flag & TRADED or opened <= 0:
                reason = "停牌或无有效开盘"
            elif flag & UNCERTAIN:
                reason = "当日权益未核清"
            elif {"split", "placement"}.intersection(tape.actions.get(i, {}).get(j, {})):
                reason = "送转或折算日撤单"
            elif not bottom or not top or not bottom <= opened <= top:
                reason = "无限价或价格边界异常"
            elif order.sell and opened <= bottom:
                reason = "开盘跌停"
            elif not order.sell and opened >= top:
                reason = "开盘涨停"
            elif not order.sell and opened > order.limit:
                reason = "高开超过买入限价"
        if not reason:
            value = money(order.shares * opened)
            costs = fees(self.spec, day, j < tape.stock_count, order.sell, value)
            if order.sell:
                if order.shares > self.shares(j):
                    raise Problem("模拟卖出数量超过可用份额")
                costs["dividend_tax"] = sell_fifo(self.lots[j], order.shares, day)
                if not self.lots[j]:
                    del self.lots[j]
                net = value - sum(costs.values())
            else:
                net = -value - sum(costs.values())
                if -net > order.reserved or -net > self.cash:
                    raise Problem("成交金额超过事前预留，已停止回测")
                self.lots.setdefault(j, []).append(Lot(day, order.shares))
            self.cash += net
            self.flow[j] += net
            self.turnover += value
            for name, amt in costs.items():
                self.cost[name] += amt
            entry.update(value=value, fees=costs, cost=sum(costs.values()), cash=self.cash)
        else:
            self.blocked += 1
        self.orders.append(dict(entry, reason=reason))
