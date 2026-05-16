"""Integration test for the LangGraph orchestrator with all agents mocked.

Verifies the wiring shape: universe -> analysts -> debate -> risk -> pm.
Each agent's call counts are asserted against the candidate list size so
we know the fan-out / convergence shape is correct without exercising
the underlying LLM clients or DuckDB schema beyond what universe needs.
"""
from __future__ import annotations

from datetime import date
from unittest.mock import MagicMock, patch

import duckdb

from app.data.sync import migrate
from app.pipeline.orchestrator import Agents, run
from app.schemas.decisions import DebateOutcome, PMDecision, RiskDecision
from app.schemas.memory import MemoryContext
from app.schemas.reports import (
    FundamentalReport,
    IndustryReport,
    NewsReport,
    TechnicalReport,
)


def _make_mock_agents(candidates: list[str]) -> Agents:
    fundamental = MagicMock()
    fundamental.analyze.return_value = FundamentalReport(
        score=70, key_metrics={}, concerns=[], thesis="ok", confidence=70,
    )
    technical = MagicMock()
    technical.analyze.return_value = TechnicalReport(
        regime="trending", signal_strength=60, key_levels={}, indicators={},
    )
    news = MagicMock()
    news.analyze.return_value = NewsReport(
        sentiment=0.0, material_events=[], red_flags=[], coverage_window_days=7,
    )
    industry = MagicMock()
    industry.analyze.return_value = IndustryReport(
        sector="x", macro_tailwind=0, peer_position="middle", key_drivers=[],
    )
    debate = MagicMock()
    debate.run.return_value = DebateOutcome(
        bull_thesis="b", bull_target_pct=10.0,
        bear_thesis="r", bear_target_pct=-5.0,
        key_disagreement="d",
        bull_final_confidence=60, bear_final_confidence=40,
    )
    risk = MagicMock()
    risk.review.return_value = RiskDecision(
        verdict="pass", max_weight=0.05, reasons=[], hard_rule_violations=[],
    )
    memory = MagicMock()
    memory.get_context.return_value = MemoryContext(
        recent_calls_on_this_symbol=[],
        similar_setup_outcomes=[],
        pm_calibration={"high_conf_hit_rate_30d": 0.0},
    )
    pm = MagicMock()
    pm.allocate.return_value = [
        PMDecision(
            symbol=sym, action="buy", target_weight=0.05, confidence=70,
            rationale="ok", contributing_signals={"fundamental": "strong"},
        )
        for sym in candidates
    ]
    return Agents(
        fundamental=fundamental,
        technical=technical,
        news=news,
        industry=industry,
        debate=debate,
        risk=risk,
        pm=pm,
        memory=memory,
    )


def test_run_invokes_each_agent_once_per_symbol():
    candidates = ["600519.SH", "000001.SZ"]
    agents = _make_mock_agents(candidates)
    conn = duckdb.connect(":memory:")
    migrate(conn)

    with patch(
        "app.pipeline.orchestrator.select_universe",
        return_value=candidates,
    ) as mock_universe:
        decisions = run(conn, agents, as_of=date(2024, 6, 30), cycle_id="cycle-test")

    # Universe was consulted once for the cycle.
    assert mock_universe.call_count == 1

    # Each per-symbol analyst was called exactly once per candidate.
    assert agents.fundamental.analyze.call_count == len(candidates)
    assert agents.technical.analyze.call_count == len(candidates)
    assert agents.news.analyze.call_count == len(candidates)
    assert agents.industry.analyze.call_count == len(candidates)

    # Debate + risk run per-symbol after analyst convergence.
    assert agents.debate.run.call_count == len(candidates)
    assert agents.risk.review.call_count == len(candidates)

    # PM is a single batch call seeing every candidate.
    assert agents.pm.allocate.call_count == 1
    # Memory is fetched once before the PM call.
    assert agents.memory.get_context.call_count == 1

    # The PM mock returned one PMDecision per candidate; the orchestrator
    # surfaces them unchanged.
    assert isinstance(decisions, list)
    assert len(decisions) == len(candidates)
    assert all(isinstance(d, PMDecision) for d in decisions)
    assert {d.symbol for d in decisions} == set(candidates)

    # Verify the PM saw the converged per-symbol bundles, not just symbols.
    pm_kwargs = agents.pm.allocate.call_args.kwargs
    assert pm_kwargs["as_of"] == "2024-06-30"
    assert pm_kwargs["current_portfolio"] is None
    assert len(pm_kwargs["candidates"]) == len(candidates)
    for entry in pm_kwargs["candidates"]:
        assert entry["symbol"] in candidates
        assert entry["fundamental"] is not None
        assert entry["technical"] is not None
        assert entry["news"] is not None
        assert entry["industry"] is not None
        assert entry["debate"] is not None
        assert entry["risk"] is not None
