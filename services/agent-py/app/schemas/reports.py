from datetime import date
from typing import Literal

from pydantic import BaseModel, Field


class FundamentalReport(BaseModel):
    score: int = Field(..., ge=0, le=100)
    key_metrics: dict[str, float]
    concerns: list[str]
    thesis: str
    confidence: int = Field(..., ge=0, le=100)


class TechnicalReport(BaseModel):
    regime: Literal['trending', 'ranging', 'breakout', 'breakdown']
    signal_strength: int = Field(..., ge=0, le=100)
    key_levels: dict[str, float]
    indicators: dict[str, float]


class MaterialEvent(BaseModel):
    event_type: Literal['earnings', 'policy', 'mgmt_change', 'shareholder_change',
                        'lawsuit', 'fraud_allegation', 'partnership', 'other']
    date: date
    summary: str
    impact: Literal['positive', 'negative', 'neutral']


class NewsReport(BaseModel):
    sentiment: float = Field(..., ge=-1, le=1)
    material_events: list[MaterialEvent]
    red_flags: list[str]
    coverage_window_days: int


class IndustryReport(BaseModel):
    sector: str
    macro_tailwind: int = Field(..., ge=-3, le=3)
    peer_position: Literal['leader', 'top_quartile', 'middle', 'lagging']
    key_drivers: list[str]
