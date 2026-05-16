"""Outcome backfill: fills realized P&L columns once enough time has elapsed.

Decisions are written to ``decisions`` immediately at cycle time with the
realized-PnL columns NULL. This module is the daily catch-up: once 30
trading days have passed since a decision, we can compute the symbol's
30d return and the benchmark's (沪深300 / ``000300.SH``) return for the
same window, and likewise for 90d.

A decision row may be updated twice — once when it crosses 30d, once
when it crosses 90d. We write each window independently and only when
that window's column is currently NULL, so the job is idempotent.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import duckdb

# 沪深300 — the benchmark every cycle is measured against. Stored in
# ``daily_quotes`` with the same shape as a regular ticker so the same
# SELECT can compute its return.
BENCHMARK_SYMBOL = "000300.SH"

# Tolerance window after the target date when looking up an end close.
# Markets close on weekends/holidays, so the price exactly N calendar
# days after a decision rarely exists; we accept the first trading day
# at-or-after the target inside this window.
_END_LOOKUP_BUFFER_DAYS = 5


def backfill_outcomes(
    conn: duckdb.DuckDBPyConnection,
    *,
    today: date | None = None,
) -> int:
    """Backfill ``realized_pnl_30d/90d`` and ``benchmark_pnl_30d/90d``.

    A decision is eligible for the 30d column once
    ``today - decision_date >= 30`` AND that column is currently NULL.
    Same logic for 90d. Returns the count of cells updated — one decision
    can contribute up to two cells (one per window).

    Idempotent: re-running on the same day will not double-update because
    the eligibility filter requires the target column to be NULL.
    """
    today = today or datetime.now(timezone.utc).date()
    cells_updated = 0
    for window in (30, 90):
        cutoff = today - timedelta(days=window)
        col = f"realized_pnl_{window}d"
        bench_col = f"benchmark_pnl_{window}d"
        rows = conn.execute(
            f"""
            SELECT decision_id, symbol, CAST(decision_ts AS DATE) AS d_date
            FROM decisions
            WHERE {col} IS NULL AND CAST(decision_ts AS DATE) <= ?
            """,
            [cutoff],
        ).fetchall()
        for decision_id, symbol, d_date in rows:
            symbol_pnl = _window_return(conn, symbol, d_date, window)
            bench_pnl = _window_return(conn, BENCHMARK_SYMBOL, d_date, window)
            conn.execute(
                f"UPDATE decisions SET {col} = ?, {bench_col} = ? "
                f"WHERE decision_id = ?",
                [symbol_pnl, bench_pnl, decision_id],
            )
            cells_updated += 1
    return cells_updated


def _window_return(
    conn: duckdb.DuckDBPyConnection,
    symbol: str,
    start: date,
    window_days: int,
) -> float | None:
    """Return ``(close_at_start_plus_window / close_at_start) - 1``.

    Returns ``None`` if either close is missing or the start close is
    zero. The end close is the first available trading-day close at or
    after ``start + window_days`` (within a small buffer for holidays).
    """
    rows = conn.execute(
        """
        SELECT date, close
        FROM daily_quotes
        WHERE symbol = ?
          AND date BETWEEN ? AND ?
        ORDER BY date
        """,
        [symbol, start, start + timedelta(days=window_days + _END_LOOKUP_BUFFER_DAYS)],
    ).fetchall()
    if not rows:
        return None
    start_close = rows[0][1]
    if start_close is None or start_close == 0:
        return None
    target = start + timedelta(days=window_days)
    end_close: float | None = None
    for d, c in rows:
        if d >= target and c is not None:
            end_close = c
            break
    if end_close is None:
        return None
    return (end_close / start_close) - 1.0
