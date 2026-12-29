"""Public ETF research. No account state, order entry or remote I/O on a read."""

from __future__ import annotations

import math
import os
import re
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from decimal import Decimal as D
from functools import lru_cache
from pathlib import Path
from statistics import median, stdev
from tempfile import NamedTemporaryFile
from threading import Lock
from urllib.parse import urlencode

import httpx

from . import benchmarks
from . import funds as f
from .allocation.four_assets import BASKET
from .backtest import Tape, percentage
from .db import TZ, Problem, now, today
from .history import History, public_json
from .market import FUND, QUOTE, VALUE, Unavailable
from .types import LISTED_ETF

# A first run can optionally download this public list. No default positions or watch flags.
STARTERS = tuple(symbol for symbol, _ in BASKET)
UNIVERSE = (
    *STARTERS,
    "510300.SH",
    "510500.SH",
    "159915.SZ",
    "513300.SH",
    "159941.SZ",
    "159660.SZ",
    "513500.SH",
    "518800.SH",
    "159934.SZ",
    "159547.SZ",
    "159919.SZ",
    "510050.SH",
    "588000.SH",
    "512100.SH",
    "513180.SH",
    "510880.SH",
)
KINDS = {
    "nav": (f.NetWorth, "单位净值"),
    "quote": (f.Snapshot, "行情快照"),
    "profile": (f.Profile, "基金概况"),
    "stocks": (f.Disclosure, "股票重仓"),
    "notices": (f.Bulletin, "基金公告"),
    "reference": (f.Reference, "标的估值"),
    "history": (f.Multiples, "估值历史"),
    "macro": (benchmarks.Curve, "市场参考"),
}
ERRORS = (
    ValueError,
    TypeError,
    LookupError,
    AttributeError,
    ArithmeticError,
    OverflowError,
    OSError,
    httpx.HTTPError,
    RecursionError,
)


def date_of(item):
    if isinstance(item, benchmarks.Curve):
        return item.points[-1].day
    if isinstance(item, f.Snapshot):
        return item.at.astimezone(TZ).date()
    if isinstance(item, f.NetWorth):
        return item.values[-1].day
    if isinstance(item, (f.Reference, f.Disclosure)):
        return item.day
    if isinstance(item, f.Multiples):
        return max(item.pe[-1].day, item.pb[-1].day)
    if isinstance(item, f.Bulletin):
        return max((n.day for n in item.items), default=None)
    return item.size_day


def check(key, item):
    if getattr(item, "symbol", getattr(item, "key", None)) != key:
        raise Problem("缓存代码与内容不符")
    day = date_of(item)
    if (
        item.fetched.tzinfo is None
        or item.fetched > datetime.now(TZ) + timedelta(minutes=2)
        or (day and day > item.fetched.astimezone(TZ).date())
    ):
        raise Problem("数据日期异常")
    return item


@lru_cache(maxsize=180)
def read(model, key, raw: bytes):
    return check(key, model.model_validate_json(raw))


def append_issue(result, key, label, error):
    detail = (
        str(error)
        if isinstance(error, Problem)
        else "数据源暂不可达"
        if isinstance(error, httpx.HTTPError)
        else "数据未通过校验或无法保存"
    )
    result["issues"].append(f"{key} · {label} · {detail}")


def outcome():
    return {"updated": [], "issues": []}


def combine(results):
    total = outcome()
    for result in results:
        for field in total:
            total[field].extend(result[field])
    return total


def validate_update(old, item):
    if not old:
        return
    before, after = date_of(old), date_of(item)
    if (
        item.fetched < old.fetched
        or (before and (not after or before > after))
        or (isinstance(item, f.Snapshot) and item.at < old.at)
    ):
        raise Unavailable("数据日期回退，已保留原资料")
    if isinstance(item, benchmarks.Curve):
        if {p.day for p in old.points if p.day >= item.points[0].day}.difference(
            r.day for r in item.points
        ) or len(item.points) < len(old.points) * 0.8:
            raise Unavailable("参考数据历史缺失，已保留原资料")
    if (
        isinstance(item, f.Disclosure)
        and item.day == old.day
        and len(item.stocks) < len(old.stocks)
    ):
        raise Unavailable("相同报告期持仓披露不完整，已保留原资料")
    if isinstance(item, f.NetWorth):
        if {o.day for o in old.values}.difference(o.day for o in item.values):
            raise Unavailable("净值序列缺失历史日期，已保留原资料")
    if isinstance(item, f.Multiples):
        if len(item.pe) < len(old.pe) * 0.95 or len(item.pb) < len(old.pb) * 0.95:
            raise Unavailable("估值历史区间异常缩短，已保留原资料")


