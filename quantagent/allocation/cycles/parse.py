"""Parse only named series. Missing observations stay missing, including national holidays."""

from __future__ import annotations

import csv
import html
import io
import json
import math
import re
import zipfile
from calendar import monthrange
from datetime import UTC, date, datetime, timedelta, timezone

from bs4 import BeautifulSoup

from ...db import Problem
from . import END, add, months
from .sources import CSI, FRED, ISSUER, NBS, SGE, Snapshot

Series = dict[str, float]
CN = timezone(timedelta(hours=8))


def require(ok, note):
    if not ok:
        raise Problem("历史研究数据异常 · " + note)


def unique(target, key, val):
    require(key not in target and math.isfinite(val), f"{key} 重复或非有限值")
    target[key] = val


def daily_to_monthly(data, *, positive=True, max_stale=11):
    """Use each market's own last observation. Never fill from the previous month."""
    levels, dates = {}, {}
    for day, val in sorted(data.items()):
        when = date.fromisoformat(day)
        month = when.isoformat()[:7]
        if month > END:
            continue
        require(math.isfinite(val) and (not positive or val > 0), f"{day} 点位异常")
        if monthrange(when.year, when.month)[1] - when.day > max_stale:
            continue
        levels[month] = val
        dates[month] = when.isoformat()
    return levels, dates


def csi(src: Snapshot, key: str, *, daily=False):
    code, name, base = CSI[key]
    response = src.json(key)
    require(response["success"] and response["data"], name)
    result = {}
    for row in response["data"]:
        require(row["indexCode"] == code and row["indexNameCnAll"] == name, name + " 代码或名称")
        d = row["tradeDate"]
        # The history endpoint repeats the first observation at the request start.
        if d < base:
            continue
        unique(result, date.fromisoformat(d).isoformat(), float(row["close"]))
    require(min(result) == date.fromisoformat(base).isoformat(), name + " 首日")
    if code.startswith("H"):
        # The five-year exchange series starts the first business day after its official base.
        first_level = {"large": 3299.06, "sse5": 99.93, "sse10": 100}.get(key, 1000)
        require(result[min(result)] == first_level, name + " 首笔点位")
    return result if daily else daily_to_monthly(result, max_stale=12 if key == "sse" else 11)


def bond(raw, metric, term, name="总值", *, daily=False):
    require(raw["dqcName"][term] == name, "中债期限段 " + term)
    result = {}
    for stamp, level in raw[metric + "_" + term].items():
        if level is None:
            continue
        day = datetime.fromtimestamp(int(stamp) / 1000, CN).date().isoformat()
        unique(result, day, float(level))
    return result if daily else daily_to_monthly(result)


def issuer(text, key):
    """Read month-end wealth indices shown on the issuer's public performance chart."""
    _, ticker, benchmark = ISSUER[key]
    document = html.unescape(text)
    require(
        re.search(r"<title>[^<>]*\b" + ticker + r"\b[^<>]*</title>", document) is not None, ticker
    )

    def get(field):
        match = re.search(
            r'"'
            + field
            + r'":(?=\{"name":"'
            + field
            + r'","fullName":"performance\.'
            + field
            + r'")',
            document,
        )
        require(match, ticker + " " + field)
        return json.JSONDecoder().raw_decode(document[match.end() :])[0]

    require(get("indexName")["value"] == benchmark, ticker + " 业绩基准有变化")
    series = []
    for field in ("benchmarkData", "performanceData"):
        chart = get(field)
        # The first chart position may be a placeholder or a partial inception month.
        values = {}
        for stamp, v in zip(chart["asOfDate"][1:], chart["value"][1:], strict=True):
            d = date.fromisoformat(str(stamp))
            require(d.day == monthrange(d.year, d.month)[1], ticker + " 非月末")
            if d.isoformat()[:7] <= END:
                unique(values, d.isoformat()[:7], float(v))
        require(
            values and min(values.values()) > 0 and list(values) == months(min(values), END),
            ticker + " 月度缺口",
        )
        series.append(values)
    require(series[0].keys() == series[1].keys(), ticker + " 基准和基金日期不一致")
    return series


def fred(src, key, *, daily=False):
    it = csv.reader(io.StringIO(src.text(key)))
    require(next(it) == ["observation_date", FRED[key]], key + " 代码")
    data = {}
    for d, v in it:
        if v not in {"", ".", "NA"} and d[:7] <= END:
            unique(data, date.fromisoformat(d).isoformat(), float(v))
    if daily:
        return data
    if key in {"usCPI", "recession", "usGDP"}:
        return {add(d[:7], 2 if key == "usGDP" else 0): v for d, v in data.items()}, {}
    return daily_to_monthly(data, max_stale=6)


def zipped_csv(data):
    with zipfile.ZipFile(io.BytesIO(data)) as book:
        (info,) = book.infolist()
        require(
            info.file_size <= 50_000_000 and info.filename.lower().endswith(".csv"), "压缩数据格式"
        )
        with book.open(info) as f:
            yield from csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig", errors="replace"))


def china_cpi(src):
    rows = zipped_csv(src.raw("cpi"))
    require(
        [cell.split(":")[0] for cell in next(rows)][3:8]
        == ["FREQ", "REF_AREA", "UNIT_MEASURE", "TIME_PERIOD", "OBS_VALUE"],
        "BIS CPI 列",
    )
    series = {}
    for row in rows:
        if (
            row[3].startswith("M:")
            and row[4].startswith("CN:")
            and row[5].startswith("628:")
            and row[6] <= END
        ):
            unique(series, row[6], float(row[7]))
    require(
        set(series) == set(months("1995-01", END)) and min(series.values()) > 0, "BIS 中国 CPI 缺口"
    )
    return series


