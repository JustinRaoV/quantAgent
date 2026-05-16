"""Fundamental Analyst — reads point-in-time financials, outputs structured score.

Template for tasks 5.3-5.5 (technical, news, industry). The shape is:

* a frozen ``PROMPT_VERSION`` string we stamp into the audit log so we can
  later attribute outcomes to specific prompt revisions;
* a ``SYSTEM_PROMPT`` that locks the model into JSON-only output matching a
  Pydantic schema;
* a ``USER_TEMPLATE`` that's filled per-call;
* an ``analyze()`` method with a single-shot retry loop — on the first
  schema-validation failure we feed the error back into the prompt and try
  once more; a second failure propagates so the orchestrator can decide
  whether to skip the symbol or abort the cycle.
"""
from __future__ import annotations

import json

from app.llm.budget import BudgetedLLMClient
from app.schemas.reports import FundamentalReport

PROMPT_VERSION = "fundamental-v1"

SYSTEM_PROMPT = """You are a senior equity analyst specialized in A-share fundamentals.
You will receive structured quarterly financials for ONE company. Your job:
1. Compute key ratios (ROE, net margin, revenue growth, debt/equity)
2. Identify concerns from the data ONLY (no speculation about future events)
3. Output a single JSON object matching the FundamentalReport schema:
{"score": 0-100, "key_metrics": {"roe": float, "net_margin": float, ...},
 "concerns": ["..."], "thesis": "2-3 sentences", "confidence": 0-100}

Rules:
- Output JSON only, no prose, no markdown fences
- "score" reflects fundamental health (100 = excellent), not buy/sell signal
- "concerns" must reference specific numbers from input (e.g., "ROE dropped from 18% to 9%")
- If a ratio cannot be computed (missing data), exclude it from key_metrics
"""

USER_TEMPLATE = """Symbol: {symbol}
As-of date: {as_of}

Quarterly financials (most recent first, point-in-time as known on {as_of}):
{financials_json}

Output the JSON now."""


class FundamentalAnalyst:
    """Wraps a budgeted LLM client and parses output into a typed report."""

    def __init__(self, llm: BudgetedLLMClient):
        self.llm = llm

    def analyze(
        self,
        symbol: str,
        as_of: str,
        financials: list[dict],
    ) -> FundamentalReport:
        user_msg = USER_TEMPLATE.format(
            symbol=symbol,
            as_of=as_of,
            financials_json=json.dumps(financials, default=str, ensure_ascii=False),
        )
        # Try once; retry once with feedback if schema validation fails.
        for attempt in range(2):
            text, _usage = self.llm.call(
                agent="fundamental",
                system=SYSTEM_PROMPT,
                user=user_msg,
            )
            try:
                return FundamentalReport.model_validate_json(text)
            except Exception as e:
                if attempt == 0:
                    user_msg += (
                        f"\n\nYour previous output failed schema validation: {e}\n"
                        "Return corrected JSON."
                    )
                else:
                    raise
        # Unreachable — the loop either returns or raises.
        raise RuntimeError("FundamentalAnalyst.analyze: exhausted retries without resolution")
