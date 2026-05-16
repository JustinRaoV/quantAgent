"""Bull/Bear sequential 3-round debate, synthesizing a ``DebateOutcome``.

The structure follows the design spec:

* Round 1 — Bull writes the initial thesis from the analyst reports.
* Round 2 — Bear sees Bull's thesis and writes a rebuttal.
* Round 3 — Bull sees Bear's rebuttal and writes a defense / concession.
* Synthesis — a moderator (run on the higher-tier ``bear`` model) collapses
  the three rounds into a typed :class:`DebateOutcome`.

Rounds 1-3 are free-text; only the synthesis step is schema-validated, so
that the debaters are free to argue without fighting JSON formatting.
"""
from __future__ import annotations

import json
from typing import Any

from app.agents._common import call_with_schema_retry
from app.llm.budget import BudgetedLLMClient
from app.schemas.decisions import DebateOutcome

PROMPT_VERSION = "debate-v1"

BULL_R1_SYS = (
    "You are a Bull analyst. Argue why this stock is a strong buy. "
    "Cite specific numbers from the analyst reports."
)
BULL_R1_USER = """Symbol: {symbol}

Analyst reports (JSON):
{reports}

Write your initial bull thesis (3-5 sentences). Be specific."""

BEAR_R2_SYS = (
    "You are a Bear analyst. Rebut the Bull's specific claims and present "
    "the bear case. Cite specific numbers."
)
BEAR_R2_USER = """Symbol: {symbol}

Analyst reports (JSON):
{reports}

Bull's initial thesis:
{bull_initial}

Rebut Bull's specific claims and present your bear thesis (3-5 sentences)."""

BULL_R3_SYS = (
    "You are a Bull analyst defending your initial thesis after seeing "
    "the Bear's rebuttal. Defend specific points or concede where Bear "
    "is right."
)
BULL_R3_USER = """Symbol: {symbol}

Your initial bull thesis:
{bull_initial}

Bear's rebuttal:
{bear_rebut}

Write your final bull defense (3-5 sentences). Be specific about which Bear points you concede vs. defend."""

SYNTHESIS_SYS = """You are a neutral moderator. Given a 3-round debate, output ONE JSON object matching the DebateOutcome schema:
{"bull_thesis": str, "bull_target_pct": float, "bear_thesis": str, "bear_target_pct": float,
 "key_disagreement": str, "bull_final_confidence": int (0-100), "bear_final_confidence": int (0-100)}

Output JSON only. bull_thesis = the bull's final position. bear_thesis = the bear's rebuttal stance.
bull_target_pct = the percentage upside Bull predicts (positive). bear_target_pct = the percentage downside Bear predicts (typically negative or zero)."""

SYNTHESIS_USER = """Symbol: {symbol}

Bull initial thesis:
{bull_initial}

Bear rebuttal:
{bear_rebut}

Bull final defense:
{bull_final}

Output the DebateOutcome JSON now."""


class Debate:
    """Runs the 3-round bull/bear debate and returns a typed outcome."""

    def __init__(self, llm: BudgetedLLMClient):
        self.llm = llm

    def run(self, symbol: str, reports: dict[str, Any]) -> DebateOutcome:
        reports_json = json.dumps(reports, default=str, ensure_ascii=False)

        bull_initial, _ = self.llm.call(
            agent="bull",
            system=BULL_R1_SYS,
            user=BULL_R1_USER.format(symbol=symbol, reports=reports_json),
        )
        bear_rebut, _ = self.llm.call(
            agent="bear",
            system=BEAR_R2_SYS,
            user=BEAR_R2_USER.format(
                symbol=symbol,
                reports=reports_json,
                bull_initial=bull_initial,
            ),
        )
        bull_final, _ = self.llm.call(
            agent="bull",
            system=BULL_R3_SYS,
            user=BULL_R3_USER.format(
                symbol=symbol,
                bull_initial=bull_initial,
                bear_rebut=bear_rebut,
            ),
        )
        # Synthesis runs on the higher-tier ``bear`` model so the moderator
        # has the strongest reasoning available to fold three rounds into
        # the typed outcome.
        return call_with_schema_retry(
            self.llm,
            agent="bear",
            system=SYNTHESIS_SYS,
            user=SYNTHESIS_USER.format(
                symbol=symbol,
                bull_initial=bull_initial,
                bear_rebut=bear_rebut,
                bull_final=bull_final,
            ),
            schema=DebateOutcome,
        )