class MarketBook:
    """A separate, locally rebuildable cache. Validate identity before and after writing."""

    def __init__(self, provider, prices: History):
        self.provider = provider
        self.prices = prices
        self.path = prices.path.parent / "market"
        self.lock = Lock()

    def _file(self, kind, key):
        fmt = r"[A-Z0-9]{2,18}" if kind in ("reference", "history", "macro") else LISTED_ETF
        if kind not in KINDS or not re.fullmatch(fmt, key, re.ASCII):
            raise Problem("未知的资料标识")
        file = self.path / f"{kind}-{key}.json"
        if self.path.is_symlink() or file.is_symlink():
            raise Problem("资料缓存路径异常")
        return file

    def cached(self, kind, key, problems=None):
        try:
            file = self._file(kind, key)
            return read(KINDS[kind][0], key, public_json(file, "公开资料"))
        except FileNotFoundError:
            return None
        except ERRORS as error:
            if problems is not None:
                problems.append(f"{KINDS[kind][1]}缓存异常，请重新更新")
                return None
            raise Problem("无法校验本地公开资料") from error

    def save(self, kind, key, item):
        if not isinstance(item, KINDS[kind][0]):
            raise Problem("资料类型不符")
        check(key, item)
        with self.lock:
            file = self._file(kind, key)
            validate_update(self.cached(kind, key, []), item)
            tmp = None
            try:
                self.path.mkdir(mode=0o700, parents=True, exist_ok=True)
                with NamedTemporaryFile(
                    mode="w", encoding="utf8", dir=self.path, delete=False
                ) as h:
                    tmp = Path(h.name)
                    h.write(item.model_dump_json(exclude_none=True))
                    h.flush()
                    os.fsync(h.fileno())
                tmp.replace(file)
            finally:
                if tmp:
                    tmp.unlink(missing_ok=True)
        return item

    def update(self, result, kind, key, load, *args):
        label = KINDS[kind][1]
        try:
            item = self.save(kind, key, load(*args))
            result["updated"].append(f"{key} · {label}")
            return item
        except ERRORS as error:
            append_issue(result, key, label, error)
            return None

    def refresh(self, symbol, *, history=True):
        result = outcome()
        if history:
            try:
                self.prices.refresh(self.provider, symbol)
                result["updated"].append(f"{symbol} · 日线及分红")
            except ERRORS as error:
                append_issue(result, symbol, "日线及分红", error)
        # Do not accept arbitrary new tickers without a directory-validated history.
        try:
            self.prices.get(symbol)
        except Problem:
            if result["issues"]:
                return result
            raise
        for kind, load in (
            ("quote", f.get_snapshot),
            ("nav", f.net_worth),
            ("profile", f.profile),
            ("notices", f.bulletins),
        ):
            updated = self.update(result, kind, symbol, load, self.provider, symbol)
            if kind == "profile" and f.stock_fund(updated):
                self.update(result, "stocks", symbol, f.disclosure, self.provider, symbol)
        return result

    def disclosures(self, symbols):
        grouped = {}
        skipped = []
        for symbol in dict.fromkeys(symbols):
            name = self.prices.get(symbol)[0].name
            reasons = []
            profile = self.cached("profile", symbol, reasons)
            report = self.cached("stocks", symbol, reasons) if f.stock_fund(profile) else None
            if not report:
                missing = not profile or f.stock_fund(profile)
                reason = "、".join(reasons) or (
                    "请更新基金资料" if missing else "不属于已核实的股票型基金"
                )
                skipped.append(dict(symbol=symbol, name=name, reason=reason, missing=missing))
                continue
            grouped.setdefault(report.day, []).append((name, report))
        return {
            "groups": [
                f.disclosure_group(day, grouped[day]) for day in sorted(grouped, reverse=True)
            ],
            "skipped": skipped,
        }

    def quotes(self, symbols):
        for symbol in symbols:
            self.prices.get(symbol)

        def one(symbol):
            result = outcome()
            self.update(result, "quote", symbol, f.get_snapshot, self.provider, symbol)
            return result

        with ThreadPoolExecutor(max_workers=3) as pool:
            return combine(pool.map(one, dict.fromkeys(symbols)))

    def indicators(self, symbols):
        result = outcome()
        keys = {}
        for symbol in dict.fromkeys(symbols):
            try:
                self.prices.get(symbol)
                info = self.cached("profile", symbol)
                if not info:
                    raise Problem("请先更新基金概况")
                if not info.index:
                    raise Problem("该跟踪标的尚无已核实的估值映射")
                keys[info.index] = None
            except Problem as error:
                append_issue(result, symbol, "标的估值", error)
        specials = {f.GOLD_KEY, f.BOND_KEY}
        batch = None
        if keys.keys() - specials:
            try:
                batch = self.provider._get(VALUE + "/dj")
            except ERRORS as error:
                append_issue(result, "雪球基金", "指数估值", error)

        def one(key):
            updates = outcome()
            if key in specials:
                self.update(updates, "reference", key, f.special_value, self.provider, key)
            elif batch:
                ref = self.update(updates, "reference", key, f.index_value, batch, key)
                if ref and ref.pe and ref.pb:
                    self.update(updates, "history", key, f.value_history, self.provider, ref)
            return updates

        with ThreadPoolExecutor(max_workers=2) as pool:
            return combine([result, *pool.map(one, keys)])

    def context(self):
        issues = []
        data = {}
        for key, labels in benchmarks.COLUMNS.items():
            if curve := self.cached("macro", key, issues):
                data[key] = {**curve.model_dump(), "url": curve.url, "labels": labels}
        return {"series": data, "issues": issues}

    def update_context(self):
        def one(key):
            result = outcome()
            self.update(result, "macro", key, benchmarks.fetch, self.provider, key)
            return result

        with ThreadPoolExecutor(max_workers=2) as pool:
            return combine(pool.map(one, benchmarks.COLUMNS))

    def board(self):
        inventory = self.prices.inventory()
        priority = {s: i for i, s in enumerate(UNIVERSE)}
        items, invalid = [], inventory["invalid"]
        for row in inventory["series"]:
            try:
                items.append(self.inspect(row["symbol"])["item"])
            except Problem:
                invalid.append(row["symbol"])
        items.sort(key=lambda item: priority.get(item["symbol"], len(priority)))
        return {
            "items": items,
            "invalid": invalid,
            "universe": UNIVERSE,
            "starters": STARTERS,
            "checked": now(),
        }

    def review_funds(self, symbols, directory):
        """Check only the instruments in this plan. A read never downloads or updates prices."""
        items = []
        for symbol in dict.fromkeys(symbols):
            if not re.fullmatch(LISTED_ETF, symbol):
                continue
            try:
                detail = self.inspect(symbol)["item"]
            except Problem:
                detail = {}
            screen = directory.find(symbol) if directory.exists(symbol) else {}
            if detail or screen:
                items.append(plan_reference(symbol, detail, screen))
        return items

    def reference(self, key, issues):
        ref = self.cached("reference", key, issues)
        if key not in (f.BOND_KEY, f.GOLD_KEY):
            return ref
        # A longer series and the on-demand ETF panel share the same domestic source.
        curve = self.cached("macro", key, issues)
        if not curve:
            return ref
        last = curve.points[-1]
        if ref and (ref.day, ref.fetched) >= (last.day, curve.fetched):
            return ref
        fields = (
            {"gold": last.values[0]}
            if key == f.GOLD_KEY
            else {"five": last.values[3], "ten": last.values[4]}
        )
        return f.Reference(key=key, day=last.day, fetched=curve.fetched, **fields)

    def inspect(self, symbol, *, detail=False):
        series, meta = self.prices.get(symbol)
        issues = []
        profile = self.cached("profile", symbol, issues)
        index = profile.index if profile else None
        ref = self.reference(index, issues) if index else None
        nav = self.cached("nav", symbol, issues)
        q = self.cached("quote", symbol, issues)
        notices = self.cached("notices", symbol, issues)
        bars = series.bars
        last = bars[-1]
        if q:
            day = date_of(q)
            if day < last.day or (day == last.day and q.at.astimezone(TZ).hour < 15):
                issues.append("快照早于日线收盘，展示日线")
                q = None
            elif day == last.day and last.close != q.price:
                issues.append("快照与日线收盘价不符，暂用日线")
                q = None
        day = date_of(q) if q else last.day
        price = q.price if q else last.close
        tape = Tape(series)
        previous = bars[-2].close / tape.splits.get(last.day, 1)
        if event := tape.dividends.get(last.day):
            previous -= event.cash
        if q:
            previous = q.previous
        # On conversion date the market can still quote the old share while the fund
        # publishes a post-conversion NAV. Suppress the pair instead of inventing an adjustment.
        conversions = {s.day for s in series.splits}
        navs = (
            {
                p.day: p.value
                for p in nav.values
                if p.day not in conversions and p.day not in nav.unpaired
            }
            if nav
            else {}
        )
        pairs = [
            (bar, navs[bar.day], percentage(bar.close / navs[bar.day] - 1))
            for bar in bars
            if bar.day in navs
        ]
        announcements = [
            {**row.model_dump(), "topic": f.notice_topic(row.title)}
            for row in (notices.items if notices else [])
        ]
        alert = next(
            (row for row in announcements if row["topic"] and row["topic"] != "基金分红相关公告"),
            None,
        )
        if (today() - day).days > 4:
            issues.append("行情距今超过 4 个自然日")
        if (day - last.day).days > 4:
            issues.append("历史行情尚未跟上快照")
        if nav and (day - date_of(nav)).days > 4:
            issues.append("净值落后行情超过 4 个自然日")
        if ref and (today() - ref.day).days > 7:
            issues.append("估值数据距今超过 7 个自然日")
        stats = returns(tape)
        stats.update(
            {
                "symbol": symbol,
                "name": series.name,
                "day": day,
                "price": price,
                "previous": previous,
                "change": price - previous,
                "pct": percentage(price / previous - 1) if previous > 0 else None,
                "open": q.open if q else last.open,
                "high": q.high if q else last.high,
                "low": q.low if q else last.low,
                "volume": q.lots * 100 if q else volume(last),
                "approx_volume": bool(q or last.confirmed_volume),
                "amount": q.amount if q else None,
                "at": q.at if q else None,
                "iopv": q.iopv if q else None,
                "indicative": percentage(q.price / q.iopv - 1) if q and q.iopv else None,
                "profile": profile.model_dump() if profile else None,
                "stock": f.stock_fund(profile),
                "index": index,
                "ref": ref.model_dump() if ref else None,
                "nav": nav.values[-1].model_dump() if nav else None,
                "premium": premium(pairs) if pairs else None,
                "distribution": distribution(series),
                "alert": alert,
                "start": meta["start"],
                # A newly constructed monthly or hold simulation sizes its
                # first order from a strictly earlier close, even after IPO.
                "first_entry": bars[1].day,
                "end": meta["end"],
                "count": meta["count"],
                "fingerprint": meta["fingerprint"],
                "excluded": [bar.day for bar in bars if bar.day in conversions],
                "spark": [round(float(v), 8) for v in tape.returns[-31:]],
                "fetched": {
                    "price": q.fetched if q else meta["fetched"],
                    "history": meta["fetched"],
                    "nav": nav.fetched if nav else None,
                    "notices": notices.fetched if notices else None,
                },
                "issues": issues,
            }
        )
        if not detail:
            return {"item": stats}
        value = self.cached("history", index, issues) if index and ref else None
        if value and (
            value.pe[-1].day != ref.day
            or value.pb[-1].day != ref.day
            or value.pe[-1].value != ref.pe
            or value.pb[-1].value != ref.pb
        ):
            issues.append("估值历史与最新数据不一致，暂时隐藏曲线")
            value = None
        return {
            "item": stats,
            "bars": [
                {
                    "day": b.day,
                    "open": b.open,
                    "close": b.close,
                    "high": b.high,
                    "low": b.low,
                    "volume": volume(b),
                    "approx_volume": bool(b.confirmed_volume),
                    "total": round(float(v), 12),
                    "nav": navs.get(b.day),
                    "premium": percentage(b.close / navs[b.day] - 1) if b.day in navs else None,
                    "cash": tape.dividends[b.day].cash if b.day in tape.dividends else None,
                    "split": tape.splits.get(b.day),
                    "conversion": b.day in conversions,
                }
                for b, v in zip(bars, tape.returns, strict=True)
            ],
            "multiples": value.model_dump() if value else None,
            "notices": announcements,
            "meta": meta,
            "dividends": [d.model_dump() for d in reversed(series.dividends)],
            "splits": [s.model_dump() for s in reversed(series.splits)],
            "sources": {
                "profile": f"{FUND}/jbgk_{symbol[:6]}.html",
                "nav": f"{FUND}/jjjz_{symbol[:6]}.html",
                "quote": QUOTE + "?" + urlencode({"q": f.feed_code(symbol)}),
                "ref": ref.url if ref else None,
                "sheet": f.FACTSHEET + f.CSI_SHEETS[index] + "factsheet.pdf"
                if index in f.CSI_SHEETS
                else None,
            },
        }


