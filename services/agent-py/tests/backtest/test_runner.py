"""Tests for the point-in-time backtest runner.

The orchestrator and underlying agents are not exercised end-to-end here;
``app.backtest.runner.orchestrator_run`` is patched so we can assert
wiring (cutoff masking, cycle id, agent construction) without standing
up a real LangGraph or LLM.
"""
from __future__ import annotations

from datetime import date
from unittest.mock import MagicMock, patch

import duckdb
import pytest

from app.backtest.runner import (
    LLM_CUTOFF_BUFFER_DAYS,
    BacktestRun,
    _CutoffMaskedLLM,
    _generate_dates,
)
from app.data.sync import migrate
from app.schemas.decisions import PMDecision


def _make_run(llm_cutoff: date = date(2024, 4, 1)) -> BacktestRun:
    conn = duckdb.connect(":memory:")
    migrate(conn)
    llm = MagicMock()
    return BacktestRun(conn=conn, llm=llm, llm_cutoff_date=llm_cutoff)


def test_cutoff_buffer_rejects_recent_dates():
    run = _make_run(llm_cutoff=date(2024, 4, 1))
    # 2024-03-15 is < 60 days before 2024-04-01, must be rejected.
    with pytest.raises(ValueError, match="too recent vs LLM cutoff"):
        run.run_at(date(2024, 3, 15))


def test_run_at_invokes_orchestrator_with_masked_llm():
    run = _make_run(llm_cutoff=date(2024, 4, 1))
    decision_date = date(2022, 3, 15)
    expected = [
        PMDecision(
            symbol="600519.SH",
            action="buy",
            target_weight=0.05,
            confidence=70,
            rationale="ok",
            contributing_signals={"fundamental": "strong"},
        )
    ]

    captured: dict = {}

    def fake_orchestrator_run(conn, agents, *, as_of, cycle_id):
        captured["conn"] = conn
        captured["agents"] = agents
        captured["as_of"] = as_of
        captured["cycle_id"] = cycle_id
        return expected

    with patch(
        "app.backtest.runner.orchestrator_run",
        side_effect=fake_orchestrator_run,
    ) as mock_orch:
        decisions = run.run_at(decision_date)

    assert mock_orch.call_count == 1
    assert decisions == expected
    assert captured["cycle_id"] == "backtest_2022-03-15"
    assert captured["as_of"] == decision_date

    # Every analyst should hold a _CutoffMaskedLLM whose prefix is for the
    # decision date.  We probe one agent — they all share the same wrapper.
    agents = captured["agents"]
    masked = agents.fundamental.llm
    assert isinstance(masked, _CutoffMaskedLLM)
    assert "2022-03-15" in masked._prefix
    # All LLM-backed agents share the same masked client instance.
    for slot in ("fundamental", "technical", "news", "industry", "debate", "risk", "pm"):
        assert getattr(agents, slot).llm is masked


def test_run_window_monthly_yields_three_cycles():
    run = _make_run(llm_cutoff=date(2024, 4, 1))

    def fake_orchestrator_run(conn, agents, *, as_of, cycle_id):
        return [
            PMDecision(
                symbol="X",
                action="hold",
                target_weight=0.0,
                confidence=50,
                rationale="r",
                contributing_signals={},
            )
        ]

    with patch(
        "app.backtest.runner.orchestrator_run",
        side_effect=fake_orchestrator_run,
    ) as mock_orch:
        out = run.run_window(date(2022, 1, 1), date(2022, 3, 15), freq="monthly")

    assert mock_orch.call_count == 3
    assert sorted(out.keys()) == [
        date(2022, 1, 1),
        date(2022, 2, 1),
        date(2022, 3, 1),
    ]
    for decisions in out.values():
        assert len(decisions) == 1


def test_generate_dates_weekly():
    dates = list(_generate_dates(date(2022, 1, 1), date(2022, 1, 22), "weekly"))
    assert dates == [
        date(2022, 1, 1),
        date(2022, 1, 8),
        date(2022, 1, 15),
        date(2022, 1, 22),
    ]


def test_generate_dates_unsupported_freq():
    with pytest.raises(ValueError, match="unsupported freq"):
        list(_generate_dates(date(2022, 1, 1), date(2022, 1, 31), "daily"))


def test_buffer_constant_is_60_days():
    # Pin the constant so changes are deliberate.
    assert LLM_CUTOFF_BUFFER_DAYS == 60
