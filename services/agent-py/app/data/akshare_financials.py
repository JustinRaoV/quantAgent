"""akshare ingestion for ``financials``.

Pulls quarterly + annual reports from ``ak.stock_financial_em`` for every
active universe symbol, filters to reports announced on/after ``since``, and
``INSERT OR REPLACE``s into ``financials`` keyed on ``(symbol, report_period)``.

Note: ``stock_financial_em`` is the public name our pipeline expects. If a
particular akshare release doesn't expose it by that exact attribute, swap
the call site to ``stock_financial_analysis_indicator_em`` (Eastmoney
quarterly indicators) — the rename map below is the only thing that needs
adjusting.

DuckDB note: ``INSERT ... SELECT * FROM df`` works because the Python driver's
replacement scanner picks up local DataFrames named in the SQL. Same pattern
as :mod:`app.data.akshare_quotes`.
"""
from __future__ import annotations

import akshare as ak
import duckdb
import pandas as pd

# Final column order — matches schema.sql financials definition.
_COLUMNS = [
    "symbol",
    "report_period",
    "announce_date",
    "total_revenue",
    "net_profit",
    "operating_cf",
    "total_assets",
    "total_equity",
    "total_liab",
]

# Canonical akshare → schema rename. The exact wording of the equity column
# can vary in the wild ("所有者权益合计" vs "所有者权益(或股东权益)合计"); we use
# the parenthesized form which is what stock_financial_em currently returns.
_RENAME = {
    "报告期": "report_period",
    "公告日期": "announce_date",
    "营业总收入": "total_revenue",
    "净利润": "net_profit",
    "经营性现金流量净额": "operating_cf",
    "资产总计": "total_assets",
    "所有者权益(或股东权益)合计": "total_equity",
    "负债合计": "total_liab",
}


def fetch_one_symbol(code: str, market_suffix: str, since: str) -> pd.DataFrame:
    """Fetch one symbol's quarterly financial reports.

    Parameters
    ----------
    code:
        Bare ticker, e.g. ``"600519"``.
    market_suffix:
        ``"SH"`` or ``"SZ"`` etc.; combined with ``code`` to form the
        ``symbol`` column.
    since:
        ISO date string ``YYYY-MM-DD``. Reports announced before this date
        are filtered out.

    Returns
    -------
    DataFrame with the canonical column order. ``report_period`` and
    ``announce_date`` are coerced to ``datetime64[ns]`` so DuckDB infers
    proper ``DATE`` instead of ``VARCHAR`` on insert.
    """
    raw = ak.stock_financial_em(stock=code)
    if raw is None or raw.empty:
        return pd.DataFrame(columns=_COLUMNS)
    raw = raw.rename(columns=_RENAME)
    # Coerce dates so DuckDB writes proper DATE columns.
    raw["report_period"] = pd.to_datetime(raw["report_period"])
    raw["announce_date"] = pd.to_datetime(raw["announce_date"])
    cutoff = pd.to_datetime(since)
    raw = raw[raw["announce_date"] >= cutoff]
    raw["symbol"] = f"{code}.{market_suffix}"
    # Reindex so any missing optional columns become NaN rather than KeyError.
    return raw.reindex(columns=_COLUMNS)


def sync_financials(conn: duckdb.DuckDBPyConnection, since: str) -> None:
    """Pull financial reports for every active universe symbol.

    ``INSERT OR REPLACE`` so reruns overwrite stale rows for the same
    ``(symbol, report_period)`` PK rather than crashing.
    """
    universe = conn.execute(
        "SELECT symbol FROM universe WHERE delist_date IS NULL"
    ).fetchall()
    for (sym,) in universe:
        code, mkt = sym.split(".")
        df = fetch_one_symbol(code, mkt, since)  # noqa: F841 — used by DuckDB scanner
        if df.empty:
            continue
        conn.execute("INSERT OR REPLACE INTO financials SELECT * FROM df")