def distribution(series):
    """Ex-date cash per share over a complete trailing year. Never forecast a payout."""
    last = series.bars[-1]
    end = last.day
    try:
        after = end.replace(year=end.year - 1)
    except ValueError:  # 29 February
        after = end.replace(year=end.year - 1, day=28)
    complete = series.bars[0].day <= after
    events = [e for e in series.dividends if after < e.ex <= end]
    # Even a verified conversion needs a common share basis for a per-share cash yield.
    converted = any(after < s.day <= end for s in series.splits)
    cash = sum((e.cash for e in events), D(0)) if complete and not converted else None
    pending = next((e for e in series.dividends if e.ex > end), None)
    return {
        "start": after + timedelta(days=1),
        "end": end,
        "close": last.close,
        "complete": complete,
        "converted": converted,
        "count": len(events) if complete else None,
        "cash": cash,
        "ratio": percentage(cash / last.close) if cash is not None else None,
        "latest": events[-1].model_dump() if events else None,
        "pending": pending.model_dump() if pending else None,
    }


def volume(bar):
    return bar.volume or (bar.confirmed_volume * 100 if bar.confirmed_volume else None)


def plan_reference(symbol, detail, screen):
    """Keep each price and its NAV together. Do not blend incompatible observations."""
    issues = list(detail.get("issues", []))

    def latest(first, second, label):
        if not first or not second:
            return first or second
        if first["day"] != second["day"]:
            return max((first, second), key=lambda x: x["day"])
        if abs(first["pct"] - second["pct"]) > 0.005:
            issues.append(f"{label}在两份本机资料中不符，已隐藏，请重新核对")
            return None
        return first

    def observation(day, pct, source):
        if day is None or pct is None:
            return None
        return {"day": str(day), "pct": float(pct), "source": source}

    # A quote's timestamp, not its retrieval time, is its comparison key.
    def stamp(at):
        return datetime.fromisoformat(str(at)).astimezone(TZ).isoformat() if at else None

    pair = detail.get("premium") or {}
    exclusions = {str(day) for day in detail.get("excluded", [])}
    paired = latest(
        observation(pair.get("day"), pair.get("pct"), "深度行情"),
        None
        if screen.get("pairDay") in exclusions
        else observation(screen.get("pairDay"), screen.get("pair"), "筛选库"),
        "同日折溢价",
    )
    market_stamp = stamp(screen.get("at"))
    close = str(detail.get("end") or "")
    usable = market_stamp and screen.get("traded") and not screen.get("amountIssue")
    # A stale/corrupt quote previously rejected against the validated daily
    # close must not reappear via the other cache.
    if usable and close and not detail.get("at"):
        if market_stamp[:10] < close:
            usable = False
        elif market_stamp[:10] == close:
            if market_stamp[11:16] < "15:00":
                usable = False
            elif D(str(screen["price"])) != detail.get("price"):
                issues.append("筛选报价与日线收盘价不符，未引用该快照")
                usable = False
    snapshot = latest(
        observation(stamp(detail.get("at")), detail.get("indicative"), "深度行情"),
        observation(market_stamp, screen.get("premium"), "筛选库") if usable else None,
        "参考折溢价",
    )
    return {
        "symbol": symbol,
        "name": detail.get("name") or screen.get("name") or symbol,
        "snapshot": snapshot,
        "premium": paired,
        "notices": detail.get("fetched", {}).get("notices"),
        "alert": detail.get("alert"),
        "issues": issues,
    }


