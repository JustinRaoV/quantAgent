"""Tests for akshare news ingestion.

Per stage-3 idiom: NEVER call live akshare. Patch ``akshare.stock_news_em``
with fixture DataFrames mimicking the column names akshare returns.
"""
from datetime import datetime, timedelta
from unittest.mock import patch

import duckdb
import pandas as pd

from app.data.akshare_news import sync_news
from app.data.sync import migrate


def _fake_akshare_df(n: int = 5, base_ts: datetime | None = None) -> pd.DataFrame:
    """Mimic ``ak.stock_news_em`` raw output (Chinese column headers)."""
    base = base_ts or (datetime.now() - timedelta(days=1))
    return pd.DataFrame(
        {
            "关键词": [f"kw{i}" for i in range(n)],
            "新闻标题": [f"title-{i}" for i in range(n)],
            "新闻内容": [f"abstract-{i}" for i in range(n)],
            "发布时间": [
                (base - timedelta(hours=i)).strftime("%Y-%m-%d %H:%M:%S")
                for i in range(n)
            ],
            "文章来源": [f"source-{i}" for i in range(n)],
            "新闻链接": [f"https://example.com/{i}" for i in range(n)],
        }
    )


def test_sync_news_inserts_rows():
    """sync_news pulls each active universe symbol's news and inserts."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df(n=5)

    with patch("akshare.stock_news_em", return_value=fake) as m:
        sync_news(conn)

    assert m.call_count == 1
    n = conn.execute("SELECT COUNT(*) FROM news").fetchone()[0]
    assert n == 5
    # symbol stamped on every row
    syms = conn.execute("SELECT DISTINCT symbol FROM news").fetchall()
    assert syms == [("600519.SH",)]


def test_sync_news_dedups_by_news_id():
    """Same news fetched twice → only one row (PK ignore semantics)."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df(n=3)

    with patch("akshare.stock_news_em", return_value=fake):
        sync_news(conn)
        sync_news(conn)  # second pass — no new rows

    n = conn.execute("SELECT COUNT(*) FROM news").fetchone()[0]
    assert n == 3


def test_sync_news_watchlist_only_filters():
    """watchlist_only=True restricts to symbols present in decisions."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    # Two symbols in universe, only one in decisions
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL),"
        "('000001.SZ', '平安银行', 'SZ', '银行', '1991-04-03', NULL)"
    )
    conn.execute(
        "INSERT INTO decisions (decision_id, decision_ts, cycle_id, symbol, "
        "action, prompt_version) VALUES "
        "('d1', NOW(), 'c1', '600519.SH', 'BUY', 'v1')"
    )
    fake = _fake_akshare_df(n=2)

    with patch("akshare.stock_news_em", return_value=fake) as m:
        sync_news(conn, watchlist_only=True)

    # Only 600519.SH should have been fetched
    assert m.call_count == 1
    syms = conn.execute("SELECT DISTINCT symbol FROM news").fetchall()
    assert syms == [("600519.SH",)]
