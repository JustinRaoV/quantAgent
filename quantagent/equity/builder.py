"""Reconcile every mainland stock lifetime against an independent calendar and raw RQ bars."""

from __future__ import annotations

import json
from collections import Counter, defaultdict
from contextlib import ExitStack
from datetime import date
from decimal import Decimal as D
from pathlib import Path

import h5py
import numpy as np

from ..db import Problem, today
from ..history import POST_SPLIT
from .archive import (
    DATA,
    FIRST,
    LISTED,
    NO_PRINT,
    PRICE_SCALE,
    ST,
    TRADED,
    UNCERTAIN,
    matrices,
    seal,
)
from .etf_notices import DISTRIBUTIONS, HALTS, MONEY_MARKET, TERMINATED
from .notices import EXCHANGES, PUBLISHED, notice_url
from .placements import PLACEMENTS
from .sources import LINKS, SZ_CLOSE_DATES, directory, key_of, symbol_of

FIELDS = (
    "datetime",
    "open",
    "close",
    "high",
    "low",
    "prev_close",
    "limit_up",
    "limit_down",
    "volume",
    "total_turnover",
)
FILES = ("stocks", "funds", "dividends", "split_factor", "suspended_days", "st_stock_days")
SPECIAL_CODES = {code for code, _ in PLACEMENTS}


def day_number(iso):
    return int(iso.replace("-", ""))


def iso(n):
    return date.fromisoformat(str(int(n))).isoformat()


def vector(file, code, *, required=False):
    link = file.get(code, getlink=True)
    if not link and not required:
        return ()
    if not isinstance(link, h5py.HardLink):
        raise Problem(f"{code[:6]} 缺少必要数据或包含外部链接")
    v = file[code]
    if (
        not isinstance(v, h5py.Dataset)
        or v.ndim != 1
        or v.size > 25000
        or v.is_virtual
        or v.external
        or v.dtype.hasobject
        or v.dtype.itemsize > 256
    ):
        raise Problem("日线数据类型或长度异常")
    return v[:]


def timeline(folder, files):
    all_days = np.load(folder / "trading_dates.npy", allow_pickle=False)
    if all_days.ndim != 1 or all_days.dtype.kind not in "iu" or not 2000 <= len(all_days) <= 20000:
        raise Problem("交易日历格式异常")
    until = int(vector(files["funds"], "510300.XSHG", required=True)["datetime"][-1]) // 1000000
    days = all_days[(all_days >= 20150101) & (all_days <= until)]
    if (
        len(days) < 2000
        or days[-1] != until
        or days[0] != 20150105
        or (np.diff(days) <= 0).any()
        or until > day_number(today().isoformat())
    ):
        raise Problem("交易日历缺失或存在未来行情")
    return days