def premium(pairs):
    """Use only matching dates. The rank is an empirical CDF over up to 250 observations."""
    bar, nav, rate = pairs[-1]
    sample = [p[2] for p in pairs[-250:]]
    return {
        "day": bar.day,
        "close": bar.close,
        "nav": nav,
        "pct": rate,
        "start": pairs[-len(sample)][0].day,
        "count": len(sample),
        "matched": len(pairs),
        "median": median(sample),
        "min": min(sample),
        "max": max(sample),
        "rank": round(100 * sum(v <= rate for v in sample) / len(sample), 3)
        if len(sample) >= 20
        else None,
    }


def returns(tape):
    """Total return includes cash on ex date and share conversions. No look-ahead or forward fill."""
    values = tape.returns
    previous_year = next(
        (i for i in range(len(values) - 2, -1, -1) if tape.days[i].year < tape.days[-1].year),
        None,
    )
    items = {
        f"r{n}": percentage(values[-1] / values[-n - 1] - 1) if len(values) > n else None
        for n in (5, 20, 30, 60, 120, 250)
    }
    items["ytd"] = (
        percentage(values[-1] / values[previous_year] - 1) if previous_year is not None else None
    )
    items.update(drawdown=None, volatility=None)
    if len(values) > 250:
        peak = prev = values[-251]
        worst = D(0)
        changes = []
        for v in values[-250:]:
            peak = max(v, peak)
            worst = min(worst, v / peak - 1)
            changes.append(float(v / prev - 1))
            prev = v
        items.update(
            drawdown=percentage(worst), volatility=percentage(stdev(changes) * math.sqrt(250))
        )
    return items
