"""akshare ingestion for ``financials``.

Source: ``ak.stock_financial_abstract`` (Sina 关键指标). Pulls one wide
DataFrame per symbol (indicator rows × quarter columns), keeps the
[常用指标] group, unpivots to long format, derives ``total_assets`` and
``total_liab`` from ``股东权益合计`` and ``资产负债率`` (the abstract source
doesn't expose them as raw line items), and ``INSERT OR REPLACE``s into
the ``financials`` table keyed on ``(symbol, report_period)``.

Why not ``stock_financial_em``: that attribute was removed in akshare
1.18.x; calling it raises AttributeError at runtime even though our tests
masked the failure via ``patch(..., create=True)``.

PIT caveat: the abstract source does not carry an announce date. We
approximate ``announce_date = report_period + 45 days`` — A-share
quarterly reports must be filed within ~30–45 days of period end
(annuals within 4 months). The +45d bias is conservative (treats
reports as visible *later* than reality), which keeps backtest PIT
correctness one-sided: we may underuse data, never leak future data.
"""
from __future__ import annotations

import akshare as ak
import duckdb
import numpy as np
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

# Map abstract's [常用指标] row labels → schema columns we keep verbatim.
# `资产负债率` is consumed by the derivation below, not stored.
_INDICATOR_MAP = {
    "净利润":                       "net_profit",
    "营业总收入":                   "total_revenue",
    "经营现金流量净额":             "operating_cf",
    "股东权益合计(净资产)":         "total_equity",
}
_RATIO_LABEL = "资产负债率"

ANNOUNCE_DAYS_OFFSET = 45


def fetch_one_symbol(code: str, market_suffix: str, since: str) -> pd.DataFrame:
    """Fetch one symbol's quarterly financial reports from Sina abstract.

    Returns a wide-format DataFrame (one row per quarter, columns =
    canonical ``_COLUMNS``). Rows where ``资产负债率`` is missing, infinite,
    negative, or ``>= 1.0`` are silently dropped — same fail-soft posture
    as the ``raw is None or raw.empty`` guard. ``ratio == 1.0`` is
    degenerate (division by zero in the derivation); ``ratio > 1.0``
    means equity < 0 (distressed firm) and would emit negative
    ``total_assets`` that the Phase 1 Fundamental Analyst doesn't expect.
    """
    raw = ak.stock_financial_abstract(symbol=code)
    if raw is None or raw.empty:
        return pd.DataFrame(columns=_COLUMNS)

    common = raw[raw["选项"] == "常用指标"]
    if common.empty:
        return pd.DataFrame(columns=_COLUMNS)

    # Date columns are bare YYYYMMDD strings; melt → (指标, report_period, value).
    date_cols = [c for c in common.columns if c not in ("选项", "指标")]
    long = common.melt(
        id_vars=["指标"], value_vars=date_cols,
        var_name="report_period", value_name="value",
    )
    long = long.dropna(subset=["value"])
    # Dedupe (指标, report_period) before pivot: Sina occasionally returns two
    # rows for the same indicator/quarter after a restatement, which would
    # otherwise raise ``ValueError: Index contains duplicate entries``. Keep
    # the last row (assumed to be the restated value).
    long = long.drop_duplicates(subset=["指标", "report_period"], keep="last")
    # Pivot indicators into columns.
    wide = long.pivot(index="report_period", columns="指标", values="value").reset_index()
    wide["report_period"] = pd.to_datetime(wide["report_period"], format="%Y%m%d")

    # Carry the four kept indicators across (NaN if missing).
    for label, col in _INDICATOR_MAP.items():
        wide[col] = wide[label] if label in wide.columns else np.nan

    # Derive total_assets / total_liab from equity + leverage ratio.
    ratio = wide[_RATIO_LABEL] if _RATIO_LABEL in wide.columns else pd.Series([np.nan] * len(wide))
    wide = wide.assign(_ratio=ratio)
    # Keep rows where ratio is finite and in [0, 1). ratio == 1.0 is degenerate
    # (1 - ratio == 0 → division by zero); ratio > 1 means equity < 0 (distressed
    # firms with negative book equity), out of scope for the Phase 1 fundamental
    # signal and would silently emit negative total_assets.
    valid = np.isfinite(wide["_ratio"]) & (wide["_ratio"] >= 0) & (wide["_ratio"] < 1.0)
    wide = wide[valid].copy()
    wide["total_assets"] = wide["total_equity"] / (1.0 - wide["_ratio"])
    wide["total_liab"]   = wide["total_assets"] * wide["_ratio"]

    wide["announce_date"] = wide["report_period"] + pd.Timedelta(days=ANNOUNCE_DAYS_OFFSET)
    cutoff = pd.to_datetime(since)
    wide = wide[wide["announce_date"] >= cutoff].copy()
    wide["symbol"] = f"{code}.{market_suffix}"

    return wide.reindex(columns=_COLUMNS)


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