def rights(files, code, at, stock):
    dividends = np.zeros(len(at))
    splits = np.ones(len(at))
    detail = {}
    for d in vector(files["dividends"], code):
        ex = int(d["ex_dividend_date"])
        if not at[0] <= ex <= at[-1]:
            continue
        i = int(np.searchsorted(at, ex))
        pay = int(d["payable_date"])
        cash = d["dividend_cash_before_tax"]
        lot = d["round_lot"]
        if (
            at[i] != ex
            or not 0 < lot <= 1000000
            or not 0 <= cash <= 100000
            or not 0 < d["announcement_date"] <= ex <= pay
            or d["book_closure_date"] > ex
            or stock
            and d["book_closure_date"] == ex
        ):
            raise Problem(f"{code[:6]} {ex} 分红日期、单位或次数异常")
        record = detail.setdefault(i, {})
        amount = D(str(float(cash))) / D(str(float(lot)))
        if (code, ex, amount) == ("159922.XSHE", 20180907, D("0.066")):
            # The 0.066 payment belongs to the OTC feeder 000008, not its ETF.
            # https://pdf.dfcfw.com/pdf/H2_AN201809051188403450_1.pdf
            if not record:
                del detail[i]
            continue
        notice = PUBLISHED.get((code[:6], ex))
        if notice and stock:
            amount = D(notice[0])
            record["source"] = notice_url(notice[1])
        if "cash" in record and (not notice or record["pay"] != iso(pay)):
            record["unresolved"] = True
        record.update(
            cash=str(amount),
            pay=iso(pay),
            announcement=max(record.get("announcement", ""), iso(d["announcement_date"])),
        )
        dividends[i] = float(amount)
    for v in vector(files["split_factor"], code):
        ex = int(v["ex_date"]) // 1000000
        if not at[0] <= ex <= at[-1]:
            continue
        i = int(np.searchsorted(at, ex))
        factor = float(v["split_factor"])
        if at[i] != ex or not 0 < factor <= 100 or "split" in detail.get(i, {}):
            raise Problem(f"{code[:6]} {ex} 送转或份额变化数据异常")
        if factor != 1:
            record = detail.setdefault(i, {})
            record["split"] = str(round(factor, 10))
            splits[i] = factor
            if not stock and "cash" in record:
                # Fund distributions can be denominated in NEW units. Require a notice
                # specifying the order and the registrar's fractional-share rule.
                if not i:
                    raise Problem("基金同日拆分和派息缺少前一交易日")
                source = POST_SPLIT.get(
                    (
                        symbol_of(code),
                        date.fromisoformat(iso(at[i - 1])),
                        D(record["split"]),
                        date.fromisoformat(iso(ex)),
                        D(record["cash"]),
                        date.fromisoformat(record["pay"]),
                    )
                )
                if not source:
                    raise Problem(f"{code[:6]} 同日折算与分红需要核对实施公告")
                record.update(cash_after_split=True, source=source)
                dividends[i] *= factor
    if stock and code[:6] in SPECIAL_CODES:
        retail_shares(code[:6], at, splits, detail)
    return dividends, splits, detail


def retail_shares(code, at, splits, detail):
    """Changes in issued capital need not accrue to existing retail holders."""
    for (symbol, day), (reported, multiple, published, notice) in PLACEMENTS.items():
        if code != symbol or not at[0] <= day <= at[-1]:
            continue
        i = int(at.searchsorted(day))
        event = detail.setdefault(i, {})
        observed = D(event.get("split", "1"))
        if (
            at[i] != day
            or published > iso(day)
            or int(notice[2:10]) > day_number(published)
            or "cash" in event
            or observed != D(reported)
            and (not multiple or observed != D(multiple))
        ):
            raise Problem(f"{symbol} {iso(day)} 送转口径与实施公告不符")
        event.update(placement=True, source=notice_url(notice), notice=published)
        # Even an unverified entitlement must not turn into the gross issue ratio.
        event.pop("split", None)
        splits[i] = 1
        if multiple is None:
            event["unresolved"] = True
        elif D(multiple) != 1:
            event["split"] = multiple
            splits[i] = float(multiple)


def total_returns(raw, dividends, splits):
    """Forward arithmetic. No adjusted price, future dividend or terminal factor enters a signal."""
    change = np.zeros(len(raw))
    change[1:] = (raw["close"][1:] * splits[1:] + dividends[1:]) / raw["close"][:-1] - 1
    return change


def distributions(dates, div, splits, close):
    # Express previous gross cash distributions per currently held share, including intervening splits.
    older = np.searchsorted(dates, dates - 365, side="right")
    shares = np.cumprod(splits)
    paid = np.cumsum(div * np.r_[1.0, shares[:-1]])
    window = paid - np.r_[0.0, paid][older]
    return window / shares / close * 100


