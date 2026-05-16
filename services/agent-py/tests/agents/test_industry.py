"""Tests for the industry analyst — happy path + retry."""
from __future__ import annotations

from unittest.mock import MagicMock

from app.agents.industry import IndustryAnalyst
from app.schemas.reports import IndustryReport


_GOOD_JSON = (
    '{"sector": "白酒", "macro_tailwind": 1, "peer_position": "leader",'
    ' "key_drivers": ["消费升级", "高端品牌定价权"]}'
)


def test_industry_returns_valid_report():
    llm = MagicMock()
    llm.call.return_value = (_GOOD_JSON, {})
    analyst = IndustryAnalyst(llm)

    report = analyst.analyze(
        symbol="600519.SH",
        as_of="2024-06-30",
        sector="白酒",
        peer_metrics=[
            {"symbol": "000858.SZ", "roe": 0.22, "rev_growth": 0.12},
        ],
        macro_news=[
            {"title": "国常会强调促进消费", "publish_ts": "2024-06-15"},
        ],
    )

    assert isinstance(report, IndustryReport)
    assert report.sector == "白酒"
    assert report.macro_tailwind == 1
    assert report.peer_position == "leader"
    assert "消费升级" in report.key_drivers
    assert llm.call.call_count == 1


def test_industry_retries_on_invalid_json():
    llm = MagicMock()
    llm.call.side_effect = [
        ('{"sector": "x", "macro_tailwind": 9, "peer_position": "leader",'
         ' "key_drivers": []}', {}),  # tailwind out of [-3, 3]
        (_GOOD_JSON, {}),
    ]
    analyst = IndustryAnalyst(llm)

    report = analyst.analyze("600519.SH", "2024-06-30", "白酒", [], [])

    assert report.macro_tailwind == 1
    assert llm.call.call_count == 2
