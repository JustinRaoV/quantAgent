"""akshare ingestion for ``news``.

Pulls per-ticker news headlines from ``ak.stock_news_em``, dedupes via a
deterministic ``news_id`` (sha256 of title + url + publish ts), and inserts
into the ``news`` table.

DuckDB note: ``INSERT ... SELECT * FROM df`` works because the Python driver's
replacement scanner picks up local DataFrames named in the SQL. Same pattern
as :mod:`app.data.akshare_quotes`.
"""
from __future__ import annotations

import hashlib
from datetime import timedelta

import akshare as ak
import duckdb
import pandas as pd

# Final column order — matches schema.sql news definition.
_COLUMNS = [
    "news_id",
    "symbol",
    "publish_ts",
    "source",
    "title",
    "abstract",
    "url",
    "fetched_ts",
]

_RENAME = {
    "新闻标题": "title",
    "新闻内容": "abstract",
    "发布时间": "publish_ts",
    "文章来源": "source",
    "新闻链接": "url",
}

# Window of news to retain on each pull.
_LOOKBACK_DAYS = 30
# sha256 hex digest is 64 chars; first 32 is plenty for collision-free dedup
# at our scale (~5500 tickers × ~100 articles/mo = 550k rows/mo).
_NEWS_ID_CHARS = 32


def _make_news_id(title: str, url: str, publish_ts: pd.Timestamp) -> str:
    """Stable id keyed on (title, url, publish_ts.isoformat())."""
    payload = f"{title}|{url}|{publish_ts.isoformat()}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()[:_NEWS_ID_CHARS]


def fetch_one_symbol(code: str, market_suffix: str) -> pd.DataFrame:
    """Fetch one symbol's recent news (last 30 days).

    Returns
    -------
    DataFrame with the canonical column order. Empty rows in the lookback
    window are dropped. Each row gets a deterministic ``news_id``, the
    canonical ``symbol``, and ``fetched_ts = utcnow()``.
    """
    raw = ak.stock_news_em(symbol=code)
    if raw is None or raw.empty:
        return pd.DataFrame(columns=_COLUMNS)
    raw = raw.rename(columns=_RENAME)
    raw["publish_ts"] = pd.to_datetime(raw["publish_ts"])
    cutoff = pd.Timestamp.now() - timedelta(days=_LOOKBACK_DAYS)
    raw = raw[raw["publish_ts"] >= cutoff].copy()
    if raw.empty:
        return pd.DataFrame(columns=_COLUMNS)
    raw["symbol"] = f"{code}.{market_suffix}"
    raw["fetched_ts"] = pd.Timestamp.now("UTC")
    raw["news_id"] = [
        _make_news_id(t, u, ts)
        for t, u, ts in zip(raw["title"], raw["url"], raw["publish_ts"])
    ]
    return raw.reindex(columns=_COLUMNS)


def sync_news(
    conn: duckdb.DuckDBPyConnection, watchlist_only: bool = False
) -> None:
    """Pull news for every active universe symbol (or the watchlist subset).

    When ``watchlist_only`` is True, only symbols that appear in ``decisions``
    are queried. (Holdings will be added to the watchlist union once the
    holdings table exists — Phase 1 only has decisions.)

    Uses ``INSERT OR IGNORE`` so the ``news_id`` PK enforces dedup naturally
    across reruns and across overlapping fetches.
    """
    if watchlist_only:
        rows = conn.execute(
            "SELECT DISTINCT d.symbol FROM decisions d "
            "JOIN universe u ON d.symbol = u.symbol "
            "WHERE u.delist_date IS NULL"
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT symbol FROM universe WHERE delist_date IS NULL"
        ).fetchall()
    for (sym,) in rows:
        code, mkt = sym.split(".")
        df = fetch_one_symbol(code, mkt)  # noqa: F841 — used by DuckDB scanner
        if df.empty:
            continue
        conn.execute("INSERT OR IGNORE INTO news SELECT * FROM df")
