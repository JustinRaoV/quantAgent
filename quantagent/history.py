"""Exchange ETF daily bars and distributions. A refresh replaces only validated cache files."""

from __future__ import annotations

import hashlib
import os
import re
from bisect import bisect_left, bisect_right
from datetime import date, datetime
from decimal import Decimal as D
from functools import lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile
from threading import Lock
from typing import Literal
from urllib.parse import urlencode

import httpx
from bs4 import BeautifulSoup
from pydantic import Field, model_validator

from . import exchange, funds
from .db import TZ, Problem, dump, now, today
from .market import FUND, SINA, TENCENT, PublicData, Unavailable, number
from .rebalance import ListedCode
from .types import LISTED_ETF, Day, Model, Name, Unit


class Bar(Model):
    day: Day
    open: Unit = Field(ge=D("0.001"))
    close: Unit = Field(ge=D("0.001"))
    high: Unit | None = None
    low: Unit | None = None
    volume: Unit | None = None
    confirmed_volume: Unit | None = None
    volume_source: Literal["szse"] | None = None

    @model_validator(mode="after")
    def valid_range(self):
        if self.high is not None or self.low is not None:
            if not (
                self.high
                and self.low
                and self.low
                <= min(self.open, self.close)
                <= max(self.open, self.close)
                <= self.high
            ):
                raise ValueError("日线最高价、最低价与开收盘不符")
        if self.volume and self.confirmed_volume:
            raise ValueError("同一交易日只可使用一组成交量")
        if self.volume_source and not self.confirmed_volume:
            raise ValueError("成交核对来源缺少对应数量")
        return self


class Dividend(Model):
    ex: Day
    pay: Day
    cash: Unit


class Split(Model):
    day: Day
    ratio: Unit


# A split and a cash distribution may share the next trading day. Their ordering must be
# documented by the manager. Never guess whether the cash figure refers to old or new units.
POST_SPLIT = {
    (
        "159922.SZ",
        date(2024, 11, 29),
        D("2.5"),
        date(2024, 12, 2),
        D("0.1292"),
        date(2024, 12, 3),
    ): "https://disc.static.szse.cn/disc/disk03/finalpage/2024-11-29/bc65c24a-2f1c-4022-bb93-7e65924a0a13.PDF",
}
ANNOUNCED_SPLITS = {
    ("561600.SH", date(2026, 7, 22)): (
        D("2"),
        "https://paper.cnstock.com/html/2026-07/23/content_2247660.htm",
    ),
}


def reconcile_splits(symbol, splits, listed=None):
    """Independent announcements may precede the aggregate feed. Refuse conflicting ratios."""
    items = list(splits)
    for (code, day), (ratio, _) in ANNOUNCED_SPLITS.items():
        if code != symbol or day >= today() or (listed and day < listed):
            continue
        found = [s for s in items if s.day == day]
        if not found:
            items.append(Split(day=day, ratio=ratio))
        elif len(found) > 1 or found[0].ratio != ratio:
            raise Unavailable("拆分比例与基金管理人公告不符")
    return sorted(items, key=lambda x: x.day)


def rights_citations(symbol, splits):
    dates = {s.day for s in splits}
    return [
        url for (code, day), (_, url) in ANNOUNCED_SPLITS.items() if code == symbol and day in dates
    ] + [link for (code, day, *_), link in POST_SPLIT.items() if code == symbol and day in dates]


def post_split_source(symbol, split, dividend):
    return POST_SPLIT.get(
        (symbol, split.day, split.ratio, dividend.ex, dividend.cash, dividend.pay)
    )


