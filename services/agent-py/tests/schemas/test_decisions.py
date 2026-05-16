import pytest
from pydantic import ValidationError

from app.schemas.decisions import DebateOutcome, PMDecision, RiskDecision


def test_debate_outcome_valid():
    outcome = DebateOutcome(
        bull_thesis="Margins expanding from AI capex.",
        bull_target_pct=15.0,
        bear_thesis="Inventory glut into Q3.",
        bear_target_pct=-8.0,
        key_disagreement="Demand durability beyond 2026.",
        bull_final_confidence=70,
        bear_final_confidence=55,
    )
    assert outcome.bull_target_pct == 15.0
    assert outcome.bear_final_confidence == 55


def test_risk_decision_verdict_literal():
    ok = RiskDecision(
        verdict="pass",
        max_weight=0.05,
        reasons=["liquidity adequate"],
        hard_rule_violations=[],
    )
    assert ok.verdict == "pass"

    with pytest.raises(ValidationError):
        RiskDecision(
            verdict="maybe",
            max_weight=0.05,
            reasons=[],
            hard_rule_violations=[],
        )


def test_pm_decision_action_literal():
    decision = PMDecision(
        symbol="600519",
        action="buy",
        target_weight=0.04,
        confidence=72,
        rationale="Defensive cashflow + reasonable multiple.",
        contributing_signals={"fundamental": "score=82", "news": "sentiment=0.3"},
    )
    assert decision.action == "buy"
    assert decision.symbol == "600519"


def test_pm_target_weight_over_one_raises():
    with pytest.raises(ValidationError):
        PMDecision(
            symbol="600519",
            action="buy",
            target_weight=1.5,
            confidence=72,
            rationale="x",
            contributing_signals={},
        )
