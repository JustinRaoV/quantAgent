"""Tests for the fundamental analyst.

Mocks ``BudgetedLLMClient`` directly — the analyst only depends on the
``.call()`` contract, not on the real Anthropic client. We exercise three
paths: happy, retry-then-succeed, retry-then-fail.
"""
from __future__ import annotations

from unittest.mock import MagicMock

import pytest

from app.agents.fundamental import FundamentalAnalyst
from app.schemas.reports import FundamentalReport


_GOOD_JSON = (
    '{"score": 75, "key_metrics": {"roe": 0.18, "net_margin": 0.32},'
    ' "concerns": ["毛利率两季度下滑"],'
    ' "thesis": "稳健增长，估值合理。", "confidence": 80}'
)


def test_fundamental_returns_valid_report():
    llm = MagicMock()
    llm.call.return_value = (_GOOD_JSON, {})
    analyst = FundamentalAnalyst(llm)

    report = analyst.analyze(
        symbol="600519.SH",
        as_of="2024-06-30",
        financials=[{"period": "2024-03-31", "net_profit": 1.5e10}],
    )

    assert isinstance(report, FundamentalReport)
    assert report.score == 75
    assert report.confidence == 80
    assert "毛利率两季度下滑" in report.concerns
    # Should call exactly once on the happy path.
    assert llm.call.call_count == 1


def test_fundamental_retries_on_invalid_json():
    llm = MagicMock()
    llm.call.side_effect = [
        ('{"score": "high"}', {}),  # invalid: score must be int + missing fields
        (_GOOD_JSON, {}),
    ]
    analyst = FundamentalAnalyst(llm)

    report = analyst.analyze("600519.SH", "2024-06-30", [])

    assert report.score == 75
    assert llm.call.call_count == 2
    # Second call must include the schema-feedback hint in the user prompt.
    second_call_kwargs = llm.call.call_args_list[1].kwargs
    assert "failed schema validation" in second_call_kwargs["user"]


def test_fundamental_two_failures_raises():
    llm = MagicMock()
    llm.call.side_effect = [
        ('{"score": "high"}', {}),
        ('not even json', {}),
    ]
    analyst = FundamentalAnalyst(llm)

    with pytest.raises(Exception):
        analyst.analyze("600519.SH", "2024-06-30", [])
    assert llm.call.call_count == 2