class Series(Model):
    symbol: ListedCode
    name: Name
    fetched: str
    source_length: int | None = Field(default=None, ge=2, le=2300)
    events_by_code: bool = False
    bars: list[Bar] = Field(min_length=2, max_length=10000)
    dividends: list[Dividend] = Field(max_length=500)
    splits: list[Split] = Field(max_length=100)

    @model_validator(mode="after")
    def validate_series(self):
        if self.bars[-1].day > today() or not datetime.fromisoformat(self.fetched).tzinfo:
            raise ValueError("行情时间异常")
        for items, attr in ((self.bars, "day"), (self.dividends, "ex"), (self.splits, "day")):
            dates = [getattr(item, attr) for item in items]
            if dates != sorted(set(dates)):
                raise ValueError("行情或权益日期重复、顺序错误")
        if any(d.ex > d.pay for d in self.dividends):
            raise ValueError("分红日期顺序错误")
        dividends, splits = self.events()
        for prev, bar in zip(self.bars, self.bars[1:], strict=False):
            if (bar.day - prev.day).days > 18:
                raise ValueError(f"{prev.day} 后行情中断超过 18 天")
            factor = splits.get(bar.day, D(1))
            div = dividends.get(bar.day)
            for price in (bar.open, bar.close):
                move = (price + (div.cash if div else 0)) * factor / prev.close
                if not D("0.7") <= move <= D("1.3"):
                    raise ValueError(f"{bar.day} 有无法解释的价格跳变，请复核分红或拆分")
        return self

    def events(self):
        """Map to first quote on/after ex date or strictly after a share conversion date."""
        days = [bar.day for bar in self.bars]
        dividends = {}
        splits = {}
        for it in self.dividends:
            i = bisect_left(days, it.ex)
            if 0 < i < len(days):
                if days[i] in dividends:
                    raise ValueError("同一行情日有多笔分红，需核对权益")
                dividends[days[i]] = it
        for it in self.splits:
            i = bisect_right(days, it.day)
            if 0 < i < len(days):
                cash = dividends.get(days[i])
                if days[i] in splits or (cash and not post_split_source(self.symbol, it, cash)):
                    raise ValueError("权益事件重叠，需人工核对")
                splits[days[i]] = it.ratio
        return dividends, splits

    def metadata(self):
        divs, splits = self.events()
        # Retain the v3 fingerprint. Charts may enrich a bar without changing execution inputs.
        fields = self.model_dump(
            exclude={
                "fetched": True,
                "name": True,
                "source_length": True,
                "events_by_code": True,
                "bars": {"__all__": {"high", "low", "volume", "volume_source"}},
            },
            exclude_none=True,
        )
        confirmed = [
            b.day for b in self.bars if b.confirmed_volume is not None and not b.volume_source
        ]
        fingerprint = hashlib.sha256(dump(fields).encode()).hexdigest()
        return {
            "symbol": self.symbol,
            "name": self.name,
            "fetched": self.fetched,
            "start": self.bars[0].day,
            "end": self.bars[-1].day,
            "count": len(self.bars),
            "dividends": len(divs),
            "splits": len(splits),
            "fingerprint": fingerprint,
            "quotes_url": SINA
            + "?"
            + urlencode(params(self.symbol) | {"datalen": self.source_length or 2300}),
            "events_url": events_url(self.symbol, self.events_by_code),
            "rights_citations": rights_citations(self.symbol, self.splits),
            "volume_checks": [
                {"days": days, "url": TENCENT + "?" + urlencode(args)}
                for days, args in volume_queries(self.symbol, confirmed)
            ]
            + [
                {"days": [b.day], "url": exchange.sz_volume_url(b.day)}
                for b in self.bars
                if b.volume_source == "szse"
            ],
        }


def params(symbol):
    return {"symbol": symbol[-2:].lower() + symbol[:6], "scale": 240, "ma": "no", "datalen": 2300}


def events_url(symbol, by_code=False):
    url = f"{FUND}/fhsp_{symbol[:6]}.html"
    return url + "?" + urlencode(event_query(symbol)) if by_code else url


def event_query(symbol):
    return {"fundCode": symbol[:6]}


