"""Independent offline check of a published research panel, without opening the ledger."""

from __future__ import annotations

from bisect import bisect_left
from collections import Counter, defaultdict

import numpy as np

from ..db import Problem
from .archive import LISTED, NO_PRINT, PRICE_SCALE, ST, TRADED, UNCERTAIN, Market
from .notices import notice_url
from .placements import PLACEMENTS


def inspect_panel(tape: Market, step=lambda: None):
    """Recompute entitlement windows by individual payments, independent of the importer's prefix sums."""
    if len(tape.actions) and sum(map(len, tape.actions.values())) != len(tape.meta["actions"]):
        raise Problem("权益记录存在重复")
    records = defaultdict(list)
    for row in tape.meta["actions"]:
        if not (0 <= row["i"] < len(tape.dates) and 0 <= row["col"] < len(tape.assets)):
            raise Problem("权益记录与日线范围不匹配")
        records[row["col"]].append(row)
    days = tape.meta["dates"]
    ordinals = np.array([d.toordinal() for d in tape.dates])
    counts = Counter()
    for j, item in enumerate(tape.assets):
        if j % 100 == 0:
            step()
        code = item["symbol"]
        first = bisect_left(days, item["listed"])
        stop = bisect_left(days, item.get("exit", "9999"))
        col = tape.flags[:, j]
        flag = col[first:stop]
        if (
            len(flag) == 0
            or np.any(col[:first])
            or np.any(col[stop:])
            or np.any((flag & LISTED) == 0)
            or np.any(((flag & TRADED) > 0) == ((flag & NO_PRINT) > 0))
        ):
            raise Problem(f"{code} 在市范围或成交标志异常")
        where = np.s_[first:stop, j]
        close = tape.close[where].astype(float) / PRICE_SCALE
        traded = (flag & TRADED) != 0
        if (
            np.any(close <= 0)
            or np.any(traded & ((tape.opening[where] <= 0) | (tape.volume[where] <= 0)))
            or not np.isfinite(tape.amount[where]).all()
            or np.any(tape.amount[where] < 0)
        ):
            raise Problem(f"{code} 持仓估价或成交资料异常")
        cash = np.zeros(len(flag))
        split = np.ones(len(flag))
        trailing = np.zeros(len(flag))
        installment = 0
        if item.get("last_trade"):
            active = np.flatnonzero(traded)
            if (
                item["kind"] != "etf"
                or not len(active)
                or days[first + active[-1]] != item["last_trade"]
            ):
                raise Problem(f"{code} 最后交易日与成交记录不符")
            counts["fund_halt_days"] += len(flag) - int(active[-1]) - 1
        for event in sorted(records[j], key=lambda x: x["i"]):
            day = event["i"]
            i = day - first
            if (
                day < first
                or day >= stop
                or event.get("announcement", "") > days[day]
                or event.get("notice", "") > days[day]
                or event.get("pay", "9999") < days[day]
            ):
                raise Problem(f"{code} 权益事件日期超出允许范围")
            if "cash" in event:
                cash[i] = float(event["cash"])
                # A payment contributes from its ex-date until, but not including, day + 365.
                ends = ordinals.searchsorted(ordinals[day] + 365) - first
                trailing[i:ends] += cash[i]
            if event.get("placement"):
                term = PLACEMENTS.get((code[:6], int(days[day].replace("-", ""))))
                if (
                    not term
                    or (term[1] or "1") != event.get("split", "1")
                    or term[2] != event.get("notice")
                    or notice_url(term[3]) != event["source"]
                    or (term[1] is None) != bool(flag[i] & UNCERTAIN)
                ):
                    raise Problem(f"{code} 普通股东重整权益与公告不符")
                if term[1] is not None:
                    counts[
                        "placement_allocated" if "split" in event else "placement_unchanged"
                    ] += 1
            if "liquidation" in event:
                installment += 1
                if (
                    item["kind"] != "etf"
                    or event["pay"] != days[day]
                    or traded[i]
                    or "cash" in event
                    or "split" in event
                    or event["installment"] != installment
                    or not item.get("last_trade", "9999") < event["announcement"] <= days[day]
                    or not 0 < float(event["liquidation"]) < 100000
                ):
                    raise Problem(f"{code} 清算分配与交易日或权益记录冲突")
                counts["fund_payments"] += 1
            if "split" in event:
                split[i] = float(event["split"])
                trailing[i:] /= split[i]
                if event.get("cash_after_split"):
                    cash[i] *= split[i]
        if item.get("payments", 0) != installment:
            raise Problem(f"{code} 清算分配笔数不一致")
        if installment:
            counts["fund_settlements"] += 1
        reconstructed = (close[1:] * split[1:] + cash[1:]) / close[:-1] - 1
        if not np.allclose(reconstructed, tape.change[where][1:], rtol=0, atol=1e-10):
            raise Problem(f"{code} 日收益与价格、分红、送转无法对账")
        if item["kind"] == "stock" and not np.allclose(
            trailing / close * 100, tape.trailing[where], rtol=1e-7, atol=1e-7
        ):
            raise Problem(f"{code} 滚动股息率无法独立复算")
        counts["sessions"] += len(flag)
        counts["dividends"] += int(np.count_nonzero(cash))
        counts["splits"] += int(np.count_nonzero(split != 1))
        counts["st_days"] += int(np.count_nonzero(flag & ST))
        counts["uncertain"] += int(np.count_nonzero(flag & UNCERTAIN))
    expected = tape.summary["checks"]
    for key, actual in counts.items():
        reported = expected.get(key, 0)
        if key == "sessions":
            reported += expected.get("terminal_gaps", 0) + expected.get("fund_halt_days", 0)
        if reported != actual:
            raise Problem(f"历史库汇总 {key} 与实际条数不符")
    return dict(
        fingerprint=tape.fingerprint,
        last=days[-1],
        days=len(days),
        stocks=tape.stock_count,
        etfs=len(tape.assets) - tape.stock_count,
        delisted=sum("exit" in a for a in tape.assets[: tape.stock_count]),
        retired_etfs=sum("exit" in a for a in tape.assets[tape.stock_count :]),
        verified=dict(counts),
    )
