"""Smoke tests for the PipelineState TypedDict and its merge reducer."""
from __future__ import annotations

from datetime import date

from app.pipeline.state import PipelineState, _merge_dict
from app.schemas.decisions import DebateOutcome, PMDecision, RiskDecision
from app.schemas.reports import (
    FundamentalReport,
    IndustryReport,
    NewsReport,
    TechnicalReport,
)


def test_merge_dict_combines_keys_left_to_right():
    assert _merge_dict({"a": 1}, {"b": 2}) == {"a": 1, "b": 2}
    # Right-hand wins on collision (LangGraph fan-out semantics).
    assert _merge_dict({"a": 1}, {"a": 2}) == {"a": 2}


def test_pipeline_state_can_be_instantiated_and_indexed():
    sym = "600519.SH"
    fundamental = FundamentalReport(
        score=70, key_metrics={}, concerns=[], thesis="x", confidence=70
    )
    technical = TechnicalReport(
        regime="trending", signal_strength=60, key_levels={}, indicators={}
    )
    news = NewsReport(
        sentiment=0.1, material_events=[], red_flags=[], coverage_window_days=7
    )
    industry = IndustryReport(
        sector="liquor", macro_tailwind=1, peer_position="leader", key_drivers=[]
    )
    debate = DebateOutcome(
        bull_thesis="b", bull_target_pct=10.0,
        bear_thesis="r", bear_target_pct=-5.0,
        key_disagreement="growth vs value",
        bull_final_confidence=70, bear_final_confidence=30,
    )
    risk = RiskDecision(
        verdict="pass", max_weight=0.05, reasons=[], hard_rule_violations=[]
    )
    decision = PMDecision(
        symbol=sym, action="buy", target_weight=0.05, confidence=70,
        rationale="ok", contributing_signals={"fundamental": "strong"},
    )

    state: PipelineState = {
        "cycle_id": "cycle-1",
        "as_of": date(2024, 6, 30),
        "candidates": [sym],
        "fundamental": {sym: fundamental},
        "technical": {sym: technical},
        "news": {sym: news},
        "industry": {sym: industry},
        "debate": {sym: debate},
        "risk": {sym: risk},
        "decisions": [decision],
    }

    # TypedDict is a dict at runtime — index access works.
    assert state["cycle_id"] == "cycle-1"
    assert state["as_of"] == date(2024, 6, 30)
    assert state["candidates"] == [sym]
    assert state["fundamental"][sym].score == 70
    assert state["technical"][sym].regime == "trending"
    assert state["news"][sym].coverage_window_days == 7
    assert state["industry"][sym].sector == "liquor"
    assert state["debate"][sym].bull_target_pct == 10.0
    assert state["risk"][sym].verdict == "pass"
    assert state["decisions"][0].symbol == sym
