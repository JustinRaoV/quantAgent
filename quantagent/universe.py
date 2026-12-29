"""Separate disposable research database for the exchange-wide list, prices and chart series."""

from __future__ import annotations

import json
import re
import sqlite3
import zlib
from collections import Counter
from contextlib import closing, contextmanager
from datetime import datetime
from pathlib import Path

from . import exchange, funds, screen_series, valuation
from .db import Problem, dump, now, today
from .market import Unavailable

SCHEMA = """
CREATE TABLE IF NOT EXISTS security(
    symbol TEXT PRIMARY KEY, kind TEXT NOT NULL, base TEXT NOT NULL,
    quote TEXT, profile TEXT, report TEXT, stats TEXT
);
CREATE TABLE IF NOT EXISTS chart(
    symbol TEXT PRIMARY KEY REFERENCES security(symbol) ON DELETE CASCADE, series BLOB NOT NULL
);
CREATE TABLE IF NOT EXISTS financial(
    symbol TEXT NOT NULL REFERENCES security(symbol) ON DELETE CASCADE,
    period TEXT NOT NULL, published TEXT NOT NULL, record TEXT NOT NULL,
    PRIMARY KEY(symbol,period)
);
CREATE TABLE IF NOT EXISTS meta(k TEXT PRIMARY KEY, value TEXT NOT NULL);
"""
# Explicit exchange aliases only. Similar names (or price/total-return variants) are not a match.
ALIASES = {"399300": "000300", "399905": "000905"}
GOLD = {"黄金9999": "AU9999", "上海金": "SHAU"}
STYLE_LABEL = {"AU9999": "黄金 Au99.99", "SHAU": "上海金"}
BASE_INDEX = {
    "000300": "沪深300指数",
    "000905": "中证500指数",
    "H30269": "中证红利低波动指数",
    "930955": "中证红利低波动100指数",
    "NDX": "纳斯达克100指数",
    "NDXTMC": "纳斯达克科技市值加权指数",
    "000510": "中证A500指数",
    "000852": "中证1000指数",
    "000688": "上证科创板50成份指数",
    "000016": "上证50指数",
    "399006": "创业板指数",
    "HSTECH": "恒生科技指数",
    **STYLE_LABEL,
}


def group(entry, profile, labels):
    """A class is a discovery aid. Only an exchange index identity can define peers."""
    key = entry["rawIndex"].strip().upper()
    key = ALIASES.get(key, key)
    tracker = profile.get("tracker") or ""
    if not key and entry["category"] == "06":
        key = GOLD.get(tracker, "")
    name = entry["name"]
    style = (
        "主动"
        if entry["active"]
        else "增强"
        if "增强" in name
        else "货币"
        if entry["cash"]
        else "跟踪"
    )
    identity = key if style in ("跟踪", "增强") and re.fullmatch(r"[A-Z0-9._-]{2,30}", key) else ""
    index_name = (
        BASE_INDEX.get(identity) or labels.get(identity) or tracker or entry["rawTracker"] or key
    )
    text = " ".join((name, index_name, tracker))
    category = entry["category"]
    fund = profile.get("kind", "")
    if entry["cash"]:
        asset = "货币"
    elif key in STYLE_LABEL or category == "06":
        asset = "黄金"
    elif category in ("02", "32", "37", "债券基金") or "固收" in fund or "债ETF" in name:
        asset = "债券"
    elif "其他" in fund or re.search("豆粕|有色期货|能源化工|商品期货", text):
        asset = "其他商品"
    elif (
        category == "08"
        or identity == "GPCCH003"
        or re.search("沪港深|港沪深|沪深港|AH股|中证A股及港股", text)
    ):
        asset = "跨市场股票"
    elif re.search("港股|港通|恒生|香港|恒指|H股|恒科", text):
        asset = "港股"
    elif (
        category == "33"
        or "海外" in fund
        or re.search("纳斯达克|标普500|日经|德国|法国|中概|沙特", text)
    ):
        asset = "海外股票"
    elif category == "其它基金":
        asset = "待核实"
    else:
        asset = "A 股"
    return dict(
        asset=asset,
        style=style,
        indexCode=identity or None,
        tracker=index_name or None,
        peer=f"{identity}|{style}" if identity else None,
    )


