"""Tests for akshare quarterly financials ingestion.

Per stage-3 idiom: NEVER call live akshare. Patch ``akshare.stock_financial_em``
with fixture DataFrames that mimic the column names akshare actually returns
(Chinese headers).
"""
from unittest.mock import patch

import duckdb
import pandas as pd

from app.data.akshare_financials import sync_financials
from app.data.sync import migrate


def _fake_akshare_df() -> pd.DataFrame:
    """Mimic ``ak.stock_financial_em`` raw output (Chinese column headers)."""
    return pd.DataFrame(
        {
            "报告期": ["2024-03-31", "2023-12-31"],
            "公告日期": ["2024-04-30", "2024-03-30"],
            "营业总收入": [4.6e10, 1.5e11],
            "净利润": [2.4e10, 7.5e10],
            "经营性现金流量净额": [3.0e10, 9.0e10],
            "资产总计": [2.5e11, 2.4e11],
            "所有者权益(或股东权益)合计": [2.0e11, 1.9e11],
            "负债合计": [5.0e10, 5.0e10],
        }
    )


def test_sync_financials_inserts_rows():
    """sync_financials pulls each active universe symbol's reports and inserts."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df()

    # ``create=True`` because the exact attribute name varies by akshare
    # release; we mock the symbol our module imports.
    with patch("akshare.stock_financial_em", return_value=fake, create=True) as m:
        sync_financials(conn, "2024-01-01")

    assert m.call_count == 1
    # both reports announce on/after 2024-01-01
    rows = conn.execute(
        "SELECT symbol, report_period, announce_date, net_profit "
        "FROM financials ORDER BY report_period"
    ).fetchall()
    assert len(rows) == 2
    assert rows[0][0] == "600519.SH"
    # announce_date preserved as a date (DuckDB returns datetime.date)
    import datetime as _dt

    assert isinstance(rows[0][2], (_dt.date, _dt.datetime))
    # 2024-03-31 report
    assert rows[1][1].isoformat().startswith("2024-03-31")
    assert rows[1][3] == 2.4e10


def test_sync_financials_filters_by_since():
    """Reports with announce_date earlier than ``since`` are dropped."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df()

    # ``create=True`` because the exact attribute name varies by akshare
    # release; we mock the symbol our module imports.
    with patch("akshare.stock_financial_em", return_value=fake, create=True):
        # since after the 2024-03-30 announce of Q4 2023 — only Q1 2024 lands
        sync_financials(conn, "2024-04-01")

    rows = conn.execute(
        "SELECT report_period FROM financials"
    ).fetchall()
    assert len(rows) == 1
    assert rows[0][0].isoformat().startswith("2024-03-31")
