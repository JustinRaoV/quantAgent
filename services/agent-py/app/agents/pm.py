"""Portfolio Manager: batch allocator. ONE LLM call per cycle, NOT per-symbol.

The PM receives every candidate's bundle (analyst reports + debate +
risk decision), the memory context, and the current portfolio in a
single call, and emits a list of :class:`PMDecision` typed by symbol.

Pydantic v2's ``model_validate_json`` cannot bind a top-level JSON array
directly to a ``BaseModel``, so we ask the LLM for an object of the
form ``{"decisions": [PMDecision, ...]}`` and unwrap on the way out.
"""
from __future__ import annotations

import json
from typing import Any

from pydantic import BaseModel

from app.agents._common import call_with_schema_retry
from app.llm.budget import BudgetedLLMClient
from app.schemas.decisions import PMDecision
from app.schemas.memory import MemoryContext

PROMPT_VERSION = "pm-v1"

SYSTEM_PROMPT = """You are the Portfolio Manager. Allocate weights across the candidate symbols.
Constraints:
- Each target_weight in [0, 1]
- Sum of target_weights ≤ 1.0
- Respect risk officer's verdict: if 'veto', target_weight MUST be 0; if 'size_cap', target_weight ≤ max_weight
- Consider memory context: past calls + calibration

Output ONE JSON object of the form:
{"decisions": [
  {"symbol": str, "action": "buy"|"sell"|"hold", "target_weight": float, "confidence": int 0-100,
   "rationale": str, "contributing_signals": {"agent_name": "view"}},
  ...
]}

Output JSON only — no prose, no markdown fences."""

USER_TEMPLATE = """Cycle as_of: {as_of}

Per-candidate package (analyst reports + debate + risk decision):
{candidates}

Memory context (prior calls + calibration):
{memory}

Current portfolio (held positions):
{current_portfolio}

Output the JSON object now."""


class _PMBatch(BaseModel):
    """Wrapper schema so the retry helper can validate the array form."""

    decisions: list[PMDecision]


class PortfolioManager:
    """One-shot batch allocator across all cycle candidates."""

    def __init__(self, llm: BudgetedLLMClient):
        self.llm = llm

    def allocate(
        self,
        as_of: str,
        candidates: list[dict[str, Any]],
        memory: MemoryContext,
        current_portfolio: dict[str, float] | None = None,
    ) -> list[PMDecision]:
        user_msg = USER_TEMPLATE.format(
            as_of=as_of,
            candidates=json.dumps(candidates, default=str, ensure_ascii=False),
            memory=memory.model_dump_json(),
            current_portfolio=json.dumps(current_portfolio or {}, default=str),
        )
        batch = call_with_schema_retry(
            self.llm,
            agent="pm",
            system=SYSTEM_PROMPT,
            user=user_msg,
            schema=_PMBatch,
        )
        return batch.decisions