def decorate(entry, labels):
    quote = entry.pop("quote", None)
    if quote:
        entry.update(quote)
    if entry["kind"] == "etf":
        p = entry.pop("profile", None) or {}
        entry.update(group(entry, p, labels))
        if p:
            for dst, src in (
                ("full", "full"),
                ("established", "established"),
                ("profileRead", "fetched"),
                ("profileTracker", "tracker"),
                ("sizeDay", "size_day"),
            ):
                if p.get(src):
                    entry[dst] = p[src]
            for attr in ("fee", "custody", "size"):
                if p.get(attr) is not None:
                    entry[attr] = float(p[attr])
            if "fee" in entry and "custody" in entry:
                entry["cost"] = round(entry["fee"] + entry["custody"], 6)
        if entry.get("shares") and entry.get("price"):
            entry["marketValue"] = round(entry["shares"] * entry["price"] / 1e8, 6)
    elif report := entry.pop("report", None):
        entry.update(report)
    return entry


def check_path(p):
    if p.is_symlink():
        raise Problem("全市场缓存路径异常")


def unpack(data):
    dec = zlib.decompressobj()
    raw = dec.decompress(data, 2_000_000)
    if not dec.eof or dec.unused_data:
        raise Problem("市场图表数据过大或不完整")
    return json.loads(raw)


def enrich_close(prior, entry):
    """Keep the newer price clock when another post-close snapshot resolves turnover."""
    if (
        not entry.get("blockVolume")
        or prior.get("blockVolume")
        or prior["at"][:16] != entry["at"][:16]
        or entry["at"][11:16] < "15:00"
        or entry["quoteRead"] < prior["quoteRead"]
        or not all(
            prior.get(k) == entry.get(k)
            for k in ("price", "open", "high", "low", "previous", "traded")
        )
    ):
        return None
    if not prior.get("amountIssue") and (
        entry["amount"] != prior.get("amount")
        or abs(entry["volume"] - prior.get("volume", 0)) >= 100
    ):
        return None
    result = prior.copy()
    result.pop("amountIssue", None)
    for key in (
        "volume",
        "amount",
        "turnover",
        "blockVolume",
        "blockAmount",
        "auctionVolume",
        "auctionAmount",
    ):
        result[key] = entry[key]
    result.update(blockAt=entry["at"], blockRead=entry["quoteRead"])
    return result


