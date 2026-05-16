"""Deterministic universe prefilter — pure SQL, no LLM.

Run before the AI analyst fan-out: cuts the ~5500 A-share universe down to
the ~50 symbols actually worth spending model tokens on. Every filter is
explicit so the result is reproducible from a (conn, as_of) pair alone.

Filters:
* listed at least 1 year ago (avoid IPO-pop noise)
* not ST / 退 (regulatory distress flag in the name)
* not currently delisted as of ``as_of``
* avg 20-trading-day amount >= 50M CNY (liquid enough to actually trade)
* sorted by 60-day price momentum, descending — so the AI sees the strongest
  technical setups first when truncated to ``target_size``.
"""
from __future__ import annotations

from datetime import date

import duckdb


_SQL = """
WITH base AS (
  SELECT u.symbol
  FROM universe u
  WHERE (u.delist_date IS NULL OR u.delist_date > ?)
    AND u.list_date <= (? - INTERVAL '1 year')
    AND u.name NOT LIKE '%ST%'
    AND u.name NOT LIKE '%退%'
),
liquidity AS (
  SELECT symbol, AVG(amount) AS avg_amount
  FROM daily_quotes
  WHERE date BETWEEN (? - INTERVAL '40 days') AND ?
  GROUP BY symbol
  HAVING AVG(amount) >= 50000000
),
momentum AS (
  SELECT symbol,
         (LAST(close ORDER BY date) / FIRST(close ORDER BY date)) - 1 AS mom_60d
  FROM daily_quotes
  WHERE date BETWEEN (? - INTERVAL '90 days') AND ?
  GROUP BY symbol
)
SELECT b.symbol
FROM base b
JOIN liquidity l USING (symbol)
JOIN momentum m USING (symbol)
ORDER BY m.mom_60d DESC
LIMIT ?
"""


def select_universe(
    conn: duckdb.DuckDBPyConnection,
    as_of: date | str,
    target_size: int = 50,
) -> list[str]:
    """Return up to ``target_size`` candidate symbols for AI analysis on ``as_of``.

    ``as_of`` may be a ``date`` or an ISO-formatted string (``YYYY-MM-DD``);
    string inputs are parsed via ``date.fromisoformat`` so the SQL receives a
    proper DATE for the INTERVAL arithmetic to bind cleanly.
    """
    if isinstance(as_of, str):
        as_of = date.fromisoformat(as_of)
    rows = conn.execute(
        _SQL,
        [as_of, as_of, as_of, as_of, as_of, as_of, target_size],
    ).fetchall()
    return [r[0] for r in rows]
