"""Tests for the bull/bear sequential debate orchestrator.

Covers the 3-round handoff (rounds see the previous round's text) and the
final synthesis call that emits a ``DebateOutcome``.
"""
from __future__ import annotations

from unittest.mock import MagicMock

from app.agents.debate import Debate
from app.schemas.decisions import DebateOutcome


_SYNTHESIS_JSON = (
    '{"bull_thesis": "moat + buyback",'
    ' "bull_target_pct": 25.0,'
    ' "bear_thesis": "demand cooling",'
    ' "bear_target_pct": -10.0,'
    ' "key_disagreement": "demand resilience",'
    ' "bull_final_confidence": 70,'
    ' "bear_final_confidence": 60}'
)


def _llm_with_three_rounds_then_synthesis():
    llm = MagicMock()
    llm.call.side_effect = [
        ("bull initial text", {}),
        ("bear rebut text", {}),
        ("bull final text", {}),
        (_SYNTHESIS_JSON, {}),
    ]
    return llm


def test_debate_runs_three_rounds_then_synthesizes():
    llm = _llm_with_three_rounds_then_synthesis()
    debate = Debate(llm)

    outcome = debate.run(symbol="600519.SH", reports={"fundamental": {"score": 80}})

    assert isinstance(outcome, DebateOutcome)
    assert outcome.bull_thesis == "moat + buyback"
    assert outcome.bull_target_pct == 25.0
    assert outcome.bear_thesis == "demand cooling"
    assert outcome.bear_target_pct == -10.0
    assert outcome.bull_final_confidence == 70
    assert outcome.bear_final_confidence == 60
    assert llm.call.call_count == 4


def test_debate_passes_bull_thesis_to_bear_round():
    llm = _llm_with_three_rounds_then_synthesis()
    debate = Debate(llm)

    debate.run(symbol="600519.SH", reports={})

    bear_call_kwargs = llm.call.call_args_list[1].kwargs
    assert bear_call_kwargs["agent"] == "bear"
    assert "bull initial text" in bear_call_kwargs["user"]


def test_debate_passes_bear_rebuttal_to_bull_final():
    llm = _llm_with_three_rounds_then_synthesis()
    debate = Debate(llm)

    debate.run(symbol="600519.SH", reports={})

    bull_final_kwargs = llm.call.call_args_list[2].kwargs
    assert bull_final_kwargs["agent"] == "bull"
    assert "bear rebut text" in bull_final_kwargs["user"]