def volume_queries(symbol, dates):
    """Only request the affected market symbol and a bounded interval of public dates."""
    key = params(symbol)["symbol"]
    remaining = sorted(set(dates))
    while remaining:
        count = bisect_right(remaining, remaining[0].toordinal() + 599, key=date.toordinal)
        group, remaining = remaining[:count], remaining[count:]
        yield group, {"param": f"{key},day,{group[0]},{group[-1]},640,"}


def check_volume(provider, symbol, pending):
    """Never infer a trade from a zero-volume bar or from another source's price alone."""
    if symbol.endswith(".SZ"):
        return exchange.sz_volume(provider, symbol, pending)
    confirmed = {}
    key = params(symbol)["symbol"]
    for days, query in volume_queries(symbol, pending):
        try:
            result = provider._get(TENCENT, query)
            rows = result["data"][key]["day"]
            if result.get("code") != 0 or not isinstance(rows, list) or len(rows) > 640:
                raise ValueError
            found = set()
            for row in rows:
                day = date.fromisoformat(row[0])
                if day not in days:
                    continue
                if day in found:
                    raise ValueError
                found.add(day)
                volume = number(row[5])
                if volume < 0:
                    raise ValueError
                if not volume:
                    continue
                if tuple(number(x, positive=True) for x in row[1:5]) != pending[day]:
                    raise Unavailable(f"{symbol} 在 {day} 的两处日线不一致，已停止更新")
                confirmed[day] = volume
            for day in days:
                if day not in confirmed and len(set(pending[day])) > 1:
                    raise Unavailable(f"{symbol} 在 {day} 的价格有波动但成交量无法核实，已停止更新")
        except Unavailable:
            raise
        except (httpx.HTTPError, ValueError, TypeError, LookupError, AttributeError) as exc:
            raise Unavailable(f"{symbol} 的零成交量记录无法交叉核对，已停止更新") from exc
    return confirmed


def parse_bars(data, at: datetime, *, provider=None, symbol=None) -> list[Bar]:
    if not isinstance(data, list) or not 2 <= len(data) <= 2300:
        raise Unavailable("未获取到足够的 ETF 日线")
    bars = []
    pending = {}
    previous = None
    for row in data:
        day = date.fromisoformat(row["day"])
        if previous is not None and day <= previous:
            raise Unavailable("日线日期重复或顺序错误")
        previous = day
        if day > at.date():
            raise Unavailable("日线中出现未来价格")
        volume = number(row["volume"])
        if day == at.date() and at.hour < 16:
            continue
        if volume == 0:
            if provider is not None and symbol:
                pending[day] = tuple(number(row[k]) for k in ("open", "close", "high", "low"))
            continue
        op, cl, hi, lo = (number(row[k], positive=True) for k in ("open", "close", "high", "low"))
        if volume < 0 or not lo <= min(op, cl) <= max(op, cl) <= hi:
            raise Unavailable(f"{day} 日线价格或成交量异常")
        bars.append(Bar(day=day, open=op, close=cl, high=hi, low=lo, volume=volume))
    if pending:
        for day, volume in check_volume(provider, symbol, pending).items():
            op, cl, hi, lo = pending[day]
            if not lo <= min(op, cl) <= max(op, cl) <= hi:
                raise Unavailable(f"{day} 日线价格超出高低范围")
            bars.insert(
                bisect_left(bars, day, key=lambda b: b.day),
                Bar(
                    day=day,
                    open=op,
                    close=cl,
                    high=hi,
                    low=lo,
                    confirmed_volume=volume,
                    volume_source="szse" if symbol.endswith(".SZ") else None,
                ),
            )
    return bars


