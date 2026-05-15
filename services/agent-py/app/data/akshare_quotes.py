"""akshare ingestion for ``daily_quotes``.

Two entry points:

* :func:`sync_full`        — bootstrap pull from a fixed start date for every
  active universe symbol. Slow (5500 tickers × ~1 req/s); intended as a
  one-shot or weekend rebuild.
* :func:`sync_incremental` — top-up from each symbol's latest stored date to
  today. Skips symbols already current.

Both rely on :func:`fetch_one_symbol`, which wraps ``ak.stock_zh_a_hist`` with
the column rename + ``symbol``/``adj_factor`` stamping the schema expects.

DuckDB note: ``INSERT ... SELECT * FROM df`` works because the Python driver's
replacement scanner picks up local DataFrames named in the SQL. We rely on
that pattern here rather than ``conn.register`` to keep the call sites flat.
"""
from __future__ import annotations

from datetime import date, timedelta

import akshare as ak
import duckdb
import pandas as pd

# Final column order — matches schema.sql daily_quotes definition.
_COLUMNS = [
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


def fetch_one_symbol(code: str, market_suffix: str, start: str) -> pd.DataFrame:
    """Fetch one symbol's hfq daily bars.

    Parameters
    ----------
    code:
        Bare ticker, e.g. ``"600519"``.
    market_suffix:
        ``"SH"`` or ``"SZ"`` etc.; combined with ``code`` to form the
        ``symbol`` column.
    start:
        ISO date string ``YYYY-MM-DD``. akshare wants ``YYYYMMDD``, so we
        strip the dashes before passing through.

    Returns
    -------
    DataFrame with the canonical column order
    ``[symbol, date, open, high, low, close, volume, amount, adj_factor]``.
    ``date`` is coerced to ``datetime64[ns]`` so DuckDB infers ``DATE``
    instead of ``VARCHAR`` on insert. ``adj_factor`` is a placeholder
    ``1.0`` — akshare's ``adjust='hfq'`` already applies the adjustment.
    """
    raw = ak.stock_zh_a_hist(
        symbol=code,
        period="daily",
        start_date=start.replace("-", ""),
        end_date=date.today().strftime("%Y%m%d"),
        adjust="hfq",
    )
    raw = raw.rename(
        columns={
            "日期": "date",
            "开盘": "open",
            "最高": "high",
            "最低": "low",
            "收盘": "close",
            "成交量": "volume",
            "成交额": "amount",
        }
    )
    # akshare returns 日期 as a string; coerce so DuckDB writes proper DATE.
    raw["date"] = pd.to_datetime(raw["date"])
    raw["symbol"] = f"{code}.{market_suffix}"
    raw["adj_factor"] = 1.0
    return raw[_COLUMNS]


def sync_full(conn: duckdb.DuckDBPyConnection, since: str) -> None:
    """Bootstrap pull: every active universe symbol from ``since`` to today.

    ``INSERT OR REPLACE`` so reruns overwrite stale rows for the same
    ``(symbol, date)`` PK rather than crashing.
    """
    universe = conn.execute(
        "SELECT symbol FROM universe WHERE delist_date IS NULL"
    ).fetchall()
    for (sym,) in universe:
        code, mkt = sym.split(".")
        df = fetch_one_symbol(code, mkt, since)  # noqa: F841 — used by DuckDB scanner
        if df.empty:
            continue
        conn.execute("INSERT OR REPLACE INTO daily_quotes SELECT * FROM df")


def sync_incremental(conn: duckdb.DuckDBPyConnection) -> None:
    """Top-up each symbol from (last stored date + 1 day) to today.

    Symbols whose latest row is yesterday or today are skipped — akshare won't
    have anything new for them. Default starting point for never-seen symbols
    is 2019-01-01 (matches the 5-year history target in the plan).
    """
    rows = conn.execute(
        """
        SELECT u.symbol, COALESCE(MAX(q.date), DATE '2019-01-01') AS last_date
        FROM universe u
        LEFT JOIN daily_quotes q ON u.symbol = q.symbol
        WHERE u.delist_date IS NULL
        GROUP BY u.symbol
        """
    ).fetchall()
    cutoff = date.today() - timedelta(days=1)
    for sym, last_date in rows:
        if last_date >= cutoff:
            continue
        code, mkt = sym.split(".")
        next_day = (last_date + timedelta(days=1)).isoformat()
        df = fetch_one_symbol(code, mkt, next_day)  # noqa: F841 — used by DuckDB scanner
        if not df.empty:
            conn.execute("INSERT OR IGNORE INTO daily_quotes SELECT * FROM df")
