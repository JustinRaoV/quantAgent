"""Tests for the memory agent.

Pure DuckDB lookup; no LLM. Two scenarios:
1. Empty ``decisions`` table — should return empty lists and a default
   calibration dict containing the expected key.
2. Three decisions for one symbol — should return them in DESC order with
   correctly mapped fields (rationale truncated to 200 chars, realized_pnl_30d
   surfaced as ``realized_pnl_pct``).
"""
from __future__ import annotations

from datetime import datetime, timedelta

import duckdb

from app.agents.memory import MemoryAgent
from app.data.sync import migrate
from app.schemas.memory import MemoryContext


def test_memory_with_empty_history():
    conn = duckdb.connect(":memory:")
    migrate(conn)

    agent = MemoryAgent(conn)
    ctx = agent.get_context("600519.SH")

    assert isinstance(ctx, MemoryContext)
    assert ctx.recent_calls_on_this_symbol == []
    assert ctx.similar_setup_outcomes == []
    assert "high_conf_hit_rate_30d" in ctx.pm_calibration
    assert ctx.pm_calibration["high_conf_hit_rate_30d"] == 0.0


def test_memory_with_populated_history():
    conn = duckdb.connect(":memory:")
    migrate(conn)

    base_ts = datetime(2024, 1, 1, 9, 30)
    long_rationale = "A" * 300  # >200 chars so the excerpt-truncate logic is exercised
    rows = [
        ("d1", base_ts, "cycle1", "600519.SH", "BUY", 0.05, 80,
         None, None, "first call", None, None, 0.04, None, None, None, "pm-v1", None),
        ("d2", base_ts + timedelta(days=10), "cycle2", "600519.SH", "HOLD", 0.05, 50,
         None, None, "second call", None, None, -0.01, None, None, None, "pm-v1", None),
        ("d3", base_ts + timedelta(days=20), "cycle3", "600519.SH", "SELL", 0.0, 70,
         None, None, long_rationale, None, None, None, None, None, None, "pm-v1", None),
        # different symbol — must be ignored
        ("d4", base_ts + timedelta(days=5), "cycle1", "000001.SZ", "BUY", 0.03, 60,
         None, None, "other symbol", None, None, 0.02, None, None, None, "pm-v1", None),
    ]
    conn.executemany(
        "INSERT INTO decisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        rows,
    )

    agent = MemoryAgent(conn)
    ctx = agent.get_context("600519.SH")

    # Only this symbol's calls; newest first.
    assert len(ctx.recent_calls_on_this_symbol) == 3
    actions = [c.action for c in ctx.recent_calls_on_this_symbol]
    assert actions == ["SELL", "HOLD", "BUY"]
    weights = [c.target_weight for c in ctx.recent_calls_on_this_symbol]
    assert weights == [0.0, 0.05, 0.05]

    # PnL field passthrough (with None preserved).
    pnls = [c.realized_pnl_pct for c in ctx.recent_calls_on_this_symbol]
    assert pnls == [None, -0.01, 0.04]

    # Excerpt is the first 200 chars.
    sell_call = ctx.recent_calls_on_this_symbol[0]
    assert sell_call.rationale_excerpt == "A" * 200

    # Phase-1 placeholder still empty.
    assert ctx.similar_setup_outcomes == []
