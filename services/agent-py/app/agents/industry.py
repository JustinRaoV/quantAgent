"""Industry Analyst — situates a name in its sector and macro context.

Same template as the other analyst agents. Inputs:
* the company's reported sector (string label)
* up to 5 peer companies with headline metrics (ROE, revenue growth, etc.)
* recent macro/policy news that touches the sector

Output: ``IndustryReport`` with a tailwind score in [-3, 3] and a peer
position label.
"""
from __future__ import annotations

import json

from app.llm.budget import BudgetedLLMClient
from app.schemas.reports import IndustryReport

PROMPT_VERSION = "industry-v1"

SYSTEM_PROMPT = """You are a sector strategist for A-share equities.
You will receive: (a) the target company's sector, (b) headline metrics for up
to 5 peers, and (c) recent macro/policy news touching the sector. Your job:
1. Score macro tailwind/headwind for the sector in [-3, 3]
   (-3 = severe headwind, 0 = neutral, +3 = strong tailwind)
2. Position the target company versus peers as exactly ONE of:
   "leader", "top_quartile", "middle", "lagging"
3. List the key drivers behind the sector outlook
4. Output a single JSON object matching the IndustryReport schema:
{"sector": "...",
 "macro_tailwind": -3..3,
 "peer_position": "leader|top_quartile|middle|lagging",
 "key_drivers": ["..."]}

Rules:
- Output JSON only, no prose, no markdown fences
- "macro_tailwind" must be an integer in [-3, 3]
- "peer_position" MUST be one of the four literals
- "key_drivers" should reference inputs (specific peer metrics or named news)
"""

USER_TEMPLATE = """Symbol: {symbol}
As-of date: {as_of}
Sector: {sector}

Peer comparison metrics:
{peer_metrics_json}

Recent macro/policy news:
{macro_news_json}

Output the JSON now."""


class IndustryAnalyst:
    def __init__(self, llm: BudgetedLLMClient):
        self.llm = llm

    def analyze(
        self,
        symbol: str,
        as_of: str,
        sector: str,
        peer_metrics: list[dict],
        macro_news: list[dict],
    ) -> IndustryReport:
        user_msg = USER_TEMPLATE.format(
            symbol=symbol,
            as_of=as_of,
            sector=sector,
            peer_metrics_json=json.dumps(peer_metrics, default=str, ensure_ascii=False),
            macro_news_json=json.dumps(macro_news, default=str, ensure_ascii=False),
        )
        for attempt in range(2):
            text, _usage = self.llm.call(
                agent="industry",
                system=SYSTEM_PROMPT,
                user=user_msg,
            )
            try:
                return IndustryReport.model_validate_json(text)
            except Exception as e:
                if attempt == 0:
                    user_msg += (
                        f"\n\nYour previous output failed schema validation: {e}\n"
                        "Return corrected JSON."
                    )
                else:
                    raise
        raise RuntimeError("IndustryAnalyst.analyze: exhausted retries without resolution")