def parse_events(html, symbol, *, listed=None):
    soup = BeautifulSoup(html, "html.parser")
    if not soup.title or f"({symbol[:6]})基金分红送配" not in soup.title.get_text(strip=True):
        raise Unavailable("基金分红页代码不符")

    def table(selector, header, empty):
        t = soup.select_one(selector)
        if not t or [th.get_text(strip=True) for th in t.select("th")] != header.split():
            raise Unavailable("基金分红或拆分表结构变化")
        rows = [[td.get_text(strip=True) for td in tr.select("td")] for tr in t.select("tbody tr")]
        if rows == [[empty]]:
            return []
        if not rows or any(len(r) != len(header.split()) for r in rows):
            raise Unavailable("基金分红或拆分记录不完整")
        return rows

    dividends = []
    for _, record, ex, desc, pay in table(
        "table.cfxq", "年份 权益登记日 除息日 每10份分红 分红发放日", "暂无分红信息!"
    ):
        if listed and date.fromisoformat(ex) < listed:
            continue
        match = re.fullmatch(r"每10份派现金([0-9.]+)元", desc)
        if not match or date.fromisoformat(record) > date.fromisoformat(ex):
            raise Unavailable("无法辨认每 10 份分红或权益登记日")
        dividends.append(Dividend(ex=ex, pay=pay, cash=number(match[1], positive=True) / 10))
    splits = []
    for _, day, kind, ratio in table(
        "table.fhxq", "年份 拆分折算日 拆分类型 拆分折算比例", "暂无拆分信息!"
    ):
        if listed and date.fromisoformat(day) < listed:
            continue
        match = re.fullmatch(r"1:([0-9.]+)", ratio)
        if not match or kind not in ("份额折算", "份额分拆", "份额合并"):
            raise Unavailable("无法辨认基金折算比例")
        splits.append(Split(day=day, ratio=number(match[1], positive=True)))
    return sorted(dividends, key=lambda x: x.ex), reconcile_splits(symbol, splits, listed)


def checked_events(provider, symbol, *, listed, since):
    """Verify an entire distribution table against one fixed snapshot of NAV returns."""
    url = events_url(symbol)
    events = parse_events(provider._get(url, raw=True), symbol, listed=listed)
    nav, rows = funds.nav_observations(provider, symbol)
    try:
        funds.verify_rights(nav.values, rows, events, since)
    except Unavailable:
        # A page can carry the correct title but another fund's table. Retry once
        # with the ticker in the query. Never combine rows or loosen tolerances.
        html = provider._get(url, event_query(symbol), raw=True)
        events = parse_events(html, symbol, listed=listed)
        try:
            funds.verify_rights(nav.values, rows, events, since)
        except Unavailable as exc:
            raise Unavailable(f"重新核对后分红或折算仍与净值不符（{exc}），请稍后重试") from exc
        return events, nav, True
    return events, nav, False


def download(provider: PublicData, symbol: str) -> Series:
    try:
        directory = provider.fund_search(symbol)
        fund = next((r for r in directory["items"] if r["symbol"] == symbol), None)
        if not fund:
            raise Unavailable("公开目录没有找到这只沪深 ETF，请核对证券代码")
        at = datetime.now(TZ)
        raw = provider._get(SINA, params(symbol))
        bars = parse_bars(raw, at, provider=provider, symbol=symbol)
        if len(bars) < 2:
            raise Unavailable(f"{symbol} 缺少两个可核对的交易日")
        (divs, splits), _, by_code = checked_events(
            provider, symbol, listed=bars[0].day if len(raw) < 2300 else None, since=bars[0].day
        )
        return Series(
            symbol=symbol,
            name=fund["name"],
            fetched=now(),
            events_by_code=by_code,
            bars=bars,
            dividends=divs,
            splits=splits,
        )
    except Problem:
        raise
    except httpx.HTTPError as e:
        raise Unavailable(f"{symbol} 行情源暂不可用，未更改本地数据") from e
    except (ValueError, TypeError, LookupError, AttributeError) as e:
        raise Unavailable(f"{symbol} 日线或分红数据未通过校验，未更改本地数据") from e


