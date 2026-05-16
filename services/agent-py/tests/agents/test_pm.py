"""Tests for the Portfolio Manager batch allocator.

Mocks ``BudgetedLLMClient``. The PM is invoked once per cycle with all
candidate artifacts; we verify the output is parsed into a list of
``PMDecision`` and that the memory context is serialized into the prompt.
"""
from __future__ import annotations

from datetime import datetime, timezone
from unittest.mock import MagicMock

import pytest

from app.agents.pm import PortfolioManager
from app.schemas.decisions import PMDecision
from app.schemas.memory import MemoryContext, PastCall


_THREE_DECISIONS_JSON = (
    '{"decisions": ['
    '  {"symbol": "600519.SH", "action": "buy", "target_weight": 0.10,'
    '   "confidence": 75, "rationale": "moat strong",'
    '   "contributing_signals": {"fundamental": "score 85"}},'
    '  {"symbol": "000333.SZ", "action": "buy", "target_weight": 0.10,'
    '   "confidence": 60, "rationale": "household demand",'
    '   "contributing_signals": {"news": "positive"}},'
    '  {"symbol": "601318.SH", "action": "buy", "target_weight": 0.10,'
    '   "confidence": 55, "rationale": "yield play",'
    '   "contributing_signals": {"technical": "uptrend"}}'
    ']}'
)

_VETO_OUTPUT_JSON = (
    '{"decisions": ['
    '  {"symbol": "VETOED.SH", "action": "hold", "target_weight": 0.0,'
    '   "confidence": 30, "rationale": "risk veto",'
    '   "contributing_signals": {"risk": "veto"}}'
    ']}'
)


def _empty_memory() -> MemoryContext:
    return MemoryContext(
        recent_calls_on_this_symbol=[],
        similar_setup_outcomes=[],
        pm_calibration={},
    )


def test_pm_allocates_within_budget():
    llm = MagicMock()
    llm.call.return_value = (_THREE_DECISIONS_JSON, {})
    pm = PortfolioManager(llm)

    decisions = pm.allocate(
        as_of="2024-06-30",
        candidates=[
            {"symbol": "600519.SH", "reports": {}, "debate": {}, "risk": {}},
            {"symbol": "000333.SZ", "reports": {}, "debate": {}, "risk": {}},
            {"symbol": "601318.SH", "reports": {}, "debate": {}, "risk": {}},
        ],
        memory=_empty_memory(),
    )

    assert len(decisions) == 3
    assert all(isinstance(d, PMDecision) for d in decisions)
    total = sum(d.target_weight for d in decisions)
    assert total == pytest.approx(0.30)
    assert llm.call.call_count == 1


def test_pm_respects_veto_in_input():
    llm = MagicMock()
    llm.call.return_value = (_VETO_OUTPUT_JSON, {})
    pm = PortfolioManager(llm)

    decisions = pm.allocate(
        as_of="2024-06-30",
        candidates=[
            {
                "symbol": "VETOED.SH",
                "reports": {},
                "debate": {},
                "risk": {"verdict": "veto", "max_weight": None},
            }
        ],
        memory=_empty_memory(),
    )

    assert len(decisions) == 1
    assert decisions[0].symbol == "VETOED.SH"
    assert decisions[0].target_weight == 0.0
    assert decisions[0].action == "hold"


def test_pm_passes_memory_to_prompt():
    llm = MagicMock()
    llm.call.return_value = (_THREE_DECISIONS_JSON, {})
    pm = PortfolioManager(llm)

    past = PastCall(
        decision_ts=datetime(2024, 1, 15, tzinfo=timezone.utc),
        action="buy",
        target_weight=0.05,
        realized_pnl_pct=3.4,
        rationale_excerpt="bought on earnings beat",
    )
    memory = MemoryContext(
        recent_calls_on_this_symbol=[past],
        similar_setup_outcomes=[],
        pm_calibration={"hit_rate": 0.62},
    )

    pm.allocate(
        as_of="2024-06-30",
        candidates=[{"symbol": "600519.SH"}],
        memory=memory,
    )

    user_prompt = llm.call.call_args.kwargs["user"]
    assert "bought on earnings beat" in user_prompt
    assert "hit_rate" in user_prompt
