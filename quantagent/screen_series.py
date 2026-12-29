"""Compact daily prices for the market screen. Private account prices are never read or written."""

from __future__ import annotations

import json
import math
import re
from bisect import bisect_left, bisect_right
from datetime import date, datetime
from decimal import Decimal as D
from statistics import fmean, median, stdev
from urllib.parse import urlencode

from . import exchange, funds
from .db import TZ, now, today
from .history import (
    Dividend,
    Series,
    Split,
    check_volume,
    events_url,
    parse_events,
    post_split_source,
    reconcile_splits,
    rights_citations,
)
from .market import SINA, TENCENT, Unavailable, number

FACTOR = "https://finance.sina.com.cn/realstock/company"
LENGTH = 1350
# Rows: ISO date, unadjusted open/close/high/low, volume in shares, adjusted close, same-day NAV.
DAY, OPEN, CLOSE, HIGH, LOW, VOLUME, ADJ, NAV = range(8)


def daily_params(symbol):
    return {"symbol": funds.feed_code(symbol), "scale": 240, "ma": "no", "datalen": LENGTH}


def factor_url(symbol):
    return f"{FACTOR}/{funds.feed_code(symbol)}/qfq.js"


def sources(entry):
    s = entry["symbol"]
    result = {
        "交易快照": funds.QUOTE + "?q=" + funds.feed_code(s),
        "未复权日线": SINA + "?" + urlencode(daily_params(s)),
    }
    if entry["kind"] == "etf":
        result["基金概况"] = f"{funds.FUND}/jbgk_{s[:6]}.html"
        result["基金公告"] = f"{funds.FUND}/jjgg_{s[:6]}.html"
        if not entry["cash"]:
            result["基金分红与折算"] = events_url(s)
            result["单位净值"] = f"{funds.FUND}/jjjz_{s[:6]}.html"
        if entry.get("volumeChecks"):
            result["成交量复核"] = (
                exchange.SOURCES["深市基金历史行情"] if s.endswith(".SZ") else "https://gu.qq.com/"
            )
        for i, url in enumerate(entry.get("rightsSources", [])):
            result[f"基金管理人权益公告 {i + 1}"] = url
    else:
        if entry.get("blockVolume"):
            result["大宗交易明细"] = f"https://data.eastmoney.com/dzjy/detail/{s[:6]}.html"
        if entry.get("adjustLinks"):
            for i, url in enumerate(entry["adjustLinks"], 1):
                result[f"前复权行情 {i}"] = url
        else:
            result["前复权因子"] = factor_url(s)
        result["业绩报表"] = (
            f"https://emweb.eastmoney.com/PC_HSF10/NewFinanceAnalysis/Index?code={s[-2:]}{s[:6]}&type=web"
        )
    return result


def parse_factors(text, symbol):
    # Read only the JSON literal after the exact ticker. Never execute remote scripts.
    expected = "var " + funds.feed_code(symbol) + "qfq="
    raw = text.strip()
    if not raw.startswith(expected):
        raise Unavailable("股票复权因子代码不符")
    parsed, end = json.JSONDecoder().raw_decode(raw, len(expected))
    data = parsed["data"]
    if (
        not re.fullmatch(r"\s*;?\s*(?:/\*[^*]*\*/)?\s*", raw[end:])
        or not isinstance(data, list)
        or type(parsed["total"]) is not int
        or len(data) != parsed["total"]
        or len(data) > 500
    ):
        raise Unavailable("股票复权因子格式异常")
    rows = []
    for item in reversed(data):
        d = date.fromisoformat(item["d"])
        if set(item) != {"d", "f"} or d > today() or (rows and d.isoformat() <= rows[-1][0]):
            raise Unavailable("股票复权日期或因子类型异常")
        factor = number(item["f"], positive=True)
        if not D(".000001") < factor < D("1000000000"):
            raise Unavailable("股票复权因子范围异常")
        rows.append([d.isoformat(), item["f"]])
    if rows and D(rows[-1][1]) != 1:
        raise Unavailable("最新复权基准异常")
    return rows


