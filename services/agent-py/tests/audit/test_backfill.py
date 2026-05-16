"""Tests for the outcome backfill job.

Three scenarios:
1. A 35-day-old decision picks up ``realized_pnl_30d`` and benchmark.
2. A 35-day-old decision does NOT pick up ``realized_pnl_90d`` (still too recent).
3. A decision whose 30d cell is already populated is left untouched.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta

import duckdb

from app.audit.backfill import BENCHMARK_SYMBOL, backfill_outcomes
from app.data.sync import migrate


def _seed_quotes(
    conn: duckdb.DuckDBPyConnection,
    symbol: str,
    start: date,
    days: int,
    start_close: float,
    daily_return: float,
) -> None:
    """Seed ``days`` of bars starting at ``start`` with compounding returns."""
    close = start_close
    for i in range(days):
        d = start + timedelta(days=i)
        conn.execute(
            """
            INSERT INTO daily_quotes (
                symbol, date, open, high, low, close, volume, amount, adj_factor
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            [symbol, d, close, close, close, close, 1000, 1000.0, 1.0],
        )
        close *= 1 + daily_return


def _seed_decision(
    conn: duckdb.DuckDBPyConnection,
    *,
    decision_id: str,
    symbol: str,
    decision_ts: datetime,
    realized_pnl_30d: float | None = None,
) -> None:
    conn.execute(
        """
        INSERT INTO decisions (
            decision_id, decision_ts, cycle_id, symbol, action, target_weight,
            agent_inputs, agent_outputs, rationale, human_action, executed_at,
            realized_pnl_30d, realized_pnl_90d,
            benchmark_pnl_30d, benchmark_pnl_90d,
            prompt_version, llm_models
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, NULL, NULL, ?, ?)
        """,
        [
            decision_id,
            decision_ts,
            "cycle-1",
            symbol,
            "buy",
            0.05,
            None,
            None,
            "test rationale",
            realized_pnl_30d,
            "pm-v1",
            None,
        ],
    )


def test_backfill_30d_populates_realized_pnl():
    conn = duckdb.connect(":memory:")
    migrate(conn)

    symbol = "600519.SH"
    decision_date = date(2024, 6, 1)
    today = date(2024, 7, 6)  # 35 days after decision_date

    # Seed quotes covering [decision_date, decision_date + 40 days] for both
    # the symbol and the benchmark.
    _seed_quotes(conn, symbol, decision_date, days=40,
                 start_close=100.0, daily_return=0.01)  # ~+34% over 30d
    _seed_quotes(conn, BENCHMARK_SYMBOL, decision_date, days=40,
                 start_close=4000.0, daily_return=0.005)  # ~+16% over 30d

    decision_ts = datetime.combine(decision_date, datetime.min.time())
    _seed_decision(
        conn,
        decision_id="d-1",
        symbol=symbol,
        decision_ts=decision_ts,
    )

    cells = backfill_outcomes(conn, today=today)
    # 35 days >= 30 day window, so the 30d cell is populated. 90d window
    # is still too soon, so no 90d update.
    assert cells == 1

    row = conn.execute(
        "SELECT realized_pnl_30d, benchmark_pnl_30d, "
        "realized_pnl_90d, benchmark_pnl_90d FROM decisions WHERE decision_id = ?",
        ["d-1"],
    ).fetchone()
    assert row is not None
    realized_30d, bench_30d, realized_90d, bench_90d = row
    assert realized_30d is not None
    assert bench_30d is not None
    # ~34% vs ~16% — symbol outperforms benchmark.
    assert realized_30d > bench_30d
    # 90d window has not elapsed — those columns stay NULL.
    assert realized_90d is None
    assert bench_90d is None


def test_backfill_90d_skipped_when_too_recent():
    conn = duckdb.connect(":memory:")
    migrate(conn)

    symbol = "600519.SH"
    decision_date = date(2024, 6, 1)
    today = date(2024, 7, 6)  # 35 days — far short of 90

    _seed_quotes(conn, symbol, decision_date, days=40,
                 start_close=100.0, daily_return=0.01)
    _seed_quotes(conn, BENCHMARK_SYMBOL, decision_date, days=40,
                 start_close=4000.0, daily_return=0.005)

    decision_ts = datetime.combine(decision_date, datetime.min.time())
    _seed_decision(
        conn,
        decision_id="d-1",
        symbol=symbol,
        decision_ts=decision_ts,
    )

    backfill_outcomes(conn, today=today)
    row = conn.execute(
        "SELECT realized_pnl_90d, benchmark_pnl_90d FROM decisions WHERE decision_id = ?",
        ["d-1"],
    ).fetchone()
    assert row == (None, None)


def test_backfill_no_op_when_already_populated():
    conn = duckdb.connect(":memory:")
    migrate(conn)

    symbol = "600519.SH"
    decision_date = date(2024, 6, 1)
    today = date(2024, 7, 6)

    _seed_quotes(conn, symbol, decision_date, days=40,
                 start_close=100.0, daily_return=0.01)
    _seed_quotes(conn, BENCHMARK_SYMBOL, decision_date, days=40,
                 start_close=4000.0, daily_return=0.005)

    decision_ts = datetime.combine(decision_date, datetime.min.time())
    # Pre-populate realized_pnl_30d to a sentinel value.
    sentinel = 0.99
    _seed_decision(
        conn,
        decision_id="d-1",
        symbol=symbol,
        decision_ts=decision_ts,
        realized_pnl_30d=sentinel,
    )

    cells = backfill_outcomes(conn, today=today)
    # Only 90d would be eligible — but 35 days is < 90, so nothing updates.
    assert cells == 0

    row = conn.execute(
        "SELECT realized_pnl_30d FROM decisions WHERE decision_id = ?",
        ["d-1"],
    ).fetchone()
    # Pre-existing value preserved.
    assert row == (sentinel,)
