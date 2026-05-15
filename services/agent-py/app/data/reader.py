"""DuckDB read interface for agents.

The four functions here are the only sanctioned way for agents to pull
historical data out of the warehouse. They all take an open
``duckdb.DuckDBPyConnection`` so the caller controls connection lifecycle.

Point-in-time contract
----------------------
:func:`get_financials_pit` is the load-bearing one. Reports are filtered by
``announce_date`` (the day the filing was actually published), NOT by
``report_period``. This matters for backtests: a Q1-2024 report covering the
period ending 2024-03-31 may not be announced until 2024-04-30, so a backtest
running on 2024-04-15 must NOT see it. Filtering by ``announce_date <= as_of``
is what makes that guarantee hold.

Inputs
------
Date arguments accept either ``str`` (ISO ``YYYY-MM-DD``) or ``datetime.date``;
both are passed through to DuckDB's parameter binder which parses them.
"""
from __future__ import annotations

from datetime import date

import duckdb
import pandas as pd


def get_universe(
    conn: duckdb.DuckDBPyConnection,
    as_of: str | date,
) -> list[str]:
    """Symbols listed and not delisted as of ``as_of``, sorted ascending."""
    rows = conn.execute(
        """
        SELECT symbol FROM universe
        WHERE (list_date IS NULL OR list_date <= ?)
          AND (delist_date IS NULL OR delist_date > ?)
        ORDER BY symbol
        """,
        [as_of, as_of],
    ).fetchall()
    return [r[0] for r in rows]


def get_quotes(
    conn: duckdb.DuckDBPyConnection,
    symbol: str,
    start: str | date,
    end: str | date,
) -> pd.DataFrame:
    """Daily bars for ``symbol`` in ``[start, end]``, ordered by date.

    Returns an empty DataFrame (preserving column shape) if no rows match.
    """
    return conn.execute(
        """
        SELECT * FROM daily_quotes
        WHERE symbol = ? AND date BETWEEN ? AND ?
        ORDER BY date
        """,
        [symbol, start, end],
    ).fetchdf()


def get_financials_pit(
    conn: duckdb.DuckDBPyConnection,
    symbol: str,
    as_of_date: str | date,
) -> dict | None:
    """Latest financial report for ``symbol`` published on or before ``as_of_date``.

    Returns a column→value dict, or ``None`` if no eligible report exists.
    Tie-break on equal ``announce_date`` prefers the later ``report_period``.
    """
    df = conn.execute(
        """
        SELECT * FROM financials
        WHERE symbol = ? AND announce_date <= ?
        ORDER BY announce_date DESC, report_period DESC
        LIMIT 1
        """,
        [symbol, as_of_date],
    ).fetchdf()
    if df.empty:
        return None
    return df.iloc[0].to_dict()


def get_news(
    conn: duckdb.DuckDBPyConnection,
    symbol: str,
    since: str | date,
    until: str | date,
) -> list[dict]:
    """News rows for ``symbol`` in ``[since, until]``, newest first."""
    df = conn.execute(
        """
        SELECT * FROM news
        WHERE symbol = ? AND publish_ts BETWEEN ? AND ?
        ORDER BY publish_ts DESC
        """,
        [symbol, since, until],
    ).fetchdf()
    return df.to_dict("records")
