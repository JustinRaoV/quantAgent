"""Tests for the news analyst — happy path + empty-input edge case + retry."""
from __future__ import annotations

from unittest.mock import MagicMock

from app.agents.news import NewsAnalyst
from app.schemas.reports import NewsReport


_GOOD_JSON = (
    '{"sentiment": 0.4,'
    ' "material_events": ['
    '   {"event_type": "earnings", "date": "2024-04-30",'
    '    "summary": "Q1 net profit beat by 12%", "impact": "positive"}'
    ' ],'
    ' "red_flags": [],'
    ' "coverage_window_days": 30}'
)

_EMPTY_JSON = (
    '{"sentiment": 0.0, "material_events": [], "red_flags": [],'
    ' "coverage_window_days": 30}'
)


def test_news_returns_valid_report():
    llm = MagicMock()
    llm.call.return_value = (_GOOD_JSON, {})
    analyst = NewsAnalyst(llm)

    report = analyst.analyze(
        symbol="600519.SH",
        as_of="2024-06-30",
        news_items=[
            {"title": "Q1 results beat", "abstract": "Profit +12%", "publish_ts": "2024-04-30"}
        ],
    )

    assert isinstance(report, NewsReport)
    assert report.sentiment == 0.4
    assert len(report.material_events) == 1
    assert report.material_events[0].event_type == "earnings"
    assert llm.call.call_count == 1


def test_news_handles_empty_input():
    """No news items still produces a valid report with sentiment=0."""
    llm = MagicMock()
    llm.call.return_value = (_EMPTY_JSON, {})
    analyst = NewsAnalyst(llm)

    report = analyst.analyze("600519.SH", "2024-06-30", news_items=[])

    assert report.sentiment == 0.0
    assert report.material_events == []
    assert report.red_flags == []
    assert report.coverage_window_days == 30


def test_news_retries_on_invalid_json():
    llm = MagicMock()
    llm.call.side_effect = [
        ('{"sentiment": 5.0}', {}),  # out of [-1, 1] range
        (_GOOD_JSON, {}),
    ]
    analyst = NewsAnalyst(llm)

    report = analyst.analyze("600519.SH", "2024-06-30", news_items=[])

    assert report.sentiment == 0.4
    assert llm.call.call_count == 2
