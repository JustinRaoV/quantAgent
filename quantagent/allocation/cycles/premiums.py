"""Retrospective same-day NAV comparison. These observations never enter order generation."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import numpy as np

from ...equity.archive import PRICE_SCALE, TRADED
from ...funds import net_worth
from ...history import parse_events
from . import CAPITAL, END, months
from .metrics import measure, pct, quantiles
from .parse import daily_to_monthly, require


def verified_nav(src, symbol, listed):
    code = symbol[:6]
    rights = parse_events(src.text("events" + code), symbol, listed=listed)

    class Nav:
        def _get(self, url, raw):
            require(raw and url.endswith("/" + code + ".js"), code + " 净值")
            return src.text("nav" + code)

    nav = net_worth(Nav(), symbol, rights=rights, since=listed)
    require(
        nav.values[0].day <= listed and nav.values[-1].day >= date.fromisoformat(END + "-30"),
        code + " 净值区间",
    )
    return nav, rights


def compare(panel, src, tape):
    last = date.fromisoformat(END + "-30")
    times = months("2019-02", END)
    day_index = {d: i for i, d in enumerate(tape.dates) if d <= last}
    result = {}
    for k in ("ndx", "gold", "cn5", "div", "cn7", "broad"):
        fund = panel.funds[k]
        symbol = fund["symbol"]
        listed = date.fromisoformat(fund["listed"])
        nav, (div, splits) = verified_nav(src, symbol, listed)
        cash = {x.ex: float(x.cash) for x in div if x.ex <= last}
        split = {x.day: float(x.ratio) for x in splits if x.day <= last}
        col = tape.index[symbol]
        # Compare rights separately, including the one-session difference between
        # a NAV conversion and the date on which new units trade.
        actions = [
            q for q in tape.meta["actions"] if q["col"] == col and tape.dates[q["i"]] <= last
        ]
        payouts = {tape.dates[q["i"]]: float(q["cash"]) for q in actions if "cash" in q}
        turns = [(tape.dates[q["i"]], float(q["split"])) for q in actions if "split" in q]
        require(
            {d: v for d, v in cash.items() if d >= tape.dates[0]} == payouts, symbol + " 分红复查"
        )
        require(
            len(turns) == len(split)
            and all(
                any(day >= d and (day - d).days <= 4 and ratio == v for day, ratio in turns)
                for d, v in split.items()
            ),
            symbol + " 拆分复查",
        )
        amounts = {}
        adjusted = {}
        prev = None
        factor = 1.0
        for obs in nav.values:
            day = obs.day
            if day < listed or day > last:
                continue
            unit = float(obs.value)
            if prev is not None:
                factor *= (unit * split.get(day, 1) + cash.get(day, 0)) / prev
            prev = unit
            adjusted[str(day)] = factor
            if day not in nav.unpaired:
                amounts[day] = unit
        values, dates = daily_to_monthly(adjusted)
        span = months(fund["first"], END)
        # Some QDII month ends have no same-day exchange quote or NAV. NAV-vs-quote
        # levels are only paired on mainland trading days with an exact matched date.
        require(len(values) == len(span) + 1 and last in amounts, symbol + " 月度净值缺口")
        chain = np.array(list(values.values()))
        rn = measure(chain[1:] / chain[:-1] - 1, span)
        quote = measure(panel.take("etf_" + k, span), span)
        ref = measure(panel.take(k, span), span)
        samples = []
        for m in times:
            day = date.fromisoformat(panel.dates["broad"][m])
            i = day_index[day]
            if (
                day not in amounts
                or not tape.flags[i, col] & TRADED
                or any(d <= day < dt for d in split for dt, _ in turns)
            ):
                continue
            close = float(tape.close[i, col]) / PRICE_SCALE
            unit = amounts[day]
            samples.append(dict(date=str(day), close=close, nav=unit, spread=pct(close / unit - 1)))
        require(samples and samples[-1]["date"] == str(last), symbol + " 期末净值日未对齐")
        summary = quantiles(np.array([q["spread"] for q in samples]) / 100)
        result[k] = dict(
            symbol=symbol,
            first=fund["first"],
            months=len(span),
            nav=rn,
            market=quote,
            index=ref,
            unpaired=sum(1 for d in nav.unpaired if listed <= d <= last),
            differentDays=sum(panel.dates["broad"][m] != v for m, v in dates.items()),
            matched=samples,
            summary=summary,
            excluded=len(times) - len(samples),
            latest=samples[-1],
        )
    return result


def mark(shares, ending, months, last):
    """Change only the final valuation for the Nasdaq shares still in this simulated book."""
    price = Decimal(str(last["close"]))
    net = Decimal(str(last["nav"]))
    diff = Decimal(shares) * (price - net)
    basis = Decimal(str(ending)) - diff
    require(basis > 0 and shares >= 0, "份额估值")
    return dict(
        shares=shares,
        market=float(shares * price),
        nav=float(shares * net),
        gap=float(diff),
        revised=round(float(basis), 2),
        impact=pct(float(-diff / Decimal(str(ending)))),
        cagr=pct((float(basis) / CAPITAL) ** (12 / months) - 1),
    )