def daily_rows(data, at, listed, confirmed=None):
    if not isinstance(data, list) or not 1 <= len(data) <= LENGTH:
        raise Unavailable("日线条数异常")
    first = listed
    last = ""
    rows = []
    zero = []
    for b in data:
        day = date.fromisoformat(b["day"])
        key = day.isoformat()
        if key <= last or day > at.date() or day.weekday() >= 5:
            raise Unavailable("日线日期重复、倒序或超出有效范围")
        last = key
        if key < first or (day == at.date() and at.hour < 16):
            continue
        volume = number(b["volume"])
        if volume < 0 or volume != int(volume) or volume > 10**14:
            raise Unavailable("日线成交量异常")
        if not volume and confirmed and key in confirmed:
            volume = number(confirmed[key], positive=True) * 100
        if not volume:
            zero.append(key)
            continue
        op, cl, hi, lo = (number(b[k], positive=True) for k in ("open", "close", "high", "low"))
        if not D(".001") <= lo <= min(op, cl) <= max(op, cl) <= hi <= 10**7:
            raise Unavailable("未复权日线价格异常")
        rows.append([key, float(op), float(cl), float(hi), float(lo), int(volume), None, None])
    if not rows:
        raise Unavailable("尚无已确认成交的收盘日线")
    return rows, zero


def cross_check(rows, quote):
    if not quote or not quote.get("traded"):
        return
    last = rows[-1]
    stamp = datetime.fromisoformat(quote["at"]).astimezone(TZ)
    if stamp.date().isoformat() == last[DAY] and stamp.hour >= 15:
        if tuple(last[1:5]) != tuple(quote[k] for k in ("open", "price", "high", "low")):
            raise Unavailable("最近日线与收盘快照不符，需核对来源")


def stock_adjust(rows, factors):
    times = [k for k, _ in factors]
    for row in rows:
        j = bisect_right(times, row[DAY]) - 1
        if j < 0:
            raise Unavailable("缺少历史股票复权因子")
        row[ADJ] = round(row[CLOSE] / float(factors[j][1]), 12)
        if not row[ADJ] > 0:
            raise Unavailable("股票前复权值精度不足")


def secondary_adjust(provider, entry, stats, chart):
    """Allow an empty factor feed only with a complete, independently matched STAR series."""
    if entry["board"] != "科创板" or chart["symbol"] != entry["symbol"]:
        raise Unavailable("缺少股票复权因子")
    ticker = funds.feed_code(entry["symbol"])
    rows = chart["rows"]
    adjusted = {}
    links = []
    for start in range(0, len(rows), 500):
        # Overlap catches vendors rebasing each block to a different date.
        block = rows[max(0, start - 1) : start + 500]
        params = {"param": f"{ticker},day,{block[0][DAY]},{block[-1][DAY]},640,qfq"}
        payload = provider._get(TENCENT, params)
        if payload.get("code") != 0:
            raise Unavailable("备用前复权数据不可用")
        data = payload["data"][ticker].get("qfqday")
        if not isinstance(data, list) or len(data) != len(block):
            raise Unavailable("前复权日期不完整")
        for r, line in zip(block, data, strict=True):
            if (
                not isinstance(line, list)
                or len(line) < 6
                or line[DAY] != r[DAY]
                or number(line[VOLUME]) != r[VOLUME]
            ):
                raise Unavailable("备用前复权日期或成交量不符")
            # Tencent reports volume in shares for STAR and offsets prices for cash payouts.
            offsets = {
                D(str(r[i])) - number(line[i], positive=True) for i in (OPEN, CLOSE, HIGH, LOW)
            }
            close = number(line[CLOSE], positive=True)
            if len(offsets) != 1 or adjusted.setdefault(r[DAY], close) != close:
                raise Unavailable("备用前复权价格或分段基准不一致")
        links.append(TENCENT + "?" + urlencode(params))
    if adjusted[rows[-1][DAY]] != D(str(rows[-1][CLOSE])):
        raise Unavailable("备用前复权末日价格不匹配")
    for r in rows:
        r[ADJ] = float(adjusted[r[DAY]])
    stats.update(adjustSource="腾讯证券", adjustLinks=links, **price_stats(rows))


