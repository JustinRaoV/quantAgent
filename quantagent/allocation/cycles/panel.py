"""A return panel with independent dates, no cross-month fill and no pre-listing ETF bars."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date

import numpy as np

from ...db import Problem
from ...equity.archive import LISTED, PRICE_SCALE
from ..design import SYMBOLS
from . import END, START, add, months
from . import parse as p
from .parse import Series, require
from .premiums import verified_nav
from .sources import CSI, EARLY_FUNDS, FRED, ISSUER, Snapshot

ETF = {
    "ndx": "us",
    "gold": "gold",
    "cn5": "gov",
    "div": "div",
    "broad": "cn",
    "cn7": "long",
    "metal": "metal",
    "energy": "energy",
    "soy": "soy",
}


def returns(levels: Series) -> Series:
    return {m: v / levels[add(m, -1)] - 1 for m, v in levels.items() if add(m, -1) in levels}


def fx_adjust(asset: Series, fx: Series) -> Series:
    return {m: (1 + x) * (1 + fx[m]) - 1 for m, x in asset.items() if m in fx}


def par_model(yields: Series, tenor: int) -> Series:
    """One-month dirty value of a newly issued par bond on a flat, semiannual curve.

    The coupon uses the *preceding* month-end. This is only a price model for deep
    history, with no estimate of roll down along the true yield curve.
    """
    result = {}
    for m, r in yields.items():
        start = add(m, -1)
        if start not in yields:
            continue
        c = yields[start] / 200
        q = r / 200
        n = 2 * tenor
        present = (1 + q) ** (-n)
        annuity = (1 - present) / q if q else n
        result[m] = (present + c * annuity) * (1 + q) ** (1 / 6) - 1
    return result


def fund_prefix(src: Snapshot, code: str, listed: date, at: date, expected: float):
    """Join at a common close, including day one's actual return to the archive origin."""
    symbol = code + ".SH"
    prices = {}
    for tag in ("bars", "link"):
        obj = src.json(tag + code)
        require(obj["code"] == 0, code + " 腾讯")
        for row in obj["data"]["sh" + code]["day"]:
            day = date.fromisoformat(row[0])
            if listed <= day <= at:
                p.unique(prices, day, float(row[2]))
    require(
        min(prices) == listed and max(prices) == at and prices[at] == expected,
        code + " 上市或衔接点",
    )
    _, rights = verified_nav(src, symbol, listed)
    dividends, splits = rights
    cash = {d.ex: float(d.cash) for d in dividends if d.ex <= at}
    require(not any(s.day <= at for s in splits) and set(cash) <= set(prices), code + " 早期权益")
    previous = None
    result = {}
    for day, price in sorted(prices.items()):
        require(price > 0, code + " 行情")
        result[day] = 0.0 if previous is None else (price + cash.get(day, 0)) / previous - 1
        previous = price
    return result


def fund_tape(tape, src, series, calendar, *, capture=None):
    """Archive returns use cash and splits as they occurred, including ex-rights no-print days."""
    first = tape.dates[0]
    require(
        str(first) == "2015-01-05" and str(tape.dates[-1]) >= "2026-11-30",
        "需要含 2015-01 至 2026-11 的沪深回测库",
    )
    audits = {}
    for leg, role in ETF.items():
        symbol = SYMBOLS[role]
        code = symbol[:6]
        j = tape.index[symbol]
        listed = date.fromisoformat(tape.assets[j]["listed"])
        daily = {}
        if code in EARLY_FUNDS:
            daily = fund_prefix(src, code, listed, first, float(tape.close[0, j]) / PRICE_SCALE)
        for i, d in enumerate(tape.dates):
            if d < listed or d > date(2026, 11, 30) or d == first and daily:
                continue
            require(tape.flags[i, j] & LISTED, symbol + " 非上市状态 " + str(d))
            r = float(tape.change[i, j])
            if d == listed:
                r = 0.0
            require(math.isfinite(r) and abs(r) < 0.4, symbol + " 单日异常 " + str(d))
            daily[d] = r
        require(min(daily) == listed, symbol + " 上市日")
        accumulation = 1.0
        levels = {}
        for d, v in daily.items():
            accumulation *= 1 + v
            levels[str(d)] = accumulation
        if capture is not None:
            capture[leg] = levels
        marks, dates = p.daily_to_monthly(levels)
        require(list(marks) == months(str(listed)[:7], END), code + " 月末不完整")
        require(all(calendar[m] == d for m, d in dates.items()), code + " 月末不一致")
        r = returns(marks)
        series["etf_" + leg] = r
        audits[leg] = dict(
            symbol=symbol,
            listed=str(listed),
            first=min(r),
            last=max(r),
            months=len(r),
            observations=len(daily),
        )
    return audits


