"""Tests for akshare universe sync.

Per stage-3 idiom: NEVER call live akshare. Patch ``akshare.stock_zh_a_spot_em``
with fixture DataFrames mimicking the column names akshare returns.
"""
from datetime import date
from unittest.mock import patch

import duckdb
import pandas as pd

from app.data.akshare_universe import sync_universe
from app.data.sync import migrate


def _fake_spot_df(codes_names: list[tuple[str, str]]) -> pd.DataFrame:
    """Mimic ``ak.stock_zh_a_spot_em`` output (Chinese column headers).

    Only the two columns we care about — ``代码`` and ``名称`` — are populated;
    the real spot snapshot has ~30 columns of price/volume data we ignore.
    """
    return pd.DataFrame(
        {
            "代码": [c for c, _ in codes_names],
            "名称": [n for _, n in codes_names],
        }
    )


def test_sync_universe_inserts_new_symbols():
    """Empty universe + 3 codes from akshare → 3 inserted with correct suffixes."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    fake = _fake_spot_df(
        [
            ("600519", "贵州茅台"),  # SH main board
            ("000001", "平安银行"),  # SZ main board
            ("688981", "中芯国际"),  # SH STAR (科创板)
        ]
    )

    with patch("akshare.stock_zh_a_spot_em", return_value=fake):
        sync_universe(conn)

    rows = conn.execute(
        "SELECT symbol, name, market FROM universe ORDER BY symbol"
    ).fetchall()
    assert rows == [
        ("000001.SZ", "平安银行", "SZ"),
        ("600519.SH", "贵州茅台", "SH"),
        ("688981.SH", "中芯国际", "SH"),
    ]
    # list_date stamped to today for new IPOs (best-effort)
    list_dates = conn.execute(
        "SELECT list_date FROM universe"
    ).fetchall()
    today = date.today()
    assert all(ld[0] == today for ld in list_dates)


def test_sync_universe_marks_delistings():
    """Symbol present in DB but absent from snapshot → delist_date stamped."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_spot_df([])  # akshare returns nothing — total wipe scenario

    with patch("akshare.stock_zh_a_spot_em", return_value=fake):
        sync_universe(conn)

    row = conn.execute(
        "SELECT symbol, delist_date FROM universe WHERE symbol = '600519.SH'"
    ).fetchone()
    assert row[0] == "600519.SH"
    assert row[1] == date.today()


def test_sync_universe_upsert_does_not_overwrite_list_date():
    """Re-syncing an existing symbol must NOT clobber its original list_date."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2020-01-01', NULL)"
    )
    fake = _fake_spot_df([("600519", "贵州茅台")])

    with patch("akshare.stock_zh_a_spot_em", return_value=fake):
        sync_universe(conn)

    row = conn.execute(
        "SELECT list_date, delist_date FROM universe "
        "WHERE symbol = '600519.SH'"
    ).fetchone()
    assert row[0] == date(2020, 1, 1), "list_date must be preserved"
    assert row[1] is None, "delist_date must remain null for active symbol"
