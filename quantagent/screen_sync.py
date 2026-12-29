"""One user-started, cancellable market refresh at a time. Readers use the previous committed batch."""

from __future__ import annotations

import json
import re
import threading
from datetime import datetime, timedelta
from itertools import batched
from time import monotonic
from uuid import uuid4

import httpx

from . import exchange, funds, screen_series, valuation
from .db import TZ, Problem, now, today
from .market import QUOTE, Unavailable
from .markets import ERRORS
from .universe import Universe

NAV_SHEET = "https://fund.eastmoney.com/ETFN_jzzzl.html"


class Stopped(Exception):
    pass


def message(exc):
    if isinstance(exc, Problem):
        return str(exc)[:170]
    if isinstance(exc, httpx.HTTPStatusError):
        return f"来源 HTTP {exc.response.status_code}，已保留本地资料"
    if isinstance(exc, httpx.HTTPError):
        return "数据源暂时不可达，已保留本地资料"
    return "数据格式变化或校验未通过，保留可用的旧资料"


class Refresh:
    def __init__(self, cache: Universe, provider):
        self.cache = cache
        self.provider = provider
        self.guard = threading.Lock()
        self.halt = threading.Event()
        self.thread = None
        self.run = {"running": False, "issues": [], "failed": 0}

    def status(self):
        with self.guard:
            return dict(self.run)

    def _set(self, **changes):
        with self.guard:
            self.run.update(changes)

    def _warn(self, source, e):
        with self.guard:
            self.run["failed"] += 1
            if len(self.run["issues"]) < 20:
                self.run["issues"] = [*self.run["issues"], f"{source} · {message(e)}"]

    def _check(self, timeout=0):
        if self.halt.wait(timeout):
            raise Stopped

    def start(self, mode, kind, symbols):
        with self.guard:
            if self.run["running"]:
                raise Problem("全市场资料正在同步，请先等待或停止当前任务")
            if symbols:
                valid = self.cache.symbols()
                if any(s not in valid or valid[s]["kind"] != kind for s in symbols):
                    raise Problem("选中的代码与市场或分类不一致")
            self.halt.clear()
            self.run = dict(
                id=uuid4().hex,
                mode=mode,
                kind=kind,
                running=True,
                started=now(),
                phase="准备同步",
                done=0,
                total=0,
                updated=0,
                failed=0,
                issues=[],
            )
            self.thread = threading.Thread(
                target=self._execute,
                args=(mode, kind, symbols),
                name="exchange-refresh",
                daemon=True,
            )
            self.thread.start()
            return dict(self.run)

    def stop(self):
        self.halt.set()
        return self.status()

    def close(self):
        self.halt.set()
        if self.thread:
            self.thread.join(10)

    def _execute(self, mode, kind, symbols):
        complete = False
        phase = "更新完成"
        try:
            with exchange.client(getattr(self.provider, "transport", None)) as session:
                self.sync(session, mode, kind, symbols)
            complete = not self.run["failed"]
            if not complete:
                phase = "部分资料未更新"
        except Stopped:
            phase = "更新已停止"
        except Exception as e:
            self._warn(self.run["phase"], e)
            phase = "同步中断"
        finally:
            self._set(phase=phase, running=False, complete=complete, finished=now())

    def _progress(self, phase, done, total, count=0):
        self._check()
        self._set(phase=phase, done=done, total=total, updated=self.run.get("updated", 0) + count)

    def _fetch(self, fun):
        try:
            return fun()
        except (
            json.JSONDecodeError,
            httpx.TimeoutException,
            httpx.ReadError,
            httpx.ConnectError,
            httpx.RemoteProtocolError,
        ):
            self._check(1.2)
            return fun()

    def sync(self, session, mode, kind, symbols):
        def tick():
            return self._check(0.17)

        scope = None if mode == "all" else kind
        if mode in ("all", "listings"):
            title = {None: "沪深北交易所", "stock": "沪深北股票", "etf": "沪深场内 ETF"}[scope]
            self._progress(f"核对{title}名单", 0, 0)
            rows = self._fetch(lambda: exchange.directory(session, tick, kind=scope))
            self._check()
            self.cache.update_directory(rows, scope)
            self._set(listed=True)
        entries = self.cache.symbols()
        if not entries:
            raise Problem("请先同步交易所名单与全市场行情")
        if mode == "valuation":
            self._valuations(session, symbols)
            return
        if mode == "quarters":
            self._quarters(session)
            return
        if mode in ("all", "listings", "quotes"):
            chosen = {k: v for k, v in entries.items() if mode == "all" or v["kind"] == kind}
            if not chosen:
                raise Problem("请先同步这一类证券的名单和行情")
            self._quotes(chosen, kind=scope)
            self._set(quoted=True)
            try:
                self._progress("核对最近交易日", 0, 0)
                dates = screen_series.calendar(self.provider)
                units = {}
                if mode == "all" or kind == "etf":
                    try:
                        blob = exchange.read_source(session, NAV_SHEET, {})
                        units = screen_series.recent_units(blob.decode("gb18030"))
                    except ERRORS as e:
                        self._warn("两日单位净值", e)
                changed = self.cache.advance(
                    dates,
                    units,
                    lambda n, m: self._progress("衔接收盘与单位净值", n, m),
                    kind=scope,
                )
                self._set(advanced=changed)
            except ERRORS as e:
                self._warn("衔接收盘", e)
            if mode != "all":
                return
        if mode in ("all", "financials"):
            stocks = {k for k, r in entries.items() if r["kind"] == "stock"}
            self._progress("核对最新股票财报", 0, len(stocks))
            data = self._fetch(lambda: exchange.statements(session, stocks, tick))
            self._check()
            count = self.cache.save_batch("report", data)
            self._progress("最新股票财报", len(stocks), len(stocks), count)
            if count < len(stocks):
                self._warn("财报", Problem(f"{len(stocks) - count} 只暂无可核对的新报表"))
            return
        self._individual(mode, kind, symbols)

    def _quarters(self, session):
        board = self.cache.board("stock")
        stocks = {r["symbol"] for r in board["items"]}
        current = max((r.get("period", "") for r in board["items"]), default="")
        if not current:
            raise Problem("请先更新最新股票财报")
        # One extra period is necessary for the first non-Q1 standalone quarter.
        periods = exchange.reporting_periods(current, 17)
        stamps = board["meta"].get("periods", {})
        completed = 0
        for i, period in enumerate(periods):
            self._progress("业绩报表 · " + period, i, len(periods))
            # Recent filings can be revised. Resume interrupted batches without
            # re-downloading older, complete quarters in the same month.
            stamp = stamps.get(period, {}).get("read")
            if stamp and (datetime.now(TZ) - datetime.fromisoformat(stamp)).days < (
                1 if i < 2 else 28
            ):
                continue
            data = self._fetch(
                lambda q=period: exchange.statements(
                    session, stocks, lambda: self._check(0.65), quarter=q
                )
            )
            self._check()
            completed += self.cache.save_quarter(period, data)
            self._set(updated=completed)
        self._progress("历史财报", len(periods), len(periods))

    def _quotes(self, entries, *, kind=None):
        label = {None: "更新全市场行情", "etf": "更新 ETF 行情", "stock": "更新股票行情"}[kind]
        quotes = {}
        bj = {}
        for block in batched(sorted(entries), 180):
            self._progress(label, len(quotes), len(entries))
            targets = {k: entries[k] for k in block}
            params = {"q": ",".join(funds.feed_code(k) for k in block)}
            try:
                body = self._fetch(lambda p=params: self.provider._get(QUOTE, p, raw=True))
                quotes.update(exchange.decode_batch(body, targets, datetime.now(TZ), beijing=bj))
            except ERRORS as e:
                self._warn("行情批次", e)
                if isinstance(e, httpx.HTTPStatusError) and e.response.status_code in (
                    401,
                    403,
                    429,
                ):
                    raise
            self._check(0.24)
        if len(quotes) < 0.9 * len(entries):
            raise Unavailable("有效快照不足 90%，已保留旧行情")
        if bj:
            self._blocks(quotes, bj, entries)
        count = self.cache.save_batch("quote", quotes, kind=kind)
        self._progress(label, len(entries), len(entries), count)
        if count != len(entries):
            self._warn("行情", Problem(f"{len(entries) - count} 只缺价、过期或未通过校验"))

    def _blocks(self, quotes, fields, entries):
        clock = datetime.now(TZ)
        day = max(quotes[s]["at"][:10] for s in fields)
        if day == clock.date().isoformat() and clock.hour < 16:
            return
        self._progress("核对北交所大宗交易", 0, 0)
        try:
            records = self._fetch(lambda: exchange.beijing_blocks(self.provider, day))
        except ERRORS as err:
            self._warn("北交所大宗交易", err)
            return
        for sym in sorted(records.keys() & fields.keys()):
            self._check(0.35)
            try:
                params = screen_series.daily_params(sym) | {"datalen": 8}
                raw = self._fetch(lambda p=params: self.provider._get(screen_series.SINA, p))
                bars, _ = screen_series.daily_rows(raw, clock, entries[sym]["listed"])
                quotes[sym] = exchange.reconcile_block(
                    quotes[sym], fields[sym], records[sym], bars[-1]
                )
            except ERRORS as err:
                self._warn(sym, err)
                if isinstance(err, httpx.HTTPStatusError) and err.response.status_code in (
                    401,
                    403,
                    429,
                ):
                    break

    def _valuations(self, session, symbols):
        rows = self.cache.board("etf")["items"]
        if symbols:
            wanted = set(symbols)
            rows = [r for r in rows if r["symbol"] in wanted]
        tracked = valuation.stock_indices(rows)
        if not tracked:
            raise Problem("所选基金没有可匹配的股票指数")
        foreign = tracked.intersection(valuation.OVERSEAS)
        domestic = tracked - foreign
        cni = {r["indexCode"] for r in rows if r.get("valueBasis") == valuation.BASIS["cni"]}
        for title, codes, fetch in (
            (
                "国证指数",
                domestic,
                lambda: valuation.cni_records(session, domestic, lambda: self._check(0.4)),
            ),
            ("境外指数", foreign, lambda: valuation.overseas(self.provider, foreign)),
        ):
            if not codes:
                continue
            self._progress("更新" + title + "估值", 0, 0)
            try:
                data = {k: v for k, v in fetch().items() if k in codes}
                self._check()
                cni.update(data)
                count = self.cache.save_values(data)
                self._progress(title, len(data), len(data), count)
                if count < len(data):
                    self._warn(title, Problem("部分估值日期回退或指标缺失，已保留旧数据"))
            except ERRORS as err:
                self._warn(title, err)
        # Refresh the dated workbook once per distinct index, never once per listed fund.
        order = {}
        for item in rows:
            code = item.get("indexCode")
            if code not in tracked or code in cni or not re.fullmatch(valuation.PATTERN, code):
                continue
            recent = item.get("at", "")[:10]
            if recent and item.get("valueDay", "") >= recent:
                continue
            order[code] = order.get(code, 0) + 1
        failures = 0
        for i, key in enumerate(sorted(order, key=lambda k: (-order[k], k))):
            self._progress("中证指数估值 · " + key, i, len(order))
            start = monotonic()
            count = 0
            try:
                record = valuation.csi_record(session, key)
                if record:
                    count = self.cache.save_values({key: record})
                    if not count:
                        raise Problem("日期回退或指标缺失")
                elif symbols or any(r.get("indexCode") == key and r.get("valueDay") for r in rows):
                    self._warn(key, Problem("未找到最新指标表，保留已有记录"))
                failures = 0
            except ERRORS as err:
                self._warn(key, err)
                failures += 1
                if failures >= 4 or (
                    isinstance(err, httpx.HTTPStatusError)
                    and err.response.status_code in (401, 403, 429)
                ):
                    raise Problem("指数估值访问暂停，请稍后再试") from err
            self._progress("中证指数估值", i + 1, len(order), count)
            if i + 1 < len(order):
                self._check(max(0.35, 2.75 - (monotonic() - start)))

    def _individual(self, mode, kind, symbols):
        items = self.cache.board(kind)["items"]
        # Bringing up a screen never starts a crawl. Resume a large update at the first stale row.
        fresh = (today() - timedelta(days=28)).isoformat()

        def missing(r):
            if not r.get("end") or r.get("pendingChecks") or r.get("returnIssue"):
                return True
            behind = r.get("at", "")[:10] > r["end"] and r.get("traded")
            if not behind:
                return False
            quote_day = datetime.fromisoformat(r["at"]).astimezone(TZ).date()
            clock = datetime.now(TZ)
            return quote_day < clock.date() or clock.hour >= 16

        if symbols:
            todo = [item for item in items if item["symbol"] in symbols]
        elif mode == "profiles":
            todo = [r for r in items if r.get("profileRead", "")[:10] < fresh]
        else:
            todo = [
                r
                for r in items
                if missing(r)
                or (
                    kind == "etf"
                    and (
                        r.get("profileRead", "")[:10] < fresh
                        or (
                            r.get("navDay")
                            and (
                                datetime.fromisoformat(r["end"])
                                - datetime.fromisoformat(r["navDay"])
                            ).days
                            > 4
                        )
                    )
                )
            ]
        fails = 0
        for i, item in enumerate(todo):
            key = item["symbol"]
            self._progress(
                ("基金资料 · " if mode == "profiles" else "历史行情 · ") + key, i, len(todo)
            )
            start = monotonic()
            try:
                if kind == "etf" and (symbols or item.get("profileRead", "")[:10] < fresh):
                    prof = self._fetch(lambda s=key: funds.profile(self.provider, s))
                    if not self.cache.save_batch(
                        "profile", {key: prof.model_dump(mode="json", exclude_none=True)}
                    ):
                        raise Problem("基金概况缺少已知字段")
                if mode != "profiles":
                    self._check()
                    stats, chart = self._fetch(
                        lambda r=item: screen_series.download_chart(self.provider, r, r)
                    )
                    self.cache.save_charts([(stats, chart)])
                self._set(updated=self.run["updated"] + 1)
                fails = 0
            except ERRORS as exc:
                self._warn(key, exc)
                fails += 1
                if fails >= 6 or (
                    isinstance(exc, httpx.HTTPStatusError)
                    and exc.response.status_code in (401, 403, 429)
                ):
                    raise Problem("暂时停止批量访问，请稍后再试") from exc
            self._progress("已处理 " + key, i + 1, len(todo))
            if i + 1 < len(todo):
                self._check(max(0.2, 1.1 - (monotonic() - start)))
        self._progress("历史资料", len(todo), len(todo))