@dataclass
class Panel:
    levels: dict[str, Series] = field(default_factory=dict)
    dates: dict[str, dict[str, str]] = field(default_factory=dict)
    r: dict[str, Series] = field(default_factory=dict)
    funds: dict = field(default_factory=dict)
    gdp_vintage: dict = field(default_factory=dict)
    fund_marks: dict = field(default_factory=dict)

    def put(self, key, pair):
        self.levels[key], self.dates[key] = pair

    def take(self, key, periods, *, levels=False):
        data = (self.levels if levels else self.r)[key]
        try:
            values = np.array([data[m] for m in periods], dtype=np.float64)
        except KeyError as e:
            raise Problem(f"{key} 缺少 {e.args[0]}，停止该区间的计算") from e
        require(np.isfinite(values).all() and (levels or np.all(values > -1)), key + " 数值无效")
        return values


def prepare(src: Snapshot, tape):
    panel = Panel()
    for k in CSI:
        panel.put(k, p.csi(src, k))
    for k in FRED:
        panel.put(k, p.fred(src, k))
    panel.put("spot", p.spot(src))
    panel.put("shanghai", p.shanghai(src))
    panel.put("sge", p.sge(src))
    panel.levels["cpi"] = p.china_cpi(src)
    panel.levels["cnGDP"], panel.gdp_vintage = p.china_growth(src)
    for source, key, metric, term, name in [
        ("yieldCN", "yieldCN", "PJDQSYL", "05", "7-10年"),
        ("point5", "point5", "CFZS", "00", "总值"),
        ("point10", "point10", "CFZS", "00", "总值"),
    ]:
        panel.put(key, p.bond(src.json(source), metric, term, name))
    wealth, stats = src.json("cgb"), src.json("duration")
    for term, name, key in (
        ("02", "1-3年", "cn1"),
        ("03", "3-5年", "cn3"),
        ("04", "5-7年", "cn6"),
        ("05", "7-10年", "cn7"),
        ("06", "10年以上", "cn10p"),
    ):
        panel.put(key, p.bond(wealth, "CFZS", term, name))
        panel.put(key + "Duration", p.bond(stats, "PJSZFJQ", term, name))
    levels = panel.levels
    r = panel.r
    for k in [
        *CSI,
        "fx",
        "xndx",
        "ndxPrice",
        "spot",
        "sge",
        "shanghai",
        "point5",
        "point10",
        "cn1",
        "cn3",
        "cn6",
        "cn7",
        "cn10p",
    ]:
        r[k] = returns(levels[k])
    for key in ISSUER:
        benchmark, nav = p.issuer(src.text(key), key)
        for role, marks in ((key, benchmark), (key + "Fund", nav)):
            levels[role + "USD"] = marks
            r[role + "USD"] = returns(marks)
            r[role] = fx_adjust(r[role + "USD"], r["fx"])
    r["cn5"] = {m: (v + r["cn6"][m]) / 2 for m, v in r["cn3"].items() if m in r["cn6"]}
    levels["cn5Duration"] = {
        m: (v + levels["cn6Duration"][m]) / 2
        for m, v in levels["cn3Duration"].items()
        if m in levels["cn6Duration"]
    }
    for key, ref in (("ndx", "xndx"), ("ndxP", "ndxPrice"), ("goldSpot", "spot")):
        r[key] = fx_adjust(r[ref], r["fx"])
    for tenor in (5, 10):
        k = "model" + str(tenor)
        r[k + "USD"] = par_model(levels["yield" + str(tenor)], tenor)
        r[k] = fx_adjust(r[k + "USD"], r["fx"])
    r["stocks"], r["bills"] = p.us_stocks(src)
    r["earlyGold"] = p.gold_early(src)
    r["cash"] = dict.fromkeys(months("1962-01", END), 0.0)
    calendar = panel.dates["broad"]
    for k in ["div", "divWide", "sge"]:
        require(all(calendar[d] == stamp for d, stamp in panel.dates[k].items()), k + " 月末日历")
    require(
        all(abs(levels["shanghai"][m] - v) < 0.011 for m, v in levels["sse"].items()),
        "上证综指双源核对",
    )
    for key in ("cn5", "cn7", "us7", "us20", "gold", "ndx", "div", "broad"):
        panel.take(key, months(START, END))
    panel.funds = fund_tape(tape, src, r, calendar, capture=panel.fund_marks)
    return panel
