from typing import Literal

from pydantic import BaseModel, Field


class DebateOutcome(BaseModel):
    bull_thesis: str
    bull_target_pct: float
    bear_thesis: str
    bear_target_pct: float
    key_disagreement: str
    bull_final_confidence: int = Field(..., ge=0, le=100)
    bear_final_confidence: int = Field(..., ge=0, le=100)


class RiskDecision(BaseModel):
    verdict: Literal['pass', 'size_cap', 'veto']
    max_weight: float | None
    reasons: list[str]
    hard_rule_violations: list[str]


class PMDecision(BaseModel):
    symbol: str
    action: Literal['buy', 'sell', 'hold']
    target_weight: float = Field(..., ge=0, le=1)
    confidence: int = Field(..., ge=0, le=100)
    rationale: str
    contributing_signals: dict[str, str]