def fund_adjust(rows, dividends, splits, symbol):
    """Reinvest on ex day. Share conversions start after conversion day as in the simulator."""
    days = [b[DAY] for b in rows]
    cash = {}
    ratio = {}
    for div in dividends:
        i = bisect_left(days, div.ex.isoformat())
        if i in cash:
            raise Unavailable("分红日期重叠")
        if 0 < i < len(days):
            cash[i] = div
    for event in splits:
        i = bisect_right(days, event.day.isoformat())
        if (i in cash and not post_split_source(symbol, event, cash[i])) or i in ratio:
            raise Unavailable("折算与其他权益事件重叠")
        if 0 < i < len(days):
            ratio[i] = float(event.ratio)
    scale = 1.0
    for i in reversed(range(len(rows))):
        row = rows[i]
        row[ADJ] = round(scale * row[CLOSE], 12)
        if i:
            prev = rows[i - 1][CLOSE]
            dividend = float(cash[i].cash) if i in cash else 0
            units = ratio.get(i, 1)
            for px in (row[CLOSE], row[OPEN]):
                if not 0.7 <= (px + dividend) * units / prev <= 1.3:
                    raise Unavailable(f"{row[DAY]} 基金跳变无法由已知权益解释")
            scale *= row[CLOSE] / ((row[CLOSE] + dividend) * units)


def rate(x):
    return round(x * 100, 6)


def price_stats(rows):
    stats = {}
    if len(rows) >= 20:
        # This is a proxy, not the exchange's exact intraday turnover.
        amounts = [r[CLOSE] * r[VOLUME] for r in rows[-20:]]
        stats.update(avg20=round(fmean(amounts), 2), med20=round(median(amounts), 2))
    if rows[-1][ADJ] is None:
        return stats
    stats["spark"] = [round(r[ADJ], 6) for r in rows[-21:]]
    latest = rows[-1][ADJ]
    for length in (5, 20, 60, 120, 250):
        if len(rows) > length:
            stats["r" + str(length)] = rate(latest / rows[-length - 1][ADJ] - 1)
    values = [r[ADJ] for r in rows[-251:]]
    if len(values) == 251:
        peak = values[0]
        worst = 0
        for val in values:
            peak = max(peak, val)
            worst = min(worst, val / peak - 1)
        changes = [v / prev - 1 for prev, v in zip(values, values[1:], strict=False)]
        stats.update(drawdown=rate(worst), volatility=rate(stdev(changes) * math.sqrt(250)))
    return stats


def paired_stats(rows):
    pairs = [(r[DAY], r[CLOSE], r[NAV]) for r in rows[-420:] if r[NAV]]
    if not pairs:
        return {}
    day, close, nav = pairs[-1]
    sample = [price / unit - 1 for _, price, unit in pairs[-250:]]
    out = dict(
        pairDay=day, pairClose=close, pairNav=nav, pair=rate(sample[-1]), pairCount=len(sample)
    )
    if len(sample) >= 20:
        out["p50"] = rate(median(sample))
        out["abs20"] = rate(median(abs(d) for d in sample[-20:]))
        out["rank"] = rate(sum(x <= sample[-1] for x in sample) / len(sample))
    return out


def events_summary(rows, dividends, splits):
    end = date.fromisoformat(rows[-1][DAY])
    try:
        prev = end.replace(year=end.year - 1)
    except ValueError:
        prev = end.replace(year=end.year - 1, day=28)
    if rows[0][DAY] > prev.isoformat() or any(prev < s.day <= end for s in splits):
        return {}
    events = [s for s in dividends if prev < s.ex <= end]
    cash = float(sum(s.cash for s in events))
    return {"dividends12": len(events), "dividendRate": rate(cash / rows[-1][CLOSE])}


