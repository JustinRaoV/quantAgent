"""Exploratory follow-up on the CNY 100,000 simplified all-weather portfolio. No live orders, API or strategy changes.

The reference book must replicate the frozen study at every start before exporting comparisons.
"""

from __future__ import annotations

from calendar import monthrange
from decimal import Decimal as D
from itertools import product

import numpy as np

from quantagent.allocation.cycles import CAPITAL, END, months
from quantagent.allocation.cycles.parse import require
from quantagent.allocation.design import CATALOG, SYMBOLS, mandate
from quantagent.backtest import performance
from quantagent.equity.broker import Book, price
from quantagent.equity.simulation import audit_fills, boundary, decide, prepare

BONDS = SYMBOLS["gov"], SYMBOLS["long"]
FIRST = "2019-02"
MODES = ("差额取整", "目标取整", "合并预算")


def lots(nav, unit5, unit10, *, joint):
    """Round only the two bond targets. Bound individual deviations by a lot.

    Minimize the squared CNY gaps on the two legs and leftover bond budget.
    Equal scores go to less long-duration exposure, then fewer short lots.
    """
    require(nav > 0 and min(unit5, unit10) > 0, "无效的金额或每手价格")
    a, b = D(nav) * 15 / 100, D(nav) * 40 / 100
    x, y = int(a // unit5), int(b // unit10)
    if not joint:
        return x, y
    options = []
    for i, j in product((x, x + 1), (y, y + 1)):
        u, v = a - unit5 * i, b - unit10 * j
        if u + v >= 0 and abs(u) < unit5 and abs(v) < unit10:
            options.append((u * u + v * v + (u + v) ** 2, j, i))
    _, j, i = min(options)
    return i, j


def sizes(tape, cols, i):
    return tuple(100 * price(tape.close[i, j]) for j in cols)


def at_review(book, i, cols, mode):
    """Same prior close as the study. Change only planned quantities for 511010/511260."""
    require(mode in MODES, "未知的整手处理方式")
    if mode == MODES[0]:
        return prepare(book, i)
    info, sells, buys, reserve = decide(book, i)
    unit = sizes(book.tape, cols, i)
    targets = lots(info["nav"], *unit, joint=mode == MODES[2])
    sells = [s for s in sells if s.col not in cols]
    for j, val, n in zip(cols, unit, targets, strict=True):
        buys.pop(j, None)
        diff = val * n - book.value(j, i)
        if diff < 0:
            sells.append(book.ticket(info["signal"], i, j, diff))
        elif diff > 0:
            buys[j] = val * n
    sells.sort(key=lambda x: book.tape.code(x.col, i))
    buys = dict(sorted(buys.items(), key=lambda x: book.tape.code(x[0], i)))
    if buys and any(not s.reason for s in sells):
        return info, sells, buys, reserve
    return info, [*sells, *book.purchases(info["signal"], i, buys, reserve)], {}, reserve


def hold(tape, first, last, mode, freq="monthly", double=False):
    """Narrow replay using QuantAgent's regular broker. Never use the execution day's close to fill."""
    end = monthrange(*map(int, last.split("-")))[1]
    rule = mandate(
        CATALOG["weather4." + freq], first + "-01", last + f"-{end}", capital=CAPITAL, stress=double
    )
    require(
        {x.symbol: x.weight for x in rule.fixed if x.symbol in BONDS}
        == dict(zip(BONDS, (15, 40), strict=True)),
        "简化全天候的两档国债权重已变",
    )
    a, b = tape.interval(rule)
    cols = tuple(tape.lookup(s) for s in BONDS)
    book = Book(rule, tape)
    pending, path, weights = [], [], []
    for i in range(a, b + 1):
        review = i == a or boundary(tape.dates[i], freq) != boundary(tape.dates[i - 1], freq)
        if review:
            require(not pending, "尚有未完成指令")
            info, orders, buys, reserve = at_review(book, i - 1, cols, mode)
        else:
            orders, pending = pending, []
        book.begin(i)
        for order in orders:
            book.execute(order, i)
        book.finish(i)
        if review and buys:
            # As in the reference, cash targets are retained during the sell session.
            # A move before the second auction can affect how many units are affordable.
            pending = book.purchases(info["signal"], i, buys, reserve)
        nav = book.nav(i)
        require(nav > 0 and book.cash >= 0, "账户资金异常")
        path.append(nav)
        weights.append(
            [
                float(100 * x / nav)
                for x in (
                    book.value(cols[0], i),
                    book.value(cols[1], i),
                    book.cash + book.pending(),
                )
            ]
        )
    audit_fills(tape, book.orders)
    stats, _ = performance(tape.dates[a : b + 1], path, rule.capital)
    w = np.asarray(weights)
    bonds = w[:, 0] + w[:, 1]
    count = len(months(first, last))
    return dict(
        起月=first,
        止月=last,
        周期="每月" if freq == "monthly" else "每季",
        成本倍数=1 + int(double),
        取整=mode,
        期末元=float(path[-1]),
        年化百分比=round(100 * ((float(path[-1]) / CAPITAL) ** (12 / count) - 1), 6),
        日回撤百分比=stats["max_drawdown"],
        成交笔数=len(book.orders) - book.blocked,
        成本元=float(sum(book.cost.values())),
        **{
            name: round(float(x.mean()), 6)
            for name, x in (
                ("五年均仓百分比", w[:, 0]),
                ("十年均仓百分比", w[:, 1]),
                ("国债均仓百分比", bonds),
                ("现金均仓百分比", w[:, 2]),
                ("债仓平均绝对偏离百分点", np.abs(bonds - 55)),
                ("两档绝对偏离之和均值百分点", np.abs(w[:, 0] - 15) + np.abs(w[:, 1] - 40)),
                ("高于55的交易日百分比", (bonds > 55) * 100),
            )
        },
    )


def bond_lot_tables(tape, d):
    require(tape.fingerprint == d["market"], "研究与九只基金快照不匹配")
    cols = tuple(tape.lookup(s) for s in BONDS)
    quotes, full, restarts = [], [], []
    calendar = {str(day)[:7]: i for i, day in enumerate(tape.dates)}
    for m in months(FIRST, END):
        i = calendar[m]
        unit = sizes(tape, cols, i)
        for joint in [False, True]:
            x, y = lots(D(CAPITAL), *unit, joint=joint)
            quotes.append(
                dict(
                    月末=tape.dates[i],
                    取整=MODES[1 + int(joint)],
                    五年每手元=unit[0],
                    十年每手元=unit[1],
                    五年手数=x,
                    十年手数=y,
                    合计元=x * unit[0] + y * unit[1],
                )
            )
    for freq in ("monthly", "quarterly"):
        for double in (False, True):
            runs = [hold(tape, FIRST, END, k, freq, double) for k in MODES]
            old = d["validation"]["cadence"]["weather"][freq]
            ref = old["stress"] if double else old
            require(
                abs(runs[0]["期末元"] - (ref["ending"] if double else ref["metrics"]["final"]))
                < 0.01
                and runs[0]["成本元"] == ref["trade_cost"]
                and runs[0]["日回撤百分比"] == ref["max_drawdown"],
                "全段对照复核",
            )
            full.extend(runs)
    for horizon in ("12", "36", "60"):
        for ref in d["validation"]["starts"]["weather"][horizon]:
            runs = [hold(tape, ref["first"], ref["last"], mode) for mode in MODES]
            base = runs[0]
            require(
                (
                    base["期末元"],
                    base["成本元"],
                    base["成交笔数"],
                    base["日回撤百分比"],
                    base["现金均仓百分比"],
                )
                == (ref["final"], ref["cost"], ref["count"], ref["drawdown"], ref["cash"]),
                "起点对照复核",
            )
            restarts.extend([dict(月数=horizon, **r) for r in runs])
    return {"34_国债月末取整": quotes, "35_国债预算全期模拟": full, "36_国债预算每月起投": restarts}