def public_json(file: Path, label: str) -> bytes:
    # Key the decoded cache by the bytes we actually validated. Distinct atomic
    # replacements can have the same length and timestamp on Linux.
    with file.open("rb") as stream:
        raw = stream.read(2_000_001)
    if len(raw) > 2_000_000:
        raise Problem(label + "文件过大")
    return raw


@lru_cache(maxsize=40)
def _read(file: Path, raw: bytes):
    data = Series.model_validate_json(raw)
    if data.symbol != file.stem:
        raise Problem("行情代码不匹配")
    return data, data.metadata()


class History:
    """Keep public data separate from the private ledger. Readers never see a partial write."""

    def __init__(self, folder: Path):
        self.path = folder / "history"
        self.lock = Lock()

    def _file(self, symbol):
        if not re.fullmatch(LISTED_ETF, symbol):
            raise Problem("仅支持沪深 ETF 代码")
        if self.path.is_symlink():
            raise Problem("本地行情目录异常")
        file = self.path / (symbol + ".json")
        if file.is_symlink():
            raise Problem("本地行情文件异常")
        return file

    def get(self, symbol):
        try:
            file = self._file(symbol)
            return _read(file, public_json(file, "行情"))
        except FileNotFoundError as e:
            raise Problem(f"请先获取 {symbol} 的历史行情") from e
        except (ValueError, OSError) as e:
            raise Problem(f"{symbol} 本地行情不可用，请重新获取") from e

    def inventory(self):
        valid, invalid = [], []
        for file in sorted(self.path.glob("*.json")):
            try:
                valid.append(self.get(file.stem)[1])
            except Problem:
                invalid.append(file.stem)
        return {"series": valid, "invalid": invalid}

    def refresh(self, provider, symbol):
        self._file(symbol)
        data = download(provider, symbol)
        return self.save(data)

    def save(self, data: Series):
        symbol = data.symbol
        file = self._file(symbol)
        with self.lock:
            try:
                previous = self.get(symbol)[0]
            except Problem:
                previous = None
            if previous:
                if data.bars[-1].day < previous.bars[-1].day:
                    raise Problem(f"{symbol} 数据源截止日回退，已保留原行情")
                first = data.bars[0].day
                before = [bar for bar in previous.bars if bar.day < first]
                old = {b.day for b in previous.bars if b.day >= first}
                if not old or old.difference(b.day for b in data.bars):
                    raise Problem(f"{symbol} 数据源缺失历史交易日，已保留原行情")
                if (
                    previous.bars[-1].day >= data.bars[0].day
                    and len(before) > 0
                    and len(data.bars) < (1350 if data.source_length == 1350 else 2300) - 10
                ):
                    raise Problem(f"{symbol} 数据源历史区间意外缩短，已保留原行情")
                for attr, day in (("dividends", "ex"), ("splits", "day")):
                    if {
                        getattr(e, day)
                        for e in getattr(previous, attr)
                        if getattr(e, day) <= previous.bars[-1].day
                    } - {getattr(e, day) for e in getattr(data, attr)}:
                        raise Problem(f"{symbol} 过往分红或拆分记录减少，已保留原行情")
                if before:
                    try:
                        data = Series(**{**data.model_dump(), "bars": before + data.bars})
                    except ValueError as e:
                        raise Problem("无法衔接旧行情，请核对数据源") from e
            tmp = None
            try:
                self.path.mkdir(mode=0o700, parents=True, exist_ok=True)
                with NamedTemporaryFile(
                    mode="w", encoding="utf-8", dir=self.path, delete=False
                ) as f:
                    tmp = Path(f.name)
                    f.write(data.model_dump_json(exclude_none=True))
                    f.flush()
                    os.fsync(f.fileno())
                tmp.replace(file)
            except OSError as e:
                raise Problem("保存行情失败，请检查本地磁盘或目录权限") from e
            finally:
                if tmp:
                    tmp.unlink(missing_ok=True)
            return data.metadata()
