"""Tests for the risk officer.

Hard-rule violations short-circuit before any LLM call; clean inputs route
through the soft-judgment LLM call returning a typed ``RiskDecision``.
"""
from __future__ import annotations

from unittest.mock import MagicMock

from app.agents.risk import RiskOfficer
from app.schemas.decisions import RiskDecision


_SOFT_SIZE_CAP_JSON = (
    '{"verdict": "size_cap",'
    ' "max_weight": 0.05,'
    ' "reasons": ["thesis weak"],'
    ' "hard_rule_violations": []}'
)

_SOFT_PASS_JSON = (
    '{"verdict": "pass",'
    ' "max_weight": null,'
    ' "reasons": ["clean signals"],'
    ' "hard_rule_violations": []}'
)

_SOFT_VETO_JSON = (
    '{"verdict": "veto",'
    ' "max_weight": null,'
    ' "reasons": ["thesis depends on a single contract that is at risk"],'
    ' "hard_rule_violations": []}'
)


def test_risk_hard_veto_on_st_flag():
    llm = MagicMock()
    officer = RiskOfficer(llm)

    decision = officer.review(
        symbol="600519.SH",
        proposed_weight=0.05,
        reports={},
        debate={},
        flags={"is_st": True, "suspended": False},
    )

    assert decision.verdict == "veto"
    assert decision.max_weight is None
    assert "ST stock" in decision.hard_rule_violations
    llm.call.assert_not_called()


def test_risk_hard_veto_on_oversize():
    llm = MagicMock()
    officer = RiskOfficer(llm)  # default cap = 0.10

    decision = officer.review(
        symbol="600519.SH",
        proposed_weight=0.20,
        reports={},
        debate={},
        flags={},
    )

    assert decision.verdict == "veto"
    assert any("0.2" in v or "0.20" in v for v in decision.hard_rule_violations)
    llm.call.assert_not_called()


def test_risk_soft_size_cap():
    llm = MagicMock()
    llm.call.return_value = (_SOFT_SIZE_CAP_JSON, {})
    officer = RiskOfficer(llm)

    decision = officer.review(
        symbol="600519.SH",
        proposed_weight=0.05,
        reports={"fundamental": {"score": 60}},
        debate={"key_disagreement": "demand"},
        flags={"is_st": False, "suspended": False},
    )

    assert isinstance(decision, RiskDecision)
    assert decision.verdict == "size_cap"
    assert decision.max_weight == 0.05
    assert decision.reasons == ["thesis weak"]
    assert decision.hard_rule_violations == []
    assert llm.call.call_count == 1


def test_risk_soft_pass():
    llm = MagicMock()
    llm.call.return_value = (_SOFT_PASS_JSON, {})
    officer = RiskOfficer(llm)

    decision = officer.review(
        symbol="600519.SH",
        proposed_weight=0.05,
        reports={},
        debate={},
        flags={},
    )

    assert decision.verdict == "pass"
    assert decision.max_weight is None
    assert decision.hard_rule_violations == []
    assert llm.call.call_count == 1


def test_risk_soft_veto():
    """LLM-emitted veto when hard rules pass — covers the soft-judgment branch."""
    llm = MagicMock()
    llm.call.return_value = (_SOFT_VETO_JSON, {})
    officer = RiskOfficer(llm)

    decision = officer.review(
        symbol="600519.SH",
        proposed_weight=0.05,
        reports={"fundamental": {"score": 70}},
        debate={"bull_target_pct": 15.0},
        flags={"is_st": False, "suspended": False},
    )

    assert decision.verdict == "veto"
    assert decision.max_weight is None
    assert decision.hard_rule_violations == []
    assert any("thesis" in r for r in decision.reasons)
    llm.call.assert_called_once()