class Universe:
    """Only local, public data. Quote changes never touch a booked price or create a transaction."""

    def __init__(self, folder: Path):
        self.root = folder / "universe"
        self.file = self.root / "public.sqlite3"

    @contextmanager
    def db(self, *, write=False):
        check_path(self.root)
        check_path(self.file)
        if not write and not self.file.exists():
            yield None
            return
        if write:
            self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
            if not self.file.exists():
                try:
                    self.file.touch(mode=0o600, exist_ok=False)
                except FileExistsError:
                    pass
        check_path(self.file)
        try:
            with closing(
                sqlite3.connect(
                    self.file.as_uri() + ("?mode=rw" if write else "?mode=ro"), uri=True, timeout=8
                )
            ) as db:
                db.row_factory = sqlite3.Row
                db.execute("PRAGMA foreign_keys=ON")
                if write:
                    db.executescript(SCHEMA)
                db.execute("BEGIN IMMEDIATE" if write else "BEGIN")
                with db:
                    yield db
        except sqlite3.Error as exc:
            raise Problem("无法访问公开行情缓存，请检查磁盘空间或重新同步") from exc

    @staticmethod
    def _meta(db):
        return (
            {
                k: json.loads(v)
                for k, v in db.execute("SELECT k,value FROM meta WHERE k!='multiples'")
            }
            if db
            else {}
        )

    @staticmethod
    def _values(db):
        row = db.execute("SELECT value FROM meta WHERE k='multiples'").fetchone() if db else None
        return json.loads(row[0]) if row else {}

    def save_values(self, update):
        accepted = 0
        with self.db(write=True) as db:
            current = self._values(db)
            for code, record in update.items():
                if (
                    record["indexCode"] != code
                    or record["valueBasis"] not in valuation.BASIS.values()
                ):
                    raise Problem("指数估值与标的或来源不符")
                previous = current.get(code)
                if previous and (
                    record["valueDay"] < previous["valueDay"]
                    or any(
                        k in previous and k not in record
                        for k in ("indexPE", "indexPB", "indexYield")
                    )
                ):
                    continue
                current[code] = record
                accepted += 1
            if accepted:
                self._mark(db, "valuation", {"multiples": current})
        return accepted

    def state(self):
        with self.db() as db:
            return self._meta(db)

    def verify(self):
        """Audit an offline snapshot without opening the ledger or contacting a vendor."""
        summary = {kind: Counter() for kind in ("etf", "stock")}
        with self.db() as db:
            if not db:
                raise Problem("尚未建立全市场筛选库")
            if (
                db.execute("PRAGMA integrity_check").fetchone()[0] != "ok"
                or db.execute("PRAGMA foreign_key_check").fetchone()
            ):
                raise Problem("公开库完整性校验失败")
            counts = Counter()
            query = """SELECT security.*,chart.series FROM security LEFT JOIN chart USING(symbol)"""
            for row in db.execute(query):
                symbol = row["symbol"]
                try:
                    item = self._entries([row])[0]
                    counts[item["board"]] += 1
                    n = summary[item["kind"]]
                    n["listed"] += 1
                    n["quotes"] += int("price" in item)
                    if not row["series"] and not row["stats"]:
                        continue
                    tape = unpack(row["series"])
                    bars = tape["rows"]
                    if (
                        tape["symbol"] != symbol
                        or len(bars) != item["count"]
                        or bars[0][0] != item["start"]
                        or bars[-1][0] != item["end"]
                        or item["start"] < item["listed"]
                    ):
                        raise ValueError
                    last = ""
                    for day, op, cl, hi, lo, vol, adj, nav in bars:
                        if (
                            day <= last
                            or not 0 < lo <= min(op, cl) <= max(op, cl) <= hi
                            or vol <= 0
                            or (adj is not None and adj <= 0)
                            or (nav is not None and nav <= 0)
                        ):
                            raise ValueError
                        last = day
                    screen_series.cross_check(bars, item)
                    if item.get("blockVolume") and (
                        item["volume"] != item["auctionVolume"] + item["blockVolume"]
                        or abs(item["amount"] - item["auctionAmount"] - item["blockAmount"]) > 0.01
                        or (item["end"] == item["at"][:10] and bars[-1][5] != item["auctionVolume"])
                    ):
                        raise ValueError
                    computed = screen_series.price_stats(bars) | screen_series.paired_stats(bars)
                    if any(item.get(k) != v for k, v in computed.items()):
                        raise ValueError
                    n["charts"] += 1
                    n["daily_rows"] += len(bars)
                    n["adjusted"] += int("spark" in computed)
                    n["pending"] += int(bool(item.get("pendingChecks")))
                    if item["kind"] == "etf":
                        n["paired_nav"] += int("pairDay" in computed)
                except (
                    ValueError,
                    TypeError,
                    KeyError,
                    IndexError,
                    ArithmeticError,
                    zlib.error,
                ) as exc:
                    raise Problem(f"{symbol} 的公开数据未通过复算") from exc
            if not counts or counts != self._meta(db).get("counts"):
                raise Problem("本机名单数量与目录记录不一致")
            summary["stock"]["reports"] = db.execute("SELECT count(*) FROM financial").fetchone()[0]
            return summary

    def symbols(self):
        with self.db() as db:
            return (
                {s: json.loads(v) for s, v in db.execute("SELECT symbol,base FROM security")}
                if db
                else {}
            )

    def update_directory(self, listings, kind=None):
        """Replace only the validated boards. Other markets keep their quotes and history."""
        with self.db(write=True) as db:
            meta = self._meta(db)
            prior = meta.get("counts", {})
            counts = exchange.validate_directory(listings, prior, kind)
            if kind:
                counts = prior | counts
            incoming = {row["symbol"]: row for row in listings}
            for symbol, asset, base in db.execute(
                "SELECT symbol,kind,base FROM security"
            ).fetchall():
                if kind and asset != kind:
                    if symbol in incoming:
                        raise Problem("证券代码与其他市场重复，已保留原资料")
                    continue
                item = incoming.get(symbol)
                if (
                    not item
                    or item["kind"] != asset
                    or json.loads(base)["listed"] != item["listed"]
                ):
                    db.execute("DELETE FROM security WHERE symbol=?", (symbol,))
            db.executemany(
                """INSERT INTO security(symbol,kind,base) VALUES (?,?,?)
                ON CONFLICT(symbol) DO UPDATE SET kind=excluded.kind,base=excluded.base""",
                [(r["symbol"], r["kind"], dump(r)) for r in listings],
            )
            self._mark(db, f"directory:{kind}" if kind else "directory", {"counts": counts})
            if not kind:
                db.execute("DELETE FROM meta WHERE k IN ('directory:etf','directory:stock')")
        return counts

    @staticmethod
    def _mark(db, key, extra=None):
        values = {key: now(), **(extra or {})}
        db.executemany(
            "INSERT OR REPLACE INTO meta(k,value) VALUES (?,?)",
            [(k, dump(v)) for k, v in values.items()],
        )

    def save_batch(self, key, updates, *, kind=None):
        field = {"quote": "at", "report": "period", "profile": "fetched"}[key]
        accepted = []
        identical = 0
        with self.db(write=True) as db:
            query = f"SELECT symbol,{key} FROM security"
            args = ()
            if 0 < len(updates) <= 200:
                args = tuple(updates)
                query += " WHERE symbol IN (" + ",".join("?" * len(args)) + ")"
            old = {s: (json.loads(x) if x else {}) for s, x in db.execute(query, args)}
            for symbol, entry in updates.items():
                if symbol not in old:
                    raise Unavailable("该标的不在交易所目录中")
                prior = old[symbol]
                if prior:
                    if (
                        key == "quote"
                        and prior.get("blockVolume")
                        and not entry.get("blockVolume")
                        and entry["at"][:10] == prior["at"][:10]
                        and (entry.get("amountIssue") or entry.get("amount") == prior.get("amount"))
                    ):
                        continue
                    if entry[field] < prior[field]:
                        if key == "quote" and (merged := enrich_close(prior, entry)):
                            accepted.append((dump(merged), symbol))
                            continue
                        if (
                            key == "quote"
                            and entry["at"][:10] == prior["at"][:10]
                            and entry["at"][11:16] >= "15:00"
                            and all(
                                entry.get(k) == prior.get(k)
                                for k in (
                                    "price",
                                    "open",
                                    "high",
                                    "low",
                                    "previous",
                                    "volume",
                                    "amount",
                                )
                            )
                        ):
                            identical += 1
                        continue
                    if (
                        key == "report"
                        and entry["period"] == prior["period"]
                        and entry["published"] < prior["published"]
                    ):
                        continue
                    if key == "profile" and any(
                        prior.get(k) is not None and entry.get(k) is None
                        for k in ("fee", "custody", "size_day")
                    ):
                        continue
                if key == "profile" and entry["symbol"] != symbol:
                    raise Problem("基金概况与代码不符")
                accepted.append((dump(entry), symbol))
            if accepted:
                db.executemany(f"UPDATE security SET {key}=? WHERE symbol=?", accepted)
                if key == "report":
                    self._financials(db, accepted)
                self._mark(db, f"{key}:{kind}" if kind else key)
                if key == "quote" and not kind:
                    db.execute("DELETE FROM meta WHERE k IN ('quote:etf','quote:stock')")
        return len(accepted) + identical

    @staticmethod
    def _financials(db, records):
        db.executemany(
            """INSERT INTO financial(symbol,period,published,record)
            VALUES(?,?,?,?) ON CONFLICT(symbol,period) DO UPDATE
            SET record=excluded.record,published=excluded.published
            WHERE excluded.published>=financial.published""",
            [
                (s, info["period"], info["published"], raw)
                for raw, s in records
                for info in (json.loads(raw),)
            ],
        )

    def save_quarter(self, period, updates):
        with self.db(write=True) as db:
            stock = {r[0] for r in db.execute("SELECT symbol FROM security WHERE kind='stock'")}
            if not updates or any(
                s not in stock or r["period"] != period for s, r in updates.items()
            ):
                raise Problem("财报代码或季度不一致")
            meta = self._meta(db).get("periods", {})
            if len(updates) < meta.get(period, {}).get("count", 0) * 0.9:
                raise Problem("报告期记录异常缩短，已保留原资料")
            self._financials(db, [(dump(r), s) for s, r in updates.items()])
            meta[period] = {"count": len(updates), "read": now()}
            self._mark(db, "quarters", {"periods": meta})
        return len(updates)

    def _entries(self, rows, multiples=None):
        result = []
        labels = {}
        for r in rows:
            item = json.loads(r["base"])
            if r["symbol"] != item["symbol"] or r["kind"] != item["kind"]:
                raise Problem("本机证券目录校验失败")
            if (
                item["kind"] == "etf"
                and item["board"] == "沪市 ETF"
                and item["rawIndex"]
                and item["rawTracker"]
            ):
                labels[item["rawIndex"]] = item["rawTracker"]
            for name in ("profile", "quote", "report"):
                if r[name]:
                    item[name] = json.loads(r[name])
            if r["stats"]:
                item.update(json.loads(r["stats"]))
            result.append(item)
        for r in result:
            decorate(r, labels)
            if multiples and r.get("indexCode") in multiples:
                r.update(multiples[r["indexCode"]])
        return result

    def board(self, kind):
        with self.db() as db:
            rows = (
                db.execute(
                    "SELECT * FROM security WHERE kind=? ORDER BY symbol", (kind,)
                ).fetchall()
                if db
                else []
            )
            meta = self._meta(db)
            # Keep the all-market timestamp separate from a scoped refresh.
            for key in ("directory", "quote"):
                meta[f"{key}ForKind"] = meta.get(f"{key}:{kind}", meta.get(key))
            multiples = self._values(db) if kind == "etf" else {}
        return {
            "items": self._entries(rows, multiples),
            "meta": meta,
            "sources": exchange.SOURCES | (valuation.SOURCES if kind == "etf" else {}),
            "day": today().isoformat(),
        }

    def find(self, symbol):
        with self.db() as db:
            row = (
                db.execute("SELECT * FROM security WHERE symbol=?", (symbol,)).fetchone()
                if db
                else None
            )
        if not row:
            raise Problem("本机目录中没有这个交易所代码")
        return self._entries([row])[0]

    def exists(self, symbol):
        with self.db() as db:
            return bool(
                db and db.execute("SELECT 1 FROM security WHERE symbol=?", (symbol,)).fetchone()
            )

    def details(self, symbol):
        with self.db() as db:
            row = (
                db.execute(
                    """SELECT security.*,chart.series FROM security
                LEFT JOIN chart USING(symbol) WHERE security.symbol=?""",
                    (symbol,),
                ).fetchone()
                if db
                else None
            )
            multiples = self._values(db) if row and row["kind"] == "etf" else {}
            reports = []
            if (
                row
                and row["kind"] == "stock"
                and db.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='financial'"
                ).fetchone()
            ):
                reports = [
                    json.loads(r[0])
                    for r in db.execute(
                        "SELECT record FROM financial WHERE symbol=? ORDER BY period DESC LIMIT 17",
                        (symbol,),
                    )
                ]
            if not reports and row and row["report"]:
                reports = [json.loads(row["report"])]
        if not row:
            raise Problem("请先更新全市场目录")
        current = self._entries([row], multiples)[0]
        chart = unpack(row["series"]) if row["series"] else None
        if chart and (chart["symbol"] != symbol or chart["rows"][-1][0] != current["end"]):
            raise Problem("图表数据与标的或日期不一致")
        citations = screen_series.sources(current)
        if current.get("valueBasis"):
            citations["指数估值 · " + current["valueBasis"]] = valuation.citation(current)
        return {"item": current, "chart": chart, "sources": citations, "reports": reports}

    def tapes(self, symbols):
        """One SQLite snapshot for the candidates and all fixed portfolio positions."""
        with self.db() as db:
            if not db:
                raise Problem("请先同步 ETF 名单")
            rows = db.execute(
                f"""SELECT security.*,chart.series FROM security
                LEFT JOIN chart USING(symbol) WHERE kind='etf' AND symbol IN
                ({",".join("?" * len(symbols))})""",
                tuple(symbols),
            ).fetchall()
        if len(rows) != len(symbols):
            raise Problem("换标试算仅支持当前在市 ETF")
        return {
            r["symbol"]: (info, unpack(r["series"]) if r["series"] else None)
            for r, info in zip(rows, self._entries(rows), strict=True)
        }

    def save_charts(self, batch):
        values = []
        for stats, chart in batch:
            if (
                not chart["rows"]
                or chart["rows"][-1][0] != stats["end"]
                or len(chart["rows"]) != stats["count"]
            ):
                raise Problem("行情摘要与图表不一致")
            values.append((chart["symbol"], stats, zlib.compress(dump(chart).encode(), 4)))
        with self.db(write=True) as db:
            for symbol, stats, blob in values:
                row = db.execute("SELECT stats FROM security WHERE symbol=?", (symbol,)).fetchone()
                if not row:
                    raise Problem("标的不在交易所名单中")
                if row[0]:
                    last = json.loads(row[0])
                    if (
                        stats["end"] < last["end"]
                        or stats.get("navDay", "") < last.get("navDay", "")
                        or stats["count"] < min(last["count"] * 0.95, 1250)
                        or (last.get("spark") and not stats.get("spark"))
                        or (stats.get("returnIssue") and not last.get("returnIssue"))
                    ):
                        raise Unavailable(f"{symbol} 日线或净值不完整，已保留旧数据")
                db.execute("UPDATE security SET stats=? WHERE symbol=?", (dump(stats), symbol))
                db.execute(
                    "INSERT OR REPLACE INTO chart(symbol,series) VALUES (?,?)", (symbol, blob)
                )
            if values:
                self._mark(db, "chart")

    def advance(self, dates, units, tick, *, kind=None):
        # Only decompress records that can actually receive a newer close or NAV.
        at = now()
        with self.db() as db:
            items = db.execute(
                """SELECT symbol,base,quote,stats FROM security
                WHERE stats IS NOT NULL AND quote IS NOT NULL AND (? IS NULL OR kind=?)""",
                (kind, kind),
            ).fetchall()
        need = []
        for key, base, quote, raw in items:
            stats = json.loads(raw)
            latest = units.get(key[:6], {})
            if (dates and dates[0] == stats["end"]) or (
                stats.get("navDay") and max(latest, default="") > stats["navDay"]
            ):
                need.append((key, json.loads(base) | json.loads(quote) | stats, stats, latest))
        saved = 0
        for i in range(0, len(need), 50):
            tick(i, len(need))
            updates = []
            block = need[i : i + 50]
            with self.db() as db:
                for key, item, summary, nav in block:
                    value = db.execute("SELECT series FROM chart WHERE symbol=?", (key,)).fetchone()
                    if not value:
                        continue
                    chart = unpack(value[0])
                    if chart["symbol"] != key:
                        raise Problem("图表代码不符")
                    extra = screen_series.extend(item, chart, dates, nav, at)
                    if extra:
                        updates.append((summary | extra, chart))
            if updates:
                self.save_charts(updates)
                saved += len(updates)
        return saved

    def prepare(self, symbol, book):
        """Copy a selected research tape to the detailed ETF store, never into ledger prices."""
        response = self.details(symbol)
        info, chart = response["item"], response["chart"]
        if info["kind"] != "etf" or info.get("cash"):
            raise Problem("目前策略回测仅支持非货币类场内 ETF")
        try:
            meta = book.prices.get(symbol)[1]
        except Problem:
            meta = None
        if not meta or (chart and info["end"] > meta["end"].isoformat()):
            if not chart:
                raise Problem("缺少日线，请先补齐所选历史资料")
            book.prices.save(screen_series.to_series(chart, info))
        with self.db() as db:
            value = db.execute("SELECT profile FROM security WHERE symbol=?", (symbol,)).fetchone()[
                0
            ]
        if value:
            profile = funds.Profile.model_validate_json(value)
            old = book.cached("profile", symbol, [])
            if not old or profile.fetched > old.fetched:
                book.save("profile", symbol, profile)
        if chart and info.get("pairDay"):
            # The screening tape can be shorter than the detailed NAV history.
            previous = book.cached("nav", symbol, [])
            newer = not previous or (
                datetime.fromisoformat(info["navRead"]) >= previous.fetched
                and info["pairDay"] > previous.values[-1].day.isoformat()
            )
            if newer:
                merged = {p.day: p for p in previous.values} if previous else {}
                for row in chart["rows"]:
                    if row[7]:
                        p = funds.Observation(day=row[0], value=row[7])
                        merged[p.day] = p
                if merged:
                    book.save(
                        "nav",
                        symbol,
                        funds.NetWorth(
                            symbol=symbol,
                            values=[merged[k] for k in sorted(merged)],
                            unpaired=previous.unpaired if previous else [],
                            fetched=info["navRead"],
                        ),
                    )
        if info.get("traded") and info.get("volume"):
            old = book.cached("quote", symbol, [])
            if not old or old.at < datetime.fromisoformat(info["at"]):
                q = funds.Snapshot(
                    symbol=symbol,
                    **{
                        k: info[k]
                        for k in ("at", "price", "previous", "open", "low", "high", "amount")
                    },
                    lots=info["volume"] // 100,
                    iopv=info.get("iopv"),
                    fetched=info["quoteRead"],
                )
                book.save("quote", symbol, q)