def cross_check(records, at, extra, splits, raw, unresolved, checks):
    seen = set()
    for v in extra:
        ex = day_number(v["EX_DIVIDEND_DATE"][:10])
        if not at[0] <= ex <= at[-1]:
            continue
        i = int(np.searchsorted(at, ex))
        if at[i] != ex or i < 1:
            continue
        if "PLACING_RATIO" in v:
            available = v["FIRST_NOTICE_DATE"][:10]
            ratio = float(v["PLACING_RATIO"]) / 10
            paid = float(v["ISSUE_PRICE"])
            if (
                available > iso(ex)
                or not 0 < ratio <= 1
                or not 0 < paid < 100000
                or splits[i] != 1
                or "cash" in records.get(i, {})
            ):
                raise Problem("配股价格或权益区间无法核对")
            ref = raw["prev_close"][i]
            expected = (raw["close"][i - 1] + ratio * paid) / (1 + ratio)
            if abs(expected - ref) <= max(0.02, 0.01 * ref):
                unresolved.discard(i)
                records.setdefault(i, {}).update(
                    subscription=ratio, subscription_price=paid, notice=available
                )
                checks["rights_offerings"] += 1
            continue
        if v["NOTICE_DATE"][:10] > iso(ex):
            continue
        item = records.get(i, {})
        amount = D(str(v.get("PRETAX_BONUS_RMB") or 0)) / 10
        if amount > 0 and not item.get("source"):
            if i in seen or abs(amount - D(item.get("cash", "0"))) > D("0.000001"):
                unresolved.add(i)
                if i in records:
                    item["unresolved"] = True
                checks["cash_mismatches"] += 1
            else:
                checks["checked_dividends"] += 1
            seen.add(i)
        if v.get("BONUS_IT_RATIO") and abs(splits[i] - 1 - v["BONUS_IT_RATIO"] / 10) < 0.00001:
            # Cancellation of repurchased shares can change the theoretical reference while
            # every retail holder still receives the full per-share entitlement.
            bonus = D(str(v.get("BONUS_RATIO") or 0)) / 10
            if not 0 <= bonus <= D(str(v["BONUS_IT_RATIO"])) / 10:
                raise Problem("红股比例异常")
            if i in records:
                records[i].update(bonus=str(bonus), notice=v["NOTICE_DATE"][:10])
                checks["checked_splits"] += 1
                if (
                    abs((raw["close"][i - 1] / splits[i]) - raw["prev_close"][i])
                    <= 0.10 * raw["close"][i - 1]
                ):
                    unresolved.discard(i)


def historical_etfs(entries, end):
    """Supplement today's directory with verified previous fund lifetimes."""
    rows = list(entries)
    current = {item["symbol"]: item for item in rows}
    for code, (name, listed, exit_day, _notice) in TERMINATED.items():
        if listed > end:
            continue
        market = "SZ" if code.startswith("1") else "SH"
        symbol = code + "." + market
        if symbol in current:
            if current[symbol]["listed"] != listed or exit_day <= end:
                raise Problem(f"{symbol} 上市与终止记录不符，请核对代码复用")
            continue
        rows.append(
            dict(
                symbol=symbol,
                board="深市 ETF" if market == "SZ" else "沪市 ETF",
                kind="etf",
                name=name,
                listed=listed,
                exit=exit_day,
            )
        )
    return rows


def uncovered_funds(file, entries, end):
    """Report future releases with candidate ETF tapes outside the verified registry.

    The fund file also contains REITs, LOFs and other instruments. A code prefix
    alone is insufficient evidence of type or liquidation: never auto-enrol it.
    """
    known = {a["symbol"] for a in entries if a["kind"] == "etf"} | set(MONEY_MARKET)
    gaps = []
    for key in file:
        if not key.startswith(("158", "159", "51", "52", "53", "55", "56", "58")):
            continue
        symbol = symbol_of(key)
        if symbol in known:
            continue
        data = vector(file, key, required=True)
        if (
            len(data)
            and data[0]["datetime"] // 1000000 <= end
            and data[-1]["datetime"] >= 20150101000000
        ):
            gaps.append(symbol)
    return sorted(gaps)