def china_growth(src):
    """Latest applicable per-year NBS table among four publications. YoY, not YTD."""
    growth, vintage = {}, {}
    for key in NBS:
        tables = BeautifulSoup(src.text(key), "html.parser").select("table")
        old = key == "gdpOld"
        table = tables[0 if old else 1]
        description = table.get_text("", strip=True)
        require(
            "比上年同期增长" in description if old else "同比增长速度" in description,
            key + " GDP 表",
        )
        part = {}
        for tr in table.find_all("tr"):
            cells = [t.get_text("", strip=True) for t in tr.find_all("td")]
            if not cells or not re.fullmatch(r"\d{4}", cells[0]):
                continue
            if old and int(cells[0]) > 2010:
                continue
            require(len(cells) == (11 if old else 5), key + " 年份 " + cells[0])
            for q, number in enumerate(cells[6:10] if old else cells[1:5], 1):
                if number:
                    m = f"{cells[0]}-{q * 3:02}"
                    unique(part, m, float(number))
                    vintage[m] = key
        growth.update(part)
    for y in range(1992, 2027):
        for q in (3, 6, 9, 12):
            m = f"{y}-{q:02}"
            if m <= END:
                require(m in growth, "国家统计局季度 GDP " + m)
    return growth, vintage


def sge_close(text, target):
    """SGE changed both the product spelling and table template during 2008–16."""
    soup = BeautifulSoup(text, "html.parser")
    d = date.fromisoformat(target)
    headings = "".join(tag.get_text("", strip=True) for tag in soup.select("h1,h2,h3,h4"))
    require(re.search(rf"{d.year}年0?{d.month}月0?{d.day}日", headings), "上金所日期 " + target)
    rows = [
        [t.get_text("", strip=True) for t in tr.find_all(["td", "th"])]
        for tr in soup.find_all("tr")
    ]
    require(any(len(r) >= 5 and "收盘" in r[4] for r in rows), "上金所列 " + target)
    values = [r for r in rows if r and r[0].replace(".", "").strip() == "Au9999"]
    require(len(values) == 1 and len(values[0]) >= 5, "Au99.99 " + target)
    _, _, high, low, close = values[0][:5]
    require(0 < float(low) <= float(close) <= float(high), "黄金日内价格 " + target)
    return float(close)


def sge(src):
    prices = {d: sge_close(src.text("sge" + d[:7]), d) for d in SGE}
    for day, _, close, low, high in src.json("sge")["time"]:
        if "2024-01" <= day[:7] <= END and close is not None:
            require(0 < float(low) <= float(close) <= float(high), "Au99.99 最新日线 " + day)
            unique(prices, day, float(close))
    return daily_to_monthly(prices)


def shanghai(src):
    daily = {}
    for d, _, v, *_ in src.json("shanghai")["data"]["sh000001"]["month"]:
        if d >= "1994-01":
            unique(daily, d, float(v))
    # This source is already monthly. Three historical Spring Festival breaks
    # were longer than eleven days. Check the last date against the daily file.
    levels, dates = daily_to_monthly(daily, max_stale=19)
    for day in ("1996-02-16", "1999-02-09", "2001-01-19"):
        require(dates[day[:7]] == day, "上证综指春节收盘日 " + day)
    return levels, dates


def spot(src, key="spot"):
    doc = BeautifulSoup(src.text(key), "html.parser")
    frequency = "Monthly" if key == "spot" else "Daily"
    require("Gold" in doc.title.get_text() and frequency in doc.title.get_text(), "XAU 频率")
    (chart,) = [
        json.loads(t["props"])
        for t in doc.select("astro-island[props]")
        if t["props"].startswith('{"points"')
    ]
    data = {}
    for _, row in chart["points"][1]:
        d = datetime.fromtimestamp(row["t"][1] / 1000, UTC).date().isoformat()
        if d[:7] <= END:
            unique(data, d, float(row["close"][1]))
    return data if key != "spot" else daily_to_monthly(data)


def us_stocks(src):
    stocks, bills = {}, {}
    header = False
    for row in zipped_csv(src.raw("usStocks")):
        if [s.strip() for s in row] == ["", "Mkt-RF", "SMB", "HML", "RF"]:
            header = True
        if len(row) != 5 or not re.fullmatch(r"\d{6}", row[0]):
            continue
        month = row[0][:4] + "-" + row[0][4:]
        require(header and min(float(row[1]), float(row[4])) > -90, "美国市场收益率 " + month)
        unique(stocks, month, (float(row[1]) + float(row[4])) / 100)
        unique(bills, month, float(row[4]) / 100)
    return stocks, bills


def gold_early(src):
    text = src.text("goldEarly")
    data = json.JSONDecoder().raw_decode(text.split("const _d = ", 1)[1])[0]["portfolios"]["GLD_1"]
    require(data["name"] == "SPDR Gold Trust", "黄金长样本")
    history = max(data["rend"]["sliceArray"].values(), key=lambda v: len(v["rendList"]))
    periods = months(history["periodoMin"], history["periodoMax"])
    require(len(periods) == len(history["rendList"]), "黄金长样本月份")
    return {
        m: float(v) / 100
        for m, v in zip(periods, history["rendList"], strict=True)
        if "1968-05" <= m <= END
    }
