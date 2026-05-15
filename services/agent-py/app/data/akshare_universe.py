"""akshare ingestion for ``universe``.

Pulls the full A-share spot snapshot via ``ak.stock_zh_a_spot_em`` and:

* INSERTs newly listed symbols with ``list_date = today``,
* UPSERTs name/market for symbols that already exist (without touching
  ``list_date`` or ``delist_date``),
* Stamps ``delist_date = today`` on symbols present in the DB but missing
  from the snapshot.

Industry isn't in the spot frame (Eastmoney exposes it on a separate
endpoint), so we leave it NULL in this loader. ``list_date`` for first-seen
tickers is best-effort: today, not the actual IPO date — there's no
historical IPO list in the spot snapshot. A backfill task can refine it
later.
"""
from __future__ import annotations

from datetime import date

import akshare as ak
import duckdb


def _market_from_code(code: str) -> str:
    """Map a bare 6-digit ticker to its exchange suffix.

    * ``60xxxx`` / ``688xxx`` → ``SH`` (main + 科创板)
    * ``00xxxx`` / ``30xxxx`` → ``SZ`` (main + 创业板)
    * ``8xxxxx`` / ``4xxxxx`` → ``BJ`` (北交所)
    """
    if code.startswith(("60", "688")):
        return "SH"
    if code.startswith(("00", "30")):
        return "SZ"
    if code.startswith(("8", "4")):
        return "BJ"
    # Fall back to SH; akshare occasionally surfaces unconventional prefixes.
    return "SH"


def sync_universe(conn: duckdb.DuckDBPyConnection) -> None:
    """Refresh the universe from the latest akshare spot snapshot."""
    raw = ak.stock_zh_a_spot_em()
    today = date.today()

    snapshot: dict[str, str] = {}
    if raw is not None and not raw.empty:
        for _, row in raw.iterrows():
            code = str(row["代码"]).strip()
            name = str(row["名称"]).strip()
            if not code:
                continue
            market = _market_from_code(code)
            symbol = f"{code}.{market}"
            snapshot[symbol] = name

    # 1) Delist anything previously active that's gone from the snapshot.
    active = conn.execute(
        "SELECT symbol FROM universe WHERE delist_date IS NULL"
    ).fetchall()
    for (sym,) in active:
        if sym not in snapshot:
            conn.execute(
                "UPDATE universe SET delist_date = ? WHERE symbol = ?",
                [today, sym],
            )

    # 2) Insert / update everything in the snapshot. ``ON CONFLICT DO UPDATE``
    #    on (symbol) refreshes name/market only — list_date / delist_date /
    #    industry are deliberately omitted from the SET clause so they remain
    #    immutable after first insert.
    for symbol, name in snapshot.items():
        market = symbol.split(".")[1]
        conn.execute(
            """
            INSERT INTO universe (symbol, name, market, industry,
                                  list_date, delist_date)
            VALUES (?, ?, ?, NULL, ?, NULL)
            ON CONFLICT (symbol) DO UPDATE SET
                name = excluded.name,
                market = excluded.market
            """,
            [symbol, name, market, today],
        )
