from datetime import date

import pytest
from pydantic import ValidationError

from app.schemas.reports import (
    FundamentalReport,
    IndustryReport,
    MaterialEvent,
    NewsReport,
    TechnicalReport,
)


def test_fundamental_score_in_range():
    report = FundamentalReport(
        score=75,
        key_metrics={"roe": 0.18, "pe": 22.5},
        concerns=["margin compression"],
        thesis="Strong franchise, modest debt.",
        confidence=80,
    )
    assert report.score == 75
    assert report.confidence == 80


def test_fundamental_score_out_of_range():
    with pytest.raises(ValidationError):
        FundamentalReport(
            score=150,
            key_metrics={},
            concerns=[],
            thesis="x",
            confidence=50,
        )


def test_technical_regime_literal():
    ok = TechnicalReport(
        regime="breakout",
        signal_strength=70,
        key_levels={"support": 10.0, "resistance": 12.5},
        indicators={"rsi": 62.0},
    )
    assert ok.regime == "breakout"

    with pytest.raises(ValidationError):
        TechnicalReport(
            regime="wibble",
            signal_strength=70,
            key_levels={},
            indicators={},
        )


def test_news_sentiment_in_range():
    ok = NewsReport(
        sentiment=-0.5,
        material_events=[],
        red_flags=[],
        coverage_window_days=30,
    )
    assert ok.sentiment == -0.5

    with pytest.raises(ValidationError):
        NewsReport(
            sentiment=1.5,
            material_events=[],
            red_flags=[],
            coverage_window_days=30,
        )


def test_material_event_impact_literal():
    ok = MaterialEvent(
        event_type="earnings",
        date=date(2026, 5, 1),
        summary="Q1 beat",
        impact="negative",
    )
    assert ok.impact == "negative"

    with pytest.raises(ValidationError):
        MaterialEvent(
            event_type="earnings",
            date=date(2026, 5, 1),
            summary="x",
            impact="spicy",
        )


def test_industry_macro_tailwind_range():
    ok = IndustryReport(
        sector="semiconductors",
        macro_tailwind=2,
        peer_position="leader",
        key_drivers=["AI capex"],
    )
    assert ok.macro_tailwind == 2

    with pytest.raises(ValidationError):
        IndustryReport(
            sector="semiconductors",
            macro_tailwind=5,
            peer_position="leader",
            key_drivers=[],
        )


def test_news_with_material_events():
    event = MaterialEvent(
        event_type="policy",
        date=date(2026, 4, 15),
        summary="New export controls",
        impact="negative",
    )
    report = NewsReport(
        sentiment=-0.2,
        material_events=[event],
        red_flags=["regulatory risk"],
        coverage_window_days=14,
    )
    assert len(report.material_events) == 1
    assert report.material_events[0].event_type == "policy"
