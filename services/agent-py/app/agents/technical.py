"""Technical Analyst — reads OHLCV + computed indicators, classifies regime.

Same shape as ``fundamental.py``: prompt-version stamp, JSON-only system
prompt locked to the ``TechnicalReport`` schema, one-shot retry with
schema-error feedback. The model's job is to (a) pick a regime label and
(b) name the support/resistance levels it sees in the input — not to forecast.
"""
from __future__ import annotations

import json

from app.llm.budget import BudgetedLLMClient
from app.schemas.reports import TechnicalReport

PROMPT_VERSION = "technical-v1"

SYSTEM_PROMPT = """You are a senior technical analyst for A-share equities.
You will receive ~60 trading days of OHLCV plus computed indicators (RSI, MACD,
MA20/MA50). Your job:
1. Classify the current regime as exactly ONE of: "trending", "ranging", "breakout", "breakdown"
2. Identify key support and resistance levels visible in the price action
3. Output a single JSON object matching the TechnicalReport schema:
{"regime": "trending|ranging|breakout|breakdown",
 "signal_strength": 0-100,
 "key_levels": {"support": float, "resistance": float, ...},
 "indicators": {"rsi_14": float, "macd_hist": float, ...}}

Rules:
- Output JSON only, no prose, no markdown fences
- "regime" MUST be one of the four literals — no synonyms, no other values
- "signal_strength" reflects conviction in the regime call (100 = textbook setup)
- "key_levels" must reference price values present in the input OHLCV range
- "indicators" should echo the input indicator values (or a subset) — do not invent
"""

USER_TEMPLATE = """Symbol: {symbol}
As-of date: {as_of}

OHLCV (last ~60 trading days, oldest first):
{ohlcv_json}

Computed indicators as of {as_of}:
{indicators_json}

Output the JSON now."""


class TechnicalAnalyst:
    def __init__(self, llm: BudgetedLLMClient):
        self.llm = llm

    def analyze(
        self,
        symbol: str,
        as_of: str,
        ohlcv: list[dict],
        indicators: dict,
    ) -> TechnicalReport:
        user_msg = USER_TEMPLATE.format(
            symbol=symbol,
            as_of=as_of,
            ohlcv_json=json.dumps(ohlcv, default=str, ensure_ascii=False),
            indicators_json=json.dumps(indicators, default=str, ensure_ascii=False),
        )
        for attempt in range(2):
            text, _usage = self.llm.call(
                agent="technical",
                system=SYSTEM_PROMPT,
                user=user_msg,
            )
            try:
                return TechnicalReport.model_validate_json(text)
            except Exception as e:
                if attempt == 0:
                    user_msg += (
                        f"\n\nYour previous output failed schema validation: {e}\n"
                        "Return corrected JSON."
                    )
                else:
                    raise
        raise RuntimeError("TechnicalAnalyst.analyze: exhausted retries without resolution")
