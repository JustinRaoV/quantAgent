"""Reconcile a statement version at the time its *last* input was public.

A provider's latest comparative is not its original filing. Never attach that
number to an earlier version, even if both share the same original NOTICE_DATE.
"""

from __future__ import annotations

import math
import re
from collections import defaultdict

import numpy as np

from ..db import Problem
from .filings import date_key
from .vintages import (
    CAPITAL,
    CORRECTION,
    INPUTS,
    LAST_CLOSE,
    NOTICE,
    OBSERVED,
    PROVIDER,
    empty,
)

NAN = math.nan
ART = re.compile(r"AN(\d{8})\d{6,14}")


def document(row, day):
    key = row.get("INFO_CODE") or ""
    m = ART.fullmatch(key)
    if not m or not 19900101 <= int(m[1]) <= day:
        return b""
    return key.encode()


def number(row, key):
    value = row.get(key)
    if value is None:
        return NAN
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or abs(value) > 1e20
    ):
        raise Problem(f"{key} 报表数值异常")
    return float(value)


def per(x, y, scale=100):
    return scale * x / y if y > 0 else NAN


def by_code(rows):
    out = {}
    for row in rows:
        if row["SECUCODE"] in out:
            raise Problem("同一页组出现重复的公司报告，请重新同步")
        out[row["SECUCODE"]] = row
    return out


def changes(rows, cutoff):
    data = {}
    for item in rows:
        end, notice = date_key(item["END_DATE"]), date_key(item["NOTICE_DATE"])
        value = number(item, "TOTAL_SHARES")
        if not LAST_CLOSE < end <= cutoff or not 0 < notice <= cutoff or not value > 0:
            continue
        key = item["SECUCODE"].encode(), end, notice
        if key in data and data[key][0] != value:
            raise Problem("同一时点的股本数据冲突")
        data[key] = (value, NOTICE, document(item, notice))
    return np.array([k + v for k, v in data.items()], dtype=CAPITAL)


def capital_map(caps):
    index = defaultdict(list)
    for x in caps:
        index[bytes(x["code"])].append((int(x["end"]), int(x["notice"]), float(x["shares"])))
    return {k: sorted(v, reverse=True) for k, v in index.items()}


def basis(cap, code, period, available):
    if code != b"689009.SH":  # Depositary receipts are not the issuer's ordinary shares.
        for day, notice, count in cap.get(code, ()):
            if day <= period and notice <= available:
                return day, count
    return 0, NAN


def updated_value(prior, current):
    # Only identify a different observation using actual overlapping statement
    # fields, with room for rounded amounts and different vendor precision.
    for key, tolerance in (
        ("parent", 3000),
        ("core", 3000),
        ("gross", 3000),
        ("eps", 0.011),
        ("debt", 0.02),
        ("current", 0.001),
        ("cash_margin", 0.012),
        ("gross_margin", 0.02),
        ("net_margin", 0.02),
    ):
        before, after = float(prior[key]), float(current[key])
        if (
            math.isfinite(before)
            and math.isfinite(after)
            and not math.isclose(before, after, abs_tol=tolerance, rel_tol=0.0001)
        ):
            return True
    return False


