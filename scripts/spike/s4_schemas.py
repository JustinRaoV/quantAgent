"""Spike S4 draft Pydantic schemas — verbatim from spec §"AI Agent rebuild".

These schemas are the contract every LLM-calling agent must validate its
output against. The S4 spike exercises them with a mock LLM (no real network)
to surface fields that LLMs are likely to struggle with BEFORE Stage 4 owns
them in ``services/agent-py/app/schemas/``.

Source: ``docs/superpowers/specs/2026-05-14-self-trading-pivot-design.md``
lines 403–457. Any drift from that source must be reflected back into the
spec — the test suite locks the field set.

Note on ``DebateOutcome``: the spec splits the bull/bear debate across two
sequential LLM calls (Round-1 bull → Round-2 bear → optional Round-3 bull
rebuttal). For S4 schema-validation accounting we treat the consolidated
bull+bear pair as a single ``DebateOutcome`` artifact per ticker, which
matches the spec's wrapper definition and gives the math
"5 tickers × 8 schemas = 40 validations" claimed in the plan §S4. See the
S4 spike report for the bookkeeping breakdown.
"""

from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, Field


# ── Per-stock analyst outputs ────────────────────────────────────────────────


class FundamentalReport(BaseModel):
    score: int = Field(..., ge=0, le=100)
    key_metrics: dict[str, float]
    concerns: list[str]
    thesis: str
    confidence: int = Field(..., ge=0, le=100)


class TechnicalReport(BaseModel):
    regime: Literal["trending", "ranging", "breakout", "breakdown"]
    signal_strength: int = Field(..., ge=0, le=100)
    key_levels: dict[str, float]
    indicators: dict[str, float]


class MaterialEvent(BaseModel):
    event_type: Literal[
        "earnings",
        "policy",
        "mgmt_change",
        "shareholder_change",
        "lawsuit",
        "fraud_allegation",
        "partnership",
        "other",
    ]
    date: date
    summary: str
    impact: Literal["positive", "negative", "neutral"]


class NewsReport(BaseModel):
    sentiment: float = Field(..., ge=-1, le=1)
    material_events: list[MaterialEvent]
    red_flags: list[str]
    coverage_window_days: int


class IndustryReport(BaseModel):
    sector: str
    macro_tailwind: int = Field(..., ge=-3, le=3)
    peer_position: Literal["leader", "top_quartile", "middle", "lagging"]
    key_drivers: list[str]


class DebateOutcome(BaseModel):
    bull_thesis: str
    bull_target_pct: float
    bear_thesis: str
    bear_target_pct: float
    key_disagreement: str
    bull_final_confidence: int = Field(..., ge=0, le=100)
    bear_final_confidence: int = Field(..., ge=0, le=100)


class RiskDecision(BaseModel):
    verdict: Literal["pass", "size_cap", "veto"]
    max_weight: float | None
    reasons: list[str]
    hard_rule_violations: list[str]


class PMDecision(BaseModel):
    symbol: str
    action: Literal["buy", "sell", "hold"]
    target_weight: float = Field(..., ge=0, le=1)
    confidence: int = Field(..., ge=0, le=100)
    rationale: str
    contributing_signals: dict[str, str]


# Convenience: agent name → schema class. The S4 pipeline uses this to
# dispatch validation per agent slot.
AGENT_SCHEMA: dict[str, type[BaseModel]] = {
    "fundamental": FundamentalReport,
    "technical": TechnicalReport,
    "news": NewsReport,
    "industry": IndustryReport,
    "debate": DebateOutcome,
    "risk": RiskDecision,
    "pm": PMDecision,
}
