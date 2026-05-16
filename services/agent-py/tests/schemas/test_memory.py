from datetime import datetime

from app.schemas.memory import MemoryContext, PastCall


def test_past_call_with_null_pnl():
    call = PastCall(
        decision_ts=datetime(2026, 5, 1, 9, 30),
        action="buy",
        target_weight=0.03,
        realized_pnl_pct=None,
        rationale_excerpt="Earnings beat + sector tailwind",
    )
    assert call.realized_pnl_pct is None
    assert call.action == "buy"


def test_memory_context_with_two_past_calls():
    call_a = PastCall(
        decision_ts=datetime(2026, 4, 1, 10, 0),
        action="buy",
        target_weight=0.04,
        realized_pnl_pct=5.2,
        rationale_excerpt="margin expansion",
    )
    call_b = PastCall(
        decision_ts=datetime(2026, 4, 15, 10, 0),
        action="hold",
        target_weight=0.04,
        realized_pnl_pct=None,
        rationale_excerpt="thesis intact",
    )
    ctx = MemoryContext(
        recent_calls_on_this_symbol=[call_a, call_b],
        similar_setup_outcomes=[call_a],
        pm_calibration={"hit_rate_30d": 0.55, "avg_win_pct": 4.1},
    )
    assert len(ctx.recent_calls_on_this_symbol) == 2
    assert ctx.recent_calls_on_this_symbol[1].action == "hold"
    assert ctx.pm_calibration["hit_rate_30d"] == 0.55