def populate(r, inc, bs, cf, summary, begin):
    """Use the same denominators as the historical snapshot, ratios in percentage points."""

    def v(k):
        return number(inc, k)

    def b(k):
        return number(bs, k)

    sales = v("OPERATE_INCOME")
    total = v("TOTAL_OPERATE_INCOME")
    assets = b("TOTAL_ASSETS")
    liabilities = b("TOTAL_LIABILITIES")
    short = b("TOTAL_CURRENT_LIAB")
    current = b("TOTAL_CURRENT_ASSETS")
    cash = number(cf, "NETCASH_OPERATE")
    shares = r["shares"]
    r["parent"] = v("PARENT_NETPROFIT")
    r["core"] = v("DEDUCT_PARENT_NETPROFIT")
    r["sales"], r["revenue"] = sales, total
    r["gross"] = sales - v("OPERATE_COST")
    r["cash"] = cash
    r["assets"] = assets
    r["net"] = v("NETPROFIT")
    if begin and begin.get("CURRENCY", "CNY") == "CNY":
        # F10 can revise last year's balance after this version. Never bring it back in time.
        dates = [date_key(begin.get("NOTICE_DATE"))]
        if "UPDATE_DATE" in begin:
            dates.append(date_key(begin["UPDATE_DATE"]))
        previous = (int(r["period"]) // 10000 - 1) * 10000 + 1231
        initial = number(begin, "TOTAL_ASSETS")
        if (
            date_key(begin.get("REPORT_DATE")) == previous
            and previous < min(dates)
            and max(dates) <= r["known"]
            and initial > 0
            and assets > 0
        ):
            r["begin_assets"] = initial
            r["begin_known"] = max(dates)
            average = (assets + initial) / 2
            r["roa_ytd"] = per(r["net"], average)
            r["asset_turn"] = per(total, average, 1)
    r["eps"] = v("BASIC_EPS")
    r["roe"] = number(summary, "WEIGHTAVG_ROE")
    r["gross_margin"] = per(r["gross"], sales)
    r["net_margin"] = per(v("NETPROFIT"), sales)
    r["op_margin"] = per(v("OPERATE_PROFIT"), total)
    r["sales_cost"] = per(v("SALE_EXPENSE"), total)
    admin, rd = v("MANAGE_EXPENSE"), v("RESEARCH_EXPENSE")
    # Before separate R&D reporting, this expense was included in management costs.
    r["admin_cost"] = per(admin + (rd if math.isfinite(rd) else 0), total)
    r["finance_cost"] = per(v("FINANCE_EXPENSE"), total)
    r["debt"] = per(liabilities, assets)
    r["current"] = per(current, short, 1)
    r["quick"] = per(current - b("INVENTORY"), short, 1)
    r["current_assets"] = per(current, assets)
    r["short_debt"] = per(short, liabilities)
    r["collection"] = per(number(cf, "SALES_SERVICES"), sales)
    r["cash_debt"] = per(cash, short)
    r["cash_margin"] = per(cash, sales)
    r["bps"] = number(summary, "BPS")
    r["equity"] = r["bps"] * shares
    r["sps"] = per(sales, shares, 1)
    r["tps"] = per(total, shares, 1)
    r["ocfps"] = per(cash, shares, 1)


def _verified_notice(r):
    # 2019-04-30 special report pp.4-5, original 2017 annual report p.7.
    # The provider reports a different ROE for this revision. Override ONLY on
    # an exact match to the issuer's revised income and EPS, never on the first filing.
    if r["code"] == b"600518.SH" and r["period"] == 20171231:
        if r["known"] == 20180426 and r["eps"] == 0.784:
            r["document"] = b"AN201804251130206318"
            r["sales"] = r["revenue"] = 26476970977.57
        if r["known"] == 20190430 and r["eps"] == 0.388 and r["sales"] == 17578618640.06:
            r["document"] = b"AN201904301324533918"
            r["roe"] = 7.68
            # Its vendor BPS is still the original figure.
            r["bps"] = r["equity"] = NAN


def quarter(period, original, tables, cap, cutoff):
    """Merge source vintages for one fiscal period; never require today's listing."""
    calendar = tables["calendar"]
    originals = original.copy()
    published = defaultdict(list)
    for r in originals:
        code = r["code"].decode()
        schedule = calendar.get(code, {})
        day = date_key(schedule.get("ACTUAL_PUBLISH_DATE"))
        if day > period:
            r["published"] = day
            r["known"] = max(r["known"], day)
            r["matched"] = 1
            if r["known"] == day:
                r["document"] = document(schedule, day)
        _verified_notice(r)
        published[code].append(r)
    provider = empty(len(tables["income"]))
    blank = empty(1)[0]
    n = 0
    for code, inc in tables["income"].items():
        schedule = calendar.get(code, {})
        actual = date_key(schedule.get("ACTUAL_PUBLISH_DATE"))
        notice = date_key(inc.get("NOTICE_DATE"))
        if notice <= period:
            continue
        bs = tables["balance"].get(code) or tables.get("financial_balance", {}).get(code, {})
        cf = tables["cash"].get(code) or tables.get("financial_cash", {}).get(code, {})
        summary = tables["summary"].get(code, {})
        parts = [row for row in [inc, bs, cf, summary] if row]
        if any(row.get("CURRENCY", "CNY") != "CNY" for row in parts):
            continue
        dates = [
            date_key(row.get(k))
            for row in parts
            for k in ("NOTICE_DATE", "UPDATE_DATE")
            if k in row
        ]
        if min(dates) <= period:
            continue
        first = actual if actual > period else notice
        when = max(first, *dates)
        # A future amendment in the immutable source must neither suppress an
        # earlier version nor influence whether we retain that earlier version.
        prior = max(
            (r for r in published[code] if r["known"] <= when),
            key=lambda r: r["known"],
            default=None,
        )
        if when > cutoff or (prior is not None and when == prior["known"]):
            continue
        provider[n] = blank
        row = provider[n]
        row["code"], row["period"], row["known"] = code, period, when
        row["published"] = prior["published"] if prior is not None else first
        row["matched"] = int(actual > period)
        row["source"] = CORRECTION if when > row["published"] else PROVIDER
        row["document"] = document(schedule, when) if when == first else b""
        row["share_day"], row["shares"] = basis(cap, code.encode(), period, when)
        populate(row, inc, bs, cf, summary, tables.get("begin", {}).get(code))
        _verified_notice(row)
        if prior is None or updated_value(prior, row):
            n += 1
    # If multiple vendor announcements map to a single confirmed disclosure day,
    # retain the last version available that day. No such value is used that day.
    if len(originals):
        originals = originals[np.argsort(originals["known"], kind="stable")]
        _, last = np.unique(originals[["code", "known"]][::-1], return_index=True)
        originals = originals[len(originals) - 1 - last]
    return np.concatenate((originals[originals["known"] <= cutoff], provider[:n]))


def append_only(old, arriving, observed, *, shares=False, sealed=0):
    """Re-importing a provider's mutable history must never change a previously known value."""
    identity = ("code", "end" if shares else "period")
    day = "notice" if shares else "known"
    values = ["shares"] if shares else list(INPUTS)

    def key(r):
        return tuple(r[k] for k in identity)

    latest = {}
    for row in old:
        if (k := key(row)) not in latest or latest[k][day] < row[day]:
            latest[k] = row
    extra = []
    # Resync feeds can repeat old changes to a single effective date. Collapse
    # the sealed portion only, while retaining every genuinely new dated change.
    if shares:
        arriving = np.sort(arriving, order=["code", "end", "notice"])
        if sealed and len(arriving) > 1:
            keep = np.ones(len(arriving), dtype=bool)
            keep[:-1] = (
                (arriving[day][1:] > sealed)
                | (arriving["code"][1:] != arriving["code"][:-1])
                | (arriving["end"][1:] != arriving["end"][:-1])
            )
            arriving = arriving[keep]
    for new in arriving:
        prior = latest.get(key(new))
        if prior is not None:
            if new[day] < prior[day] and prior["source"] != OBSERVED:
                continue
            if np.array_equal([prior[k] for k in values], [new[k] for k in values], equal_nan=True):
                continue
        if (sealed and new[day] <= sealed) or (prior is not None and new[day] <= prior[day]):
            if prior is not None and observed <= prior[day]:
                continue
            new = new.copy()
            new[day] = observed
            new["document"] = b""
            new["source"] = OBSERVED
        latest[key(new)] = new
        extra.append(new)
    return np.concatenate((old, np.array(extra, dtype=old.dtype))) if extra else old
