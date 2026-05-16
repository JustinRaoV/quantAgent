"""Risk officer: deterministic hard rules first, then AI soft judgment.

Two-layer review:

1. **Hard rules** (pure Python, no LLM): position-size cap, ST flag,
   suspension flag. Any violation short-circuits with a ``veto`` so we
   never spend tokens on a structurally disqualified trade.
2. **Soft AI judgment** runs only when the hard rules pass. The LLM may
   still emit ``size_cap`` (concerns acceptable smaller) or even a soft
   ``veto`` (thesis-level concerns), but cannot override hard rules.
"""
from __future__ import annotations

import json
from typing import Any

from app.agents._common import call_with_schema_retry
from app.llm.budget import BudgetedLLMClient
from app.schemas.decisions import RiskDecision

PROMPT_VERSION = "risk-v1"

# Per-name weight cap. Overridable via ``RiskOfficer(max_single_weight=...)``.
DEFAULT_MAX_SINGLE_WEIGHT = 0.10

SOFT_SYSTEM_PROMPT = """You are a senior risk officer reviewing a candidate trade. Hard rules have already been checked and passed.
Your job: identify SOFT concerns (thesis weakness, conflicting signals, regime mismatch).
Output ONE JSON object matching RiskDecision:
{"verdict": "pass" | "size_cap" | "veto",
 "max_weight": float | null,
 "reasons": ["..."],
 "hard_rule_violations": []}

Use "size_cap" with max_weight (e.g. 0.05) when concerns exist but the trade is acceptable smaller.
Use "veto" only when the soft concerns are severe.
hard_rule_violations must be empty (hard rules already passed)."""

SOFT_USER_TEMPLATE = """Symbol: {symbol}

Analyst reports:
{reports}

Debate outcome:
{debate}

Proposed weight: {proposed_weight}

Output the RiskDecision JSON now."""


class RiskOfficer:
    """Two-layer trade reviewer with deterministic hard rules + LLM soft layer."""

    def __init__(
        self,
        llm: BudgetedLLMClient,
        max_single_weight: float = DEFAULT_MAX_SINGLE_WEIGHT,
    ):
        self.llm = llm
        self.max_single_weight = max_single_weight

    def review(
        self,
        symbol: str,
        proposed_weight: float,
        reports: dict[str, Any],
        debate: dict[str, Any],
        flags: dict[str, bool],
    ) -> RiskDecision:
        violations = self._hard_rules(proposed_weight, flags)
        if violations:
            return RiskDecision(
                verdict="veto",
                max_weight=None,
                reasons=["Hard-rule veto: " + "; ".join(violations)],
                hard_rule_violations=violations,
            )
        return call_with_schema_retry(
            self.llm,
            agent="risk",
            system=SOFT_SYSTEM_PROMPT,
            user=SOFT_USER_TEMPLATE.format(
                symbol=symbol,
                proposed_weight=proposed_weight,
                reports=json.dumps(reports, default=str, ensure_ascii=False),
                debate=json.dumps(debate, default=str, ensure_ascii=False),
            ),
            schema=RiskDecision,
        )

    def _hard_rules(self, proposed_weight: float, flags: dict[str, bool]) -> list[str]:
        v: list[str] = []
        if proposed_weight > self.max_single_weight:
            v.append(
                f"weight {proposed_weight} > max {self.max_single_weight}"
            )
        if flags.get("is_st"):
            v.append("ST stock")
        if flags.get("suspended"):
            v.append("suspended")
        return v
