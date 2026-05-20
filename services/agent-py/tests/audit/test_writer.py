"""Tests for the decision audit writer.

Two scenarios:
1. Multiple decisions persist with the right cycle_id, action, target_weight.
2. ``agent_inputs`` / ``agent_outputs`` JSON columns round-trip through DuckDB.
"""
from __future__ import annotations

import json

import duckdb

from app.audit.writer import write_decisions
from app.data.sync import migrate
from app.schemas.decisions import PMDecision


def _decision(symbol: str, action: str, weight: float) -> PMDecision:
    return PMDecision(
        symbol=symbol,
        action=action,
        target_weight=weight,
        confidence=70,
        rationale=f"rationale for {symbol}",
        contributing_signals={"fundamental": "strong"},
    )


def test_write_decisions_persists_rows():
    conn = duckdb.connect(":memory:")
    migrate(conn)

    decisions = [
        _decision("600519.SH", "buy", 0.07),
        _decision("000001.SZ", "hold", 0.0),
    ]
    write_decisions(
        conn,
        cycle_id="cycle-1",
        decisions=decisions,
        agent_inputs={},
        agent_outputs={},
        prompt_versions={"pm": "pm-v1", "fundamental": "fundamental-v1"},
        llm_models={"pm": "claude-sonnet"},
    )

    rows = conn.execute(
        "SELECT cycle_id, symbol, action, target_weight, prompt_version, llm_models "
        "FROM decisions ORDER BY symbol"
    ).fetchall()
    assert len(rows) == 2
    cycle_ids = {r[0] for r in rows}
    assert cycle_ids == {"cycle-1"}

    by_symbol = {r[1]: r for r in rows}
    assert by_symbol["600519.SH"][2] == "buy"
    assert by_symbol["600519.SH"][3] == 0.07
    assert by_symbol["000001.SZ"][2] == "hold"
    assert by_symbol["000001.SZ"][3] == 0.0

    # Prompt fingerprint is alphabetically sorted and pipe-joined for stability.
    expected_pv = "fundamental=fundamental-v1|pm=pm-v1"
    assert by_symbol["600519.SH"][4] == expected_pv
    assert by_symbol["000001.SZ"][4] == expected_pv

    # llm_models is stored as JSON text — DuckDB returns it as a string.
    models = json.loads(by_symbol["600519.SH"][5])
    assert models == {"pm": "claude-sonnet"}


def test_write_decisions_persists_confidence_column():
    conn = duckdb.connect(":memory:")
    migrate(conn)

    decisions = [
        PMDecision(
            symbol="600519.SH",
            action="buy",
            target_weight=0.07,
            confidence=82,
            rationale="conviction buy",
            contributing_signals={},
        ),
        PMDecision(
            symbol="000001.SZ",
            action="hold",
            target_weight=0.0,
            confidence=35,
            rationale="mixed signals",
            contributing_signals={},
        ),
    ]
    write_decisions(
        conn,
        cycle_id="cycle-c",
        decisions=decisions,
        agent_inputs={},
        agent_outputs={},
        prompt_versions={"pm": "pm-v1"},
        llm_models={"pm": "claude-sonnet"},
    )

    rows = conn.execute(
        "SELECT symbol, confidence FROM decisions ORDER BY symbol"
    ).fetchall()
    by_symbol = {r[0]: r[1] for r in rows}
    assert by_symbol == {"600519.SH": 82, "000001.SZ": 35}


def test_write_decisions_serializes_provenance():
    conn = duckdb.connect(":memory:")
    migrate(conn)

    sym = "600519.SH"
    inputs = {
        sym: {
            "fundamental": {"score": 70, "concerns": ["margin compression"]},
            "technical": {"regime": "trending", "signal_strength": 80},
        }
    }
    outputs = {
        sym: {
            "debate": {
                "bull_thesis": "growth re-acceleration",
                "bear_thesis": "valuation stretched",
            },
            "risk": {"verdict": "size_cap", "max_weight": 0.05},
        }
    }
    write_decisions(
        conn,
        cycle_id="cycle-2",
        decisions=[_decision(sym, "buy", 0.05)],
        agent_inputs=inputs,
        agent_outputs=outputs,
        prompt_versions={"pm": "pm-v1"},
        llm_models={"pm": "claude-sonnet"},
    )

    row = conn.execute(
        "SELECT agent_inputs, agent_outputs FROM decisions WHERE symbol = ?",
        [sym],
    ).fetchone()
    assert row is not None
    inputs_round_trip = json.loads(row[0])
    outputs_round_trip = json.loads(row[1])
    assert inputs_round_trip == inputs[sym]
    assert outputs_round_trip == outputs[sym]