def close_fund(raw, timeline, left, right, asset, j, panel, actions, checks):
    """After the last trade there is no valid tradable price. Keep the prior mark
    until a dated distribution, conversion or exit. Never turn a payout into a dividend.
    """
    symbol = asset["symbol"]
    code = symbol[:6]
    trades = np.flatnonzero(raw["volume"] > 0)
    if not len(trades):
        raise Problem(f"{symbol} 终止上市前缺少成交记录")
    size = int(trades[-1]) + 1
    last = raw[size - 1]
    if (
        size + left > right
        or not np.allclose(raw["close"][size:], last["close"], atol=1e-7, rtol=0)
        or np.any(raw["total_turnover"][size:])
        or np.any(raw["volume"][size:])
    ):
        raise Problem(f"{symbol} 终止上市前停牌价格或交易量异常")
    asset["exit_source"] = notice_url(TERMINATED[code][3])
    asset["last_trade"] = iso(last["datetime"] // 1000000)
    tail = np.s_[left + size : right, j]
    panel["flags"][tail] = LISTED | NO_PRINT
    panel["close"][tail] = int(round(last["close"] * PRICE_SCALE))
    checks["fund_halt_days"] += int(right - left - size)
    checks["fund_halt_gaps"] += int(right - left - len(raw))
    if right - left != len(raw):
        missing = np.setdiff1d(timeline[left:right], raw["datetime"] // 1000000)
        halt = HALTS.get(code)
        if not len(missing) or not halt or not (asset["last_trade"] < halt[0] <= iso(missing[0])):
            raise Problem(f"{symbol} 缺少终止上市前的停牌依据")
        asset["halt_source"] = notice_url(halt[1])
    payouts = [row for row in DISTRIBUTIONS if row[0] == code]
    for n, (_, notice, pay, amount, source) in enumerate(payouts):
        i = int(timeline.searchsorted(day_number(pay)))
        if not (
            asset["last_trade"] < notice <= pay < asset["exit"]
            and left + size <= i < right
            and timeline[i] == day_number(pay)
            and D(amount) > 0
            and (n == 0 or payouts[n - 1][2] < pay)
        ):
            raise Problem(f"{symbol} 清算分配日期、次数或金额异常")
        actions.append(
            dict(
                i=i,
                col=j,
                liquidation=amount,
                installment=n + 1,
                announcement=notice,
                pay=pay,
                source=notice_url(source),
            )
        )
        checks["fund_payments"] += 1
    if payouts:
        asset["payments"] = len(payouts)
        checks["fund_settlements"] += 1
    return raw[:size]


def fund_marks(code, at, raw, div, records, tradable, checks):
    # This no-print ex-day carried the cum-dividend close. Use the published
    # ex-reference to avoid double counting; never modify a traded price.
    if code == "511230.XSHG":
        for i in np.flatnonzero(at == 20170728):
            if (
                i
                and not tradable[i]
                and div[i] == 1.3
                and raw["close"][i] == 101.33
                and raw["close"][i - 1] == 101.33
                and raw["prev_close"][i] == 100.03
            ):
                raw["close"][i] = raw["prev_close"][i]
                records[i]["source"] = notice_url("AN201707240741136085")
                checks["ex_marks"] += 1
    # On the halted day the old units still carry their old price. Adjust
    # shares once when trading resumes using the verified conversion factor.
    elif code == "159932.XSHE":
        for i in np.flatnonzero(at == 20150629):
            if (
                i
                and not tradable[i]
                and raw["close"][i] == raw["close"][i - 1] == 2.405
                and raw["prev_close"][i] == round(2.405 / 0.96223618, 3)
                and i not in records
            ):
                records[i] = dict(
                    source=notice_url("AN201506290010037733"), suspended_reference=True
                )
    # On resumption after the merger, the reference was Aug 27 NAV (0.9411)
    # rounded to the ETF tick. The surviving fund's existing units did not change.
    elif code == "510810.XSHG":
        for i in np.flatnonzero(at == 20190828):
            if (
                i
                and not tradable[i - 1]
                and tradable[i]
                and raw["close"][i - 1] == 0.927
                and raw["prev_close"][i] == 0.941
                and i not in records
            ):
                records[i] = dict(source=notice_url("AN201908221344913847"), reset_nav="0.9411")


def reconcile_closes(asset, at, raw, closes, checks):
    # Two sessions have inconsistent vendor closing data. Keep the bundle's
    # volume definition rather than mix in blocks or rounded volumes.
    for day, tape in closes.items():
        if not at[0] <= day <= at[-1]:
            continue
        previous = asset.get("previous")
        symbol = (
            previous["symbol"] if previous and iso(day) < previous["until"] else asset["symbol"]
        )
        i = at.searchsorted(day)
        if at[i] != day:
            raise Problem(f"{symbol} 缺少深市收盘日")
        record = tape.get(symbol)
        if raw["volume"][i] == 0 and record is None:
            continue
        if (
            not record
            or not raw["volume"][i]
            or record[:3] != tuple(raw[f][i] for f in ("open", "high", "low"))
        ):
            raise Problem(f"{symbol} {iso(day)} 的交易所开高低价或成交状态不符")
        checks["sz_price_checks"] += 1
        if raw["close"][i] != record[3]:
            raw["close"][i] = record[3]
            checks["sz_price_fixes"] += 1


def write_column(files, timeline, ordinals, asset, j, panel, actions, checks, extra, closes=None):
    code = key_of(asset["symbol"])
    stock = asset["kind"] == "stock"
    start = day_number(asset["listed"])
    stop = day_number(asset.get("exit", "9999-12-31"))
    left, right = np.searchsorted(timeline, [start, stop])
    origin = files["stocks" if stock else "funds"]
    bars = vector(origin, code, required=True)
    if not len(bars) or (bars.dtype.names or ()) != FIELDS:
        raise Problem(f"{code[:6]} 缺少有效的开高低收数据")
    dates = bars["datetime"] // 1000000
    raw = bars[(dates >= 20150101) & (dates < stop)]
    if not stock and "exit" in asset:
        raw = close_fund(raw, timeline, left, right, asset, j, panel, actions, checks)
        right = left + len(raw)
    at = raw["datetime"] // 1000000
    last = left + len(raw)
    if not len(at) or not np.array_equal(at, timeline[left:last]) or last != right:
        # A few terminated shares have one final nontrading session with no vendor bar.
        if (
            not stock
            or "exit" not in asset
            or not len(at)
            or last + 1 != right
            or not np.array_equal(at, timeline[left:last])
            or raw["volume"][-1] != 0
        ):
            raise Problem(f"{code[:6]} 上市至终止日期之间存在未解释的缺口")
        panel["flags"][last, j] = LISTED | NO_PRINT
        panel["close"][last, j] = int(round(raw["close"][-1] * PRICE_SCALE))
        checks["terminal_gaps"] += 1
    for field in FIELDS[1:]:
        if not np.isfinite(raw[field]).all() or np.any(raw[field] < 0):
            raise Problem(f"{code[:6]} 的日线包含非法数值")
    if (
        np.any(raw["close"] <= 0)
        or np.any(raw["volume"] > 1e14)
        or np.any(raw["total_turnover"] > 1e18)
    ):
        raise Problem(f"{code[:6]} 收盘价或成交量异常")
    if stock and closes and code.endswith(".XSHE"):
        reconcile_closes(asset, at, raw, closes, checks)
    halted = np.isin(at, vector(files["suspended_days"], code))
    tradable = (raw["volume"] > 0) & (raw["open"] > 0) & (~halted)
    flags = np.full(len(at), LISTED, dtype=np.uint8)
    if stock:
        marked = np.isin(at, vector(files["st_stock_days"], code, required=True))
        flags[marked] |= ST
        checks["st_days"] += int(marked.sum())
    flags[tradable] |= TRADED
    flags[~tradable] |= NO_PRINT
    checks["suspended"] += int(halted.sum())
    checks["no_print"] += int((~tradable).sum())
    div, splits, records = rights(files, code, at, stock)
    if not stock:
        fund_marks(code, at, raw, div, records, tradable, checks)
    prior = raw["close"][:-1]
    estimate = (prior - div[1:]) / splits[1:]
    # Reject material unexplained reference changes, e.g. cash rights issues or reorganizations.
    # A discrepancy is learned on its effective session only, never as a universe-wide blacklist.
    tolerance = np.maximum(0.0101 if stock else 0.0011, 0.005 * raw["prev_close"][1:])
    unresolved = set(np.flatnonzero(np.abs(estimate - raw["prev_close"][1:]) > tolerance) + 1)
    if stock:
        cross_check(records, at, extra, splits, raw, unresolved, checks)
    for i, r in records.items():
        if r.get("source"):
            checks["notices"] += 1
            if r.get("placement") and not r.get("unresolved"):
                checks["placement_allocated" if r.get("split") else "placement_unchanged"] += 1
                unresolved.discard(i)
            elif not r.get("split"):
                unresolved.discard(i)
                # 600710's suspended bars carry the pre-distribution exchange reference
                # while the settlement mark already reflects the verified cash dividend.
                if code == "600710.XSHG" and at[i] == 20170609:
                    for k in range(i + 1, len(at)):
                        if (
                            tradable[k]
                            or raw["close"][k] != raw["close"][i]
                            or raw["prev_close"][k] != raw["close"][i - 1]
                        ):
                            break
                        unresolved.discard(k)
        # ETFs can rebase the exchange reference to unit NAV at a split. Share accounting
        # uses the effective ratio, not that reference. A large jump still needs review.
        if (
            not stock
            and i > 0
            and r.get("split")
            and abs(estimate[i - 1] - raw["prev_close"][i]) <= 0.05 * raw["prev_close"][i]
        ):
            unresolved.discard(i)
        if r.get("unresolved"):
            unresolved.add(i)
    if unresolved:
        flags[list(unresolved)] |= UNCERTAIN
    checks["uncertain"] += len(unresolved)
    checks["dividends"] += int((div > 0).sum())
    checks["splits"] += int((splits != 1).sum())
    checks["sessions"] += len(at)
    for i, record in records.items():
        actions.append(dict(i=int(left + i), col=j, **record))
    where = np.s_[left:last, j]
    panel["flags"][where] = flags
    panel["volume"][where] = raw["volume"].astype(np.int64)
    panel["amount"][where] = raw["total_turnover"] / 10000
    for key, src in [
        ("opening", "open"),
        ("close", "close"),
        ("upper", "limit_up"),
        ("lower", "limit_down"),
    ]:
        ticks = raw[src] * PRICE_SCALE
        rounded = np.rint(ticks)
        if np.max(rounded) > np.iinfo(np.int32).max:
            raise Problem(f"{code[:6]} 价格范围异常")
        if np.max(np.abs(rounded - ticks)) > 1e-5:
            raise Problem(f"{code[:6]} {src} 价格精度超过历史库支持范围")
        tick = PRICE_SCALE // (100 if stock else 1000)
        on_grid = np.rint(rounded / tick) * tick
        if key in ("upper", "lower"):
            # Some old bounds arrive as e.g. 46.4799. Only tolerate one unit of
            # source noise. An opening at 46.48 is still exactly limit-up.
            if np.any(np.abs(on_grid - rounded) > 1):
                raise Problem(f"{code[:6]} 价格边界与交易单位不一致")
            checks["rounded_limits"] += int(np.count_nonzero(on_grid != rounded))
            rounded = on_grid
        elif np.any(tradable & (rounded != on_grid)):
            raise Problem(f"{code[:6]} 成交价格与交易单位不一致")
        panel[key][where] = rounded.astype(np.int32)
    opening = panel["opening"][where]
    top, bottom = panel["upper"][where], panel["lower"][where]
    checks["outside_limits"] += int(
        np.count_nonzero(
            tradable & (top > 0) & (bottom > 0) & ((opening < bottom) | (opening > top))
        )
    )
    panel["change"][where] = total_returns(raw, div, splits)
    if stock:
        panel["trailing"][where] = distributions(ordinals[left:last], div, splits, raw["close"])


def attach_exchanges(assets, dates, panel, checks):
    lookup = {a["symbol"]: j for j, a in enumerate(assets)}
    for old, new, exit_day, source_units, new_units, delivered, before, after in EXCHANGES:
        if exit_day > dates[-1]:
            continue
        if (
            old not in lookup
            or assets[lookup[old]].get("exit") != exit_day
            or exit_day not in dates
        ):
            raise Problem(f"{old} 换股日期与交易所终止上市名单不一致")
        if delivered <= dates[-1]:
            if new not in lookup or delivered not in dates:
                raise Problem(f"{new} 换股上市日缺少行情")
            j = lookup[new]
            i = dates.index(delivered)
            if (
                not panel["flags"][i, j] & LISTED
                or panel["flags"][i, j] & UNCERTAIN
                or not panel["close"][i, j]
            ):
                raise Problem(f"{new} 换股上市日行情异常")
        assets[lookup[old]]["conversion"] = dict(
            successor=new,
            units=source_units,
            received=new_units,
            available=delivered,
            source=notice_url(before),
            listing=notice_url(after),
        )
        checks["conversions"] += 1


def build(source: Path, output: Path, entries, release, progress, supplements, closes):
    extra = defaultdict(list)
    for item in supplements:
        extra[item["SECUCODE"]].append(item)
    transfers = json.loads((source / "share_transformation.json").read_text(encoding="utf-8"))
    with ExitStack() as stack:
        files = {
            name: stack.enter_context(h5py.File(source / (name + ".h5"), "r")) for name in FILES
        }
        dates = timeline(source, files)
        iso_dates = [iso(n) for n in dates]
        days = np.array([date.fromisoformat(s).toordinal() for s in iso_dates])
        entries = historical_etfs(entries, iso_dates[-1])
        uncovered = uncovered_funds(files["funds"], entries, dates[-1])
        assets = directory(entries, iso_dates[-1], transfers)
        calendar = np.load(source / "trading_dates.npy", allow_pickle=False)
        earlier = calendar[calendar < dates[0]]
        for asset in assets:
            if asset["listed"] < iso_dates[0]:
                asset["before"] = int(
                    len(earlier) - np.searchsorted(earlier, day_number(asset["listed"]))
                )
        stock_codes = {item["symbol"] for item in assets if item["kind"] == "stock"}
        if len(stock_codes) < 5000:
            raise Problem("沪深股票池不足，请检查资料完整性")
        aliases = {a["previous"]["symbol"] for a in assets if a.get("previous")}
        known = stock_codes | aliases
        for key in files["stocks"]:
            symbol = symbol_of(key)
            if symbol in known:
                continue
            unmatched = vector(files["stocks"], key, required=True)
            if len(unmatched) and unmatched[-1]["datetime"] >= 20150101000000:
                raise Problem(f"发现目录之外的历史股票 {symbol}，请核对退市记录")
        panel = matrices(output / DATA, (len(dates), len(assets)), create=True)
        actions = []
        checks = Counter()
        for j, asset in enumerate(assets):
            if j % 50 == 0:
                progress(
                    f"逐只核对行情与上市区间 · {j:,} / {len(assets):,}",
                    69 + int(26 * j / len(assets)),
                )
            write_column(
                files, dates, days, asset, j, panel, actions, checks, extra[asset["symbol"]], closes
            )
        if set(closes) != {day_number(day) for day in SZ_CLOSE_DATES} or checks[
            "sz_price_checks"
        ] != sum(map(len, closes.values())):
            raise Problem("深市收盘价核对范围不完整")
        progress("校验交易日与数据指纹", 96)
        attach_exchanges(assets, iso_dates, panel, checks)
        if (np.count_nonzero(panel["flags"][:, : len(stock_codes)] & LISTED, axis=1) < 2000).any():
            raise Problem("部分日期的市场覆盖异常")
        for x in panel.values():
            x.flush()
        del panel
    summary = dict(
        **release,
        first=FIRST,
        start=iso_dates[0],
        last=iso_dates[-1],
        days=len(dates),
        stocks=len(stock_codes),
        etfs=len(assets) - len(stock_codes),
        delisted=sum("exit" in a and a["kind"] == "stock" for a in assets),
        retired_etfs=sum("exit" in a and a["kind"] == "etf" for a in assets),
        uncovered_funds=uncovered,
        renamed=len(aliases),
        checks=dict(checks),
        links=LINKS,
    )
    return seal(output, dict(summary=summary, dates=iso_dates, assets=assets, actions=actions))
