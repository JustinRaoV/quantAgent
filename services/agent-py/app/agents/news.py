"""News Analyst — extracts sentiment + material events + red flags from headlines.

Same template as ``fundamental.py`` / ``technical.py``. The model receives a
list of news items (title + abstract + timestamp) and produces a structured
``NewsReport``. Empty input is allowed: callers may have a symbol with no
recent coverage, in which case the analyst should report sentiment ~0 and
empty event/red-flag lists rather than fabricate news.
"""
from __future__ import annotations

import json

from app.llm.budget import BudgetedLLMClient
from app.schemas.reports import NewsReport

PROMPT_VERSION = "news-v1"

SYSTEM_PROMPT = """You are a news analyst for A-share equities.
You will receive a list of news items (title + abstract + publish timestamp)
covering a fixed window. Your job:
1. Score overall sentiment in [-1.0, 1.0] (negative -> positive)
2. Extract material events with type, date, one-sentence summary, and impact
3. Flag red flags (fraud allegations, mgmt issues, regulatory probes, etc.)
4. Output a single JSON object matching the NewsReport schema:
{"sentiment": -1..1,
 "material_events": [
   {"event_type": "earnings|policy|mgmt_change|shareholder_change|lawsuit|fraud_allegation|partnership|other",
    "date": "YYYY-MM-DD", "summary": "...", "impact": "positive|negative|neutral"}
 ],
 "red_flags": ["..."],
 "coverage_window_days": int}

Rules:
- Output JSON only, no prose, no markdown fences
- "sentiment" must be a float in [-1.0, 1.0]
- "event_type" and "impact" must be exactly one of the listed literals
- If the input list is empty, return sentiment=0.0 with empty events and red_flags
- "red_flags" should be SHORT phrases referencing the source headline, not speculation
"""

USER_TEMPLATE = """Symbol: {symbol}
As-of date: {as_of}
Coverage window (days): {coverage_window_days}

News items (newest first):
{news_json}

Output the JSON now."""


class NewsAnalyst:
    def __init__(self, llm: BudgetedLLMClient):
        self.llm = llm

    def analyze(
        self,
        symbol: str,
        as_of: str,
        news_items: list[dict],
        coverage_window_days: int = 30,
    ) -> NewsReport:
        user_msg = USER_TEMPLATE.format(
            symbol=symbol,
            as_of=as_of,
            coverage_window_days=coverage_window_days,
            news_json=json.dumps(news_items, default=str, ensure_ascii=False),
        )
        for attempt in range(2):
            text, _usage = self.llm.call(
                agent="news",
                system=SYSTEM_PROMPT,
                user=user_msg,
            )
            try:
                return NewsReport.model_validate_json(text)
            except Exception as e:
                if attempt == 0:
                    user_msg += (
                        f"\n\nYour previous output failed schema validation: {e}\n"
                        "Return corrected JSON."
                    )
                else:
                    raise
        raise RuntimeError("NewsAnalyst.analyze: exhausted retries without resolution")