def build_chart(
    entry, prices, quote, read_at, *, factors=None, events=None, nav=None, confirmed=None
):
    symbol = entry["symbol"]
    rows, zero = daily_rows(
        prices, datetime.fromisoformat(read_at).astimezone(TZ), entry["listed"], confirmed
    )
    cross_check(rows, quote)
    stats = dict(
        start=rows[0][DAY],
        end=rows[-1][DAY],
        count=len(rows),
        skipped=len(zero),
        historyRead=read_at,
    )
    result = dict(symbol=symbol, rows=rows, zero=zero, confirmed=confirmed or {})
    stats["volumeChecks"] = len(confirmed or {})
    if confirmed:
        stats["volumeSource"] = "深交所" if symbol.endswith(".SZ") else "腾讯证券"
    if entry["kind"] == "stock":
        if factors:
            result["factors"] = factors
            stock_adjust(rows, factors)
    elif not entry["cash"] and events is not None:
        dividends, splits = events
        dividends = [d for d in dividends if d.ex.isoformat() >= entry["listed"]]
        splits = reconcile_splits(
            symbol,
            [s for s in splits if s.day.isoformat() >= entry["listed"]],
            date.fromisoformat(entry["listed"]),
        )
        if citations := rights_citations(symbol, splits):
            stats["rightsSources"] = citations
        result["dividends"] = [d.model_dump(mode="json") for d in dividends]
        result["splits"] = [e.model_dump(mode="json") for e in splits]
        try:
            fund_adjust(rows, dividends, splits, symbol)
        except Unavailable as e:
            for row in rows:
                row[ADJ] = None
            stats["returnIssue"] = str(e)
        else:
            stats.update(events_summary(rows, dividends, splits))
        if nav:
            if nav.symbol != symbol:
                raise Unavailable("单位净值与标的代码不一致")
            conversion = {s.day for s in splits} | set(nav.unpaired)
            ex_dates = {d.ex for d in dividends}
            # Retain ex-date values even when the exchange was closed. Reinvestment
            # belongs on the ex date, not the next date for which a price pair exists.
            result["exNav"] = {
                p.day.isoformat(): float(p.value) for p in nav.values if p.day in ex_dates
            }
            units = {
                p.day.isoformat(): float(p.value) for p in nav.values if p.day not in conversion
            }
            for r in rows:
                r[NAV] = units.get(r[DAY])
            stats.update(
                unpaired=sum(rows[0][DAY] <= d.isoformat() <= rows[-1][DAY] for d in nav.unpaired),
                navRead=nav.fetched.isoformat(),
                navDay=nav.values[-1].day.isoformat(),
                nav=float(nav.values[-1].value),
                **paired_stats(rows),
            )
    stats.update(price_stats(rows))
    return stats, result


def to_series(chart, info):
    """A short comparable quote series is not automatically a backtest tape."""
    if (
        info["kind"] != "etf"
        or info["symbol"] != chart["symbol"]
        or info.get("cash")
        or "dividends" not in chart
        or info.get("returnIssue")
        or len(chart["rows"]) < 2
    ):
        raise Unavailable("标的缺少可回测的日线及权益资料")
    if chart["zero"] or chart.get("quoteDays"):
        raise Unavailable("部分历史成交量待核对，请更新深度行情")
    if (
        info.get("traded")
        and info.get("at")
        and info["at"][11:16] >= "15:00"
        and (info["at"][:10] < today().isoformat() or datetime.now(TZ).hour >= 16)
        and chart["rows"][-1][DAY] < info["at"][:10]
    ):
        raise Unavailable("日线落后于最近收盘，请先获取完整历史")
    confirmed = chart.get("confirmed", {})
    return Series(
        symbol=info["symbol"],
        name=info["name"],
        fetched=info["historyRead"],
        source_length=LENGTH,
        bars=[
            dict(
                day=b[0],
                open=b[1],
                close=b[2],
                high=b[3],
                low=b[4],
                volume=None if b[0] in confirmed else b[5],
                confirmed_volume=confirmed.get(b[0]),
                volume_source="szse"
                if b[0] in confirmed and info["symbol"].endswith(".SZ")
                else None,
            )
            for b in chart["rows"]
        ],
        dividends=[Dividend.model_validate(x) for x in chart["dividends"]],
        splits=[Split.model_validate(x) for x in chart["splits"]],
    )


def download_chart(provider, entry, current, *, nav=None, events=None):
    symbol = entry["symbol"]
    prices = provider._get(SINA, daily_params(symbol))
    factors = None
    confirmed = {}
    if entry["kind"] == "stock":
        factors = parse_factors(provider._get(factor_url(symbol), raw=True), symbol)
    elif not entry["cash"]:
        pending = {
            date.fromisoformat(b["day"]): tuple(
                number(b[k]) for k in ("open", "close", "high", "low")
            )
            for b in prices
            if not number(b["volume"]) and date.fromisoformat(b["day"]) < today()
        }
        if pending:
            confirmed = {str(k): str(v) for k, v in check_volume(provider, symbol, pending).items()}
        if events is None:
            events = parse_events(
                provider._get(events_url(symbol), raw=True),
                symbol,
                listed=date.fromisoformat(entry["listed"]),
            )
        if not nav:
            nav = funds.net_worth(
                provider,
                symbol,
                rights=events,
                since=max(
                    date.fromisoformat(prices[0]["day"]), date.fromisoformat(entry["listed"])
                ),
            )
    stats, chart = build_chart(
        entry, prices, current, now(), events=events, factors=factors, nav=nav, confirmed=confirmed
    )
    if factors == []:
        secondary_adjust(provider, entry, stats, chart)
    return stats, chart


