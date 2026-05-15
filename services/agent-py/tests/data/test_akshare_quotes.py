"""Tests for akshare daily_quotes ingestion.

Per stage-3 idiom: NEVER call live akshare. Patch ``akshare.stock_zh_a_hist``
with fixture DataFrames that mimic the column names akshare actually returns
(Chinese headers).
"""
from datetime import date, timedelta
from unittest.mock import patch

import duckdb
import pandas as pd

from app.data.akshare_quotes import (
    fetch_one_symbol,
    sync_full,
    sync_incremental,
)
from app.data.sync import migrate


def _fake_akshare_df() -> pd.DataFrame:
    """Mimic ``ak.stock_zh_a_hist`` raw output (Chinese column headers)."""
    return pd.DataFrame(
        {
            "日期": ["2024-01-02"],
            "开盘": [100.0],
            "最高": [105.0],
            "最低": [99.0],
            "收盘": [103.0],
            "成交量": [1000],
            "成交额": [103000.0],
        }
    )


def test_fetch_one_symbol_shape():
    """fetch_one_symbol normalizes columns and stamps symbol/adj_factor."""
    fake = _fake_akshare_df()
    with patch("akshare.stock_zh_a_hist", return_value=fake):
        df = fetch_one_symbol("600519", "SH", "2024-01-01")

    assert list(df.columns) == [
        "symbol",
        "date",
        "open",
        "high",
        "low",
        "close",
        "volume",
        "amount",
        "adj_factor",
    ]
    assert df.iloc[0]["symbol"] == "600519.SH"
    assert df.iloc[0]["adj_factor"] == 1.0
    # date column must be datetime, not string — DuckDB needs a real DATE.
    assert pd.api.types.is_datetime64_any_dtype(df["date"])


def test_sync_full_populates_table():
    """sync_full pulls every active universe symbol and inserts."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df()

    with patch("akshare.stock_zh_a_hist", return_value=fake) as m:
        sync_full(conn, "2024-01-01")

    assert m.call_count == 1
    n = conn.execute("SELECT COUNT(*) FROM daily_quotes").fetchone()[0]
    assert n == 1
    row = conn.execute(
        "SELECT symbol, open, close FROM daily_quotes"
    ).fetchone()
    assert row[0] == "600519.SH"
    assert row[1] == 100.0
    assert row[2] == 103.0


def test_sync_incremental_skips_when_up_to_date():
    """When a symbol's last quote is yesterday or today, no fetch happens."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    today = date.today()
    conn.execute(
        "INSERT INTO daily_quotes VALUES "
        "('600519.SH', ?, 100.0, 105.0, 99.0, 103.0, 1000, 103000.0, 1.0)",
        [today],
    )

    with patch("akshare.stock_zh_a_hist") as m:
        sync_incremental(conn)

    assert m.call_count == 0, "should not fetch when already up-to-date"


def test_sync_incremental_fetches_from_day_after_last():
    """When the latest stored date is older than yesterday, fetch resumes."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    old_date = date.today() - timedelta(days=10)
    conn.execute(
        "INSERT INTO daily_quotes VALUES "
        "('600519.SH', ?, 100.0, 105.0, 99.0, 103.0, 1000, 103000.0, 1.0)",
        [old_date],
    )

    fake = _fake_akshare_df()
    # mutate the date so it doesn't collide with the seed row's PK
    fake["日期"] = [(old_date + timedelta(days=1)).isoformat()]

    with patch("akshare.stock_zh_a_hist", return_value=fake) as m:
        sync_incremental(conn)

    assert m.call_count == 1
    expected_start = (old_date + timedelta(days=1)).strftime("%Y%m%d")
    assert m.call_args.kwargs["start_date"] == expected_start
    n = conn.execute("SELECT COUNT(*) FROM daily_quotes").fetchone()[0]
    assert n == 2
