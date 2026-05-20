"""Tests for akshare quarterly financials ingestion.

Per stage-3 idiom: NEVER call live akshare. Patch ``akshare.stock_financial_abstract``
with fixture DataFrames mimicking the wide abstract format (one row per
indicator, one column per quarter as ``YYYYMMDD`` strings).
"""
import datetime as _dt
from unittest.mock import patch

import duckdb
import pandas as pd

from app.data.akshare_financials import sync_financials
from app.data.sync import migrate


def _fake_akshare_df() -> pd.DataFrame:
    """Mimic ``ak.stock_financial_abstract`` (wide: indicator × quarter).

    Two quarters of data for the [常用指标] group only — the implementation
    filters on 选项 so we don't bother synthesizing the other groups.

    Derivation math (asserted in dedicated test below):
      total_equity = 2.0e11, 资产负债率 = 0.2
        → total_assets = 2.0e11 / 0.8 = 2.5e11
        → total_liab   = 2.5e11 * 0.2 = 5.0e10
      total_equity = 1.9e11, 资产负债率 = 0.208333..
        → total_assets = 2.4e11, total_liab = 5.0e10
    """
    return pd.DataFrame(
        {
            "选项":  ["常用指标"] * 5,
            "指标":  ["净利润", "营业总收入", "经营现金流量净额",
                     "股东权益合计(净资产)", "资产负债率"],
            "20240331": [2.4e10, 4.6e10, 3.0e10, 2.0e11, 0.2],
            "20231231": [7.5e10, 1.5e11, 9.0e10, 1.9e11, 0.20833333],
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

    # `create=True` because akshare attribute names drift between releases.
    with patch("akshare.stock_financial_abstract", return_value=fake, create=True) as m:
        sync_financials(conn, "2024-01-01")

    assert m.call_count == 1
    # Both quarters have announce_date = report_period + 45 days, both ≥ 2024-01-01.
    rows = conn.execute(
        "SELECT symbol, report_period, announce_date, net_profit "
        "FROM financials ORDER BY report_period"
    ).fetchall()
    assert len(rows) == 2
    assert rows[0][0] == "600519.SH"
    # report_period stored as DATE
    assert isinstance(rows[0][2], (_dt.date, _dt.datetime))
    assert rows[1][1].isoformat().startswith("2024-03-31")
    assert rows[1][3] == 2.4e10


def test_sync_financials_filters_by_since():
    """Reports with derived announce_date earlier than `since` are dropped."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df()

    # announce dates: 2024-05-15 (Q1 24) and 2024-02-14 (Q4 23) at +45d.
    # since=2024-03-01 keeps only Q1 24.
    with patch("akshare.stock_financial_abstract", return_value=fake, create=True):
        sync_financials(conn, "2024-03-01")

    rows = conn.execute("SELECT report_period FROM financials").fetchall()
    assert len(rows) == 1
    assert rows[0][0].isoformat().startswith("2024-03-31")


def test_sync_financials_derives_total_assets_and_liab():
    """total_assets = 股东权益 / (1 - 资产负债率); total_liab = total_assets * 资产负债率."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df()

    with patch("akshare.stock_financial_abstract", return_value=fake, create=True):
        sync_financials(conn, "2023-01-01")

    rows = conn.execute(
        "SELECT report_period, total_equity, total_assets, total_liab "
        "FROM financials ORDER BY report_period"
    ).fetchall()
    # Q4 23: equity=1.9e11, ratio=0.20833333 → assets≈2.4e11, liab≈5.0e10
    assert rows[0][1] == 1.9e11
    assert abs(rows[0][2] - 2.4e11) < 1e7
    assert abs(rows[0][3] - 5.0e10) < 1e7
    # Q1 24: equity=2.0e11, ratio=0.2 → assets=2.5e11, liab=5.0e10
    assert rows[1][1] == 2.0e11
    assert abs(rows[1][2] - 2.5e11) < 1e6
    assert abs(rows[1][3] - 5.0e10) < 1e6


def test_sync_financials_drops_degenerate_ratio():
    """资产负债率 == 1.0 is degenerate (division by zero); row must be dropped."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    bad = pd.DataFrame(
        {
            "选项":  ["常用指标"] * 5,
            "指标":  ["净利润", "营业总收入", "经营现金流量净额",
                     "股东权益合计(净资产)", "资产负债率"],
            "20240331": [2.4e10, 4.6e10, 3.0e10, 2.0e11, 1.0],
        }
    )
    with patch("akshare.stock_financial_abstract", return_value=bad, create=True):
        sync_financials(conn, "2023-01-01")

    rows = conn.execute("SELECT COUNT(*) FROM financials").fetchone()
    assert rows[0] == 0


def test_sync_financials_drops_negative_equity_firm():
    """资产负债率 > 1.0 means equity < 0 (distressed firm); row must be dropped.

    Out of scope for the Phase 1 fundamental signal — silently emitting
    negative ``total_assets`` from ``equity / (1 - 1.5)`` would surprise
    downstream analysts.
    """
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    bad = pd.DataFrame(
        {
            "选项":  ["常用指标"] * 5,
            "指标":  ["净利润", "营业总收入", "经营现金流量净额",
                     "股东权益合计(净资产)", "资产负债率"],
            "20240331": [-1.0e10, 4.6e10, -2.0e10, -5.0e10, 1.5],
        }
    )
    with patch("akshare.stock_financial_abstract", return_value=bad, create=True):
        sync_financials(conn, "2023-01-01")

    rows = conn.execute("SELECT COUNT(*) FROM financials").fetchone()
    assert rows[0] == 0


def test_sync_financials_dedupes_duplicate_indicator_rows():
    """Sina occasionally returns two rows for the same (指标, quarter) after a restatement.

    Without dedup, ``DataFrame.pivot`` raises ``ValueError: Index contains
    duplicate entries``. We keep the *last* row and emit one row per quarter.
    """
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    # Duplicate the 净利润 row: first value 1.0e10 (stale), second 2.4e10 (restated).
    dup = pd.DataFrame(
        {
            "选项":  ["常用指标"] * 6,
            "指标":  ["净利润", "净利润", "营业总收入", "经营现金流量净额",
                     "股东权益合计(净资产)", "资产负债率"],
            "20240331": [1.0e10, 2.4e10, 4.6e10, 3.0e10, 2.0e11, 0.2],
        }
    )
    with patch("akshare.stock_financial_abstract", return_value=dup, create=True):
        sync_financials(conn, "2023-01-01")

    rows = conn.execute(
        "SELECT report_period, net_profit FROM financials ORDER BY report_period"
    ).fetchall()
    assert len(rows) == 1
    # Kept the *last* duplicate (restated value), not the stale first.
    assert rows[0][1] == 2.4e10