def recent_units(text):
    """The table publishes two dates. Do not infer a publication date from the trade date."""
    from bs4 import BeautifulSoup

    table = BeautifulSoup(text, "html.parser").find("table", id="oTable")
    if not table:
        raise Unavailable("单位净值表结构变化")
    rows = table.find_all("tr")
    header = [t.get_text(strip=True) for t in rows[0].find_all(["th", "td"])]
    fields = [t.get_text(strip=True) for t in rows[1].find_all(["th", "td"])]
    if header[3:5] != ["基金代码", "基金简称"] or fields != ["单位净值", "累计净值"] * 2:
        raise Unavailable("无法区分单位净值与累计净值")
    last, prior = (date.fromisoformat(x) for x in header[5:7])
    if not prior < last <= today():
        raise Unavailable("净值日期异常")
    pairs = {}
    for row in rows[2:]:
        cells = [c.get_text(strip=True) for c in row.find_all("td", recursive=False)]
        if (
            len(cells) != 13
            or not re.fullmatch(r"\d{6}", cells[3])
            or row.get("id") != "tr" + cells[3]
        ):
            raise Unavailable("基金净值数据行格式变化")
        code = cells[3]
        if code in pairs:
            raise Unavailable("基金净值代码重复")
        pairs[code] = {}
        for key, value in ((last, cells[5]), (prior, cells[7])):
            if value not in ("", "-", "---", "--"):
                pairs[code][key.isoformat()] = float(number(value, positive=True))
    return pairs


def calendar(provider):
    # Two unrelated listings must agree on both adjacent sessions.
    samples = []
    for symbol in ("510300.SH", "159919.SZ"):
        data = provider._get(SINA, daily_params(symbol) | {"datalen": 8})
        rows, _ = daily_rows(data, datetime.now(TZ), "2000-01-01")
        samples.append(tuple(r[DAY] for r in rows[-2:]))
    if len(samples[0]) == 2 and samples[0] == samples[1]:
        return samples[0]
    return None


def extend(entry, chart, dates, units, read_at):
    """Conservative daily update. Any missed session or ex-price change requires a fresh tape."""
    rows = chart["rows"]
    changes = {}
    prior = entry["end"]
    if (
        dates
        and dates[0] == prior
        and entry.get("traded")
        and entry.get("volume")
        and entry["at"][:10] == dates[1]
        and entry["at"][11:16] >= "15:00"
        and entry["previous"] == rows[-1][CLOSE]
        and rows[-1][ADJ] == rows[-1][CLOSE]
        and (entry["kind"] == "stock" or 0.7 <= entry["price"] / entry["previous"] <= 1.3)
        and not any(d["ex"] > prior and d["ex"] <= dates[1] for d in chart.get("dividends", []))
        and not any(s["day"] >= prior and s["day"] <= dates[1] for s in chart.get("splits", []))
    ):
        rows.append(
            [
                dates[1],
                entry["open"],
                entry["price"],
                entry["high"],
                entry["low"],
                entry.get("auctionVolume", entry["volume"]),
                entry["price"],
                None,
            ]
        )
        chart.setdefault("quoteDays", []).append(dates[1])
        if len(rows) > LENGTH:
            rows.pop(0)
        changes.update(
            end=dates[1],
            start=rows[0][DAY],
            count=len(rows),
            historyRead=read_at,
            closeRead=entry["quoteRead"],
            pendingChecks=len(chart["quoteDays"]),
            **price_stats(rows),
        )
        if entry["kind"] == "etf":
            changes.update(dividends12=None, dividendRate=None)
            changes.update(
                events_summary(
                    rows,
                    [Dividend.model_validate(d) for d in chart.get("dividends", [])],
                    [Split.model_validate(d) for d in chart.get("splits", [])],
                )
            )
    if units and entry["kind"] == "etf" and not entry["cash"] and entry.get("navDay"):
        skip = {s["day"] for s in chart.get("splits", [])}
        for row in rows[-6:]:
            key = row[DAY]
            if key in units and key not in skip and key > entry["navDay"] and row[NAV] is None:
                # A large move could be a share conversion. Wait for an event-verified refresh.
                if abs(units[key] / entry["nav"] - 1) > 0.3:
                    continue
                row[NAV] = units[key]
                changes.update(navDay=key, navRead=read_at, nav=row[NAV])
        if "nav" in changes:
            changes.update(paired_stats(rows))
    return changes
