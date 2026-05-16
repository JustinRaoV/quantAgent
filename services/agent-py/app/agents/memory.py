"""Memory Agent — pure DuckDB lookups against the ``decisions`` audit table.

No LLM, no prompts. Surfaces three things to downstream PM/risk reasoning:

* ``recent_calls_on_this_symbol``: last N decisions on the same ticker, so the
  PM can avoid contradicting itself across cycles ("we held last week, now
  flipping to sell — what changed?").
* ``similar_setup_outcomes``: cluster-matched decisions on similar setups.
  Phase-1 placeholder; cluster matching lands in Stage 6+. We return an empty
  list so the downstream contract is stable.
* ``pm_calibration``: scalar metrics tracking the PM's hit rate on
  high-confidence calls. The Phase-1 implementation is intentionally simple —
  hit rate of decisions with ``realized_pnl_30d > 0`` among decisions made
  more than 30 days before today, defaulting to 0.0 when no eligible
  decisions exist. Stage 6+ replaces this with a proper Brier-score-based
  calibration metric.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import duckdb

from app.schemas.memory import MemoryContext, PastCall


_RECENT_SQL = """
SELECT decision_ts, action, target_weight, realized_pnl_30d, rationale
FROM decisions
WHERE symbol = ?
ORDER BY decision_ts DESC
LIMIT ?
"""

_CALIBRATION_SQL = """
SELECT
    COUNT(*) AS n,
    SUM(CASE WHEN realized_pnl_30d > 0 THEN 1 ELSE 0 END) AS hits
FROM decisions
WHERE realized_pnl_30d IS NOT NULL
  AND decision_ts <= ?
"""


class MemoryAgent:
    def __init__(self, conn: duckdb.DuckDBPyConnection):
        self.conn = conn

    def get_context(self, symbol: str) -> MemoryContext:
        recent = self._fetch_recent(symbol, limit=5)
        # Phase-1: cluster matching not yet implemented (Stage 6+).
        similar: list[PastCall] = []
        calibration = self._calibration_metrics(days=30)
        return MemoryContext(
            recent_calls_on_this_symbol=recent,
            similar_setup_outcomes=similar,
            pm_calibration=calibration,
        )

    def _fetch_recent(self, symbol: str, limit: int) -> list[PastCall]:
        rows = self.conn.execute(_RECENT_SQL, [symbol, limit]).fetchall()
        return [
            PastCall(
                decision_ts=ts,
                action=action,
                target_weight=target_weight if target_weight is not None else 0.0,
                realized_pnl_pct=realized_pnl_30d,
                # Truncate to 200 chars so big rationales don't blow up downstream
                # prompt token counts.
                rationale_excerpt=(rationale or "")[:200],
            )
            for ts, action, target_weight, realized_pnl_30d, rationale in rows
        ]

    def _calibration_metrics(self, days: int) -> dict[str, float]:
        """Hit rate of decisions made >``days`` days ago whose 30d PnL is positive.

        Returns ``{"high_conf_hit_rate_30d": rate}`` — the key is stable so
        downstream code can read it without checking. ``rate`` is 0.0 when no
        eligible decisions exist (cold start) or when none hit positive.
        """
        cutoff = datetime.now(timezone.utc) - timedelta(days=days)
        row = self.conn.execute(_CALIBRATION_SQL, [cutoff]).fetchone()
        if row is None:
            return {"high_conf_hit_rate_30d": 0.0}
        n, hits = row
        if not n or n == 0:
            return {"high_conf_hit_rate_30d": 0.0}
        return {"high_conf_hit_rate_30d": (hits or 0) / n}
