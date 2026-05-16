"""Tests for the technical analyst — mirrors fundamental's mock pattern."""
from __future__ import annotations

from unittest.mock import MagicMock

from app.agents.technical import TechnicalAnalyst
from app.schemas.reports import TechnicalReport


_GOOD_JSON = (
    '{"regime": "breakout", "signal_strength": 72,'
    ' "key_levels": {"support": 95.0, "resistance": 110.0},'
    ' "indicators": {"rsi_14": 68.0, "macd_hist": 1.4}}'
)


def test_technical_returns_valid_report():
    llm = MagicMock()
    llm.call.return_value = (_GOOD_JSON, {})
    analyst = TechnicalAnalyst(llm)

    report = analyst.analyze(
        symbol="600519.SH",
        as_of="2024-06-30",
        ohlcv=[
            {"date": "2024-06-25", "open": 100.0, "high": 102.0, "low": 99.0, "close": 101.0, "volume": 1000}
        ],
        indicators={"rsi_14": 68.0, "macd_hist": 1.4, "ma20": 98.0, "ma50": 95.0},
    )

    assert isinstance(report, TechnicalReport)
    assert report.regime == "breakout"
    assert report.signal_strength == 72
    assert report.key_levels["support"] == 95.0
    assert llm.call.call_count == 1


def test_technical_retries_on_invalid_json():
    llm = MagicMock()
    llm.call.side_effect = [
        ('{"regime": "moonshot"}', {}),  # not in the regime literal
        (_GOOD_JSON, {}),
    ]
    analyst = TechnicalAnalyst(llm)

    report = analyst.analyze("600519.SH", "2024-06-30", [], {})

    assert report.regime == "breakout"
    assert llm.call.call_count == 2
