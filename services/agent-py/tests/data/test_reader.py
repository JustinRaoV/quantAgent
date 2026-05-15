"""Tests for the DuckDB read interface used by agents.

These tests seed an in-memory DuckDB with fixture rows and exercise each of
the four reader functions. The point-in-time test (``get_financials_pit``)
is the load-bearing one — it guards against backtest leakage where a report
with ``report_period`` on or before ``as_of`` but ``announce_date`` after
``as_of`` would be illegally visible.
"""
from datetime import date, datetime

import duckdb
import pandas as pd

from app.data.reader import (
    get_financials_pit,
    get_news,
    get_quotes,
    get_universe,
)
from app.data.sync import migrate


def test_get_universe_filters_by_listing_dates():
    """Only symbols listed-and-not-delisted as of the query date are returned."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    # pre-listed: list_date in the future relative to as_of
    # active: listed long ago, no delist
    # delisted: delist_date already past relative to as_of
    conn.execute(
        "INSERT INTO universe VALUES "
        "('300999.SZ', '未来公司', 'SZ', '科技', '2030-01-01', NULL),"
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL),"
        "('000001.SZ', '退市公司', 'SZ', '其他', '2000-01-01', '2020-06-01')"
    )

    symbols = get_universe(conn, "2024-01-01")

    assert symbols == ["600519.SH"]


def test_get_quotes_filters_by_symbol_and_range():
    """get_quotes returns rows matching symbol + date window, ordered by date."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    rows = [
        ("600519.SH", date(2024, 1, 2), 100.0, 105.0, 99.0, 103.0, 1000, 103000.0, 1.0),
        ("600519.SH", date(2024, 1, 3), 103.0, 108.0, 102.0, 107.0, 1100, 117700.0, 1.0),
        ("600519.SH", date(2024, 1, 4), 107.0, 110.0, 106.0, 109.0, 1200, 130800.0, 1.0),
        ("600519.SH", date(2024, 1, 5), 109.0, 112.0, 108.0, 111.0, 1300, 144300.0, 1.0),
        ("600519.SH", date(2024, 1, 8), 111.0, 115.0, 110.0, 114.0, 1400, 159600.0, 1.0),
    ]
    conn.executemany(
        "INSERT INTO daily_quotes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        rows,
    )

    df = get_quotes(conn, "600519.SH", "2024-01-03", "2024-01-05")

    assert isinstance(df, pd.DataFrame)
    assert len(df) == 3
    # DuckDB's fetchdf() exposes DATE columns as pandas Timestamps; compare
    # via the dt.date accessor so the assertion reads like an integration check.
    assert list(df["date"].dt.date) == [date(2024, 1, 3), date(2024, 1, 4), date(2024, 1, 5)]
    assert list(df["close"]) == [107.0, 109.0, 111.0]


def test_get_financials_pit_returns_latest_eligible():
    """Latest report with announce_date <= as_of wins, regardless of report_period.

    Critical: a report whose ``report_period`` is on/before ``as_of`` but whose
    ``announce_date`` is after ``as_of`` MUST NOT leak — that's the whole point
    of PIT querying.
    """
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.executemany(
        "INSERT INTO financials VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
            # report_period      announce_date    revenue     net_profit  ...
            ("600519.SH", date(2023, 9, 30), date(2023, 10, 30), 1.0e10, 5.0e9, 6.0e9, 1.0e11, 8.0e10, 2.0e10),
            ("600519.SH", date(2023, 12, 31), date(2024, 3, 30), 1.5e11, 7.5e10, 9.0e10, 2.4e11, 1.9e11, 5.0e10),
            # leakage trap: report_period 2024-03-31 <= as_of 2024-04-15, but
            # announce_date 2024-04-30 is AFTER as_of, so it must be excluded.
            ("600519.SH", date(2024, 3, 31), date(2024, 4, 30), 4.6e10, 2.4e10, 3.0e10, 2.5e11, 2.0e11, 5.0e10),
        ],
    )

    result = get_financials_pit(conn, "600519.SH", "2024-04-15")

    assert result is not None
    # the 2023-12-31 / 2024-03-30 report is the only one with announce_date <= 2024-04-15.
    # DuckDB's fetchdf() yields pandas Timestamps for DATE columns, so compare via Timestamp.
    assert result["report_period"] == pd.Timestamp("2023-12-31")
    assert result["announce_date"] == pd.Timestamp("2024-03-30")
    assert result["net_profit"] == 7.5e10

    # No report at all before this date
    none_result = get_financials_pit(conn, "600519.SH", "2020-01-01")
    assert none_result is None


def test_get_news_filters_by_window():
    """get_news returns rows in the time window, ordered newest-first."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    rows = [
        ("n1", "600519.SH", datetime(2024, 1, 1, 9, 0), "src", "early", "a", "u", datetime(2024, 1, 1, 10, 0)),
        ("n2", "600519.SH", datetime(2024, 1, 5, 12, 0), "src", "mid-1", "a", "u", datetime(2024, 1, 5, 13, 0)),
        ("n3", "600519.SH", datetime(2024, 1, 6, 15, 0), "src", "mid-2", "a", "u", datetime(2024, 1, 6, 16, 0)),
        ("n4", "600519.SH", datetime(2024, 2, 1, 8, 0), "src", "late", "a", "u", datetime(2024, 2, 1, 9, 0)),
    ]
    conn.executemany(
        "INSERT INTO news VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        rows,
    )

    items = get_news(conn, "600519.SH", "2024-01-04", "2024-01-31")

    assert len(items) == 2
    assert [i["news_id"] for i in items] == ["n3", "n2"]  # newest first
    assert items[0]["title"] == "mid-2"
