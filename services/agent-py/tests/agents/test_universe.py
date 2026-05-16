"""Tests for the deterministic universe prefilter.

The prefilter is pure SQL — no LLM, no fixtures from akshare. We seed an
in-memory DuckDB with a mix of symbols (normal, ST-named, recently listed)
plus 90+ days of OHLCV bracketing the as-of window so the liquidity and
momentum CTEs have something to chew on.
"""
from __future__ import annotations

from datetime import date, timedelta

import duckdb

from app.agents.universe import select_universe
from app.data.sync import migrate


def _seed_quotes(
    conn: duckdb.DuckDBPyConnection,
    symbol: str,
    as_of: date,
    days: int = 100,
    base_price: float = 100.0,
    daily_amount: float = 100_000_000.0,
    drift: float = 0.0,
) -> None:
    """Insert ``days`` business-ish daily bars ending on ``as_of``.

    We don't bother with weekends — the SQL only filters by date range, so a
    contiguous span is fine. ``drift`` is applied per day to give each symbol
    a distinct momentum, which the prefilter sorts on.
    """
    rows = []
    for i in range(days):
        d = as_of - timedelta(days=days - 1 - i)
        price = base_price * (1 + drift) ** i
        rows.append(
            (symbol, d, price, price * 1.01, price * 0.99, price, 10_000, daily_amount, 1.0)
        )
    conn.executemany(
        "INSERT INTO daily_quotes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        rows,
    )


def test_select_universe_filters_st_and_recent_listings():
    conn = duckdb.connect(":memory:")
    migrate(conn)
    as_of = date(2024, 6, 30)

    # Mix of symbols:
    # - 5 normal symbols that should pass all filters
    # - 1 ST-named (must be excluded)
    # - 1 退-named (must be excluded)
    # - 1 recently-listed within 1 year (must be excluded)
    # - 1 already-delisted (must be excluded)
    # - 1 illiquid (avg amount below 50M, must be excluded)
    rows = [
        ("600001.SH", "正常一", "SH", "白酒", date(2010, 1, 1), None),
        ("600002.SH", "正常二", "SH", "白酒", date(2010, 1, 1), None),
        ("600003.SH", "正常三", "SH", "白酒", date(2010, 1, 1), None),
        ("600004.SH", "正常四", "SH", "白酒", date(2010, 1, 1), None),
        ("600005.SH", "正常五", "SH", "白酒", date(2010, 1, 1), None),
        ("600006.SH", "ST垃圾", "SH", "其他", date(2010, 1, 1), None),
        ("600007.SH", "退市预警", "SH", "其他", date(2010, 1, 1), None),
        ("600008.SH", "新上市公司", "SH", "其他", date(2024, 3, 1), None),
        ("600009.SH", "已退市", "SH", "其他", date(2010, 1, 1), date(2023, 12, 1)),
        ("600010.SH", "低流动性", "SH", "其他", date(2010, 1, 1), None),
    ]
    conn.executemany(
        "INSERT INTO universe VALUES (?, ?, ?, ?, ?, ?)",
        rows,
    )

    # Seed quotes for everyone so the joins succeed; vary momentum + liquidity.
    for i, (sym, *_rest) in enumerate(rows[:9]):
        _seed_quotes(conn, sym, as_of, drift=0.001 * (i + 1))
    # Illiquid symbol: amount under the 50M threshold.
    _seed_quotes(conn, "600010.SH", as_of, daily_amount=10_000_000.0)

    result = select_universe(conn, as_of, target_size=5)

    # 1. Returns at most target_size symbols.
    assert isinstance(result, list)
    assert all(isinstance(s, str) for s in result)
    assert len(result) <= 5

    # 2. None of the excluded categories survive the filter.
    excluded = {"600006.SH", "600007.SH", "600008.SH", "600009.SH", "600010.SH"}
    assert not (set(result) & excluded), (
        f"prefilter leaked excluded symbols: {set(result) & excluded}"
    )

    # 3. ST-named filter check is explicit.
    name_by_symbol = {sym: name for sym, name, *_ in rows}
    for sym in result:
        assert "ST" not in name_by_symbol[sym]
        assert "退" not in name_by_symbol[sym]
