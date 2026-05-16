"""Typed state container for the LangGraph DAG.

Per-symbol agent outputs are merged into dicts keyed by symbol so that parallel
fan-out via ``langgraph.types.Send`` doesn't clobber sibling writes. The
``_merge_dict`` reducer is the LangGraph-recognized form for parallel-safe
updates.
"""
from __future__ import annotations

from datetime import date
from typing import Annotated, TypedDict

from app.schemas.decisions import DebateOutcome, PMDecision, RiskDecision
from app.schemas.reports import (
    FundamentalReport,
    IndustryReport,
    NewsReport,
    TechnicalReport,
)


def _merge_dict(a: dict, b: dict) -> dict:
    return {**a, **b}


class PipelineState(TypedDict):
    cycle_id: str
    as_of: date
    candidates: list[str]
    fundamental: Annotated[dict[str, FundamentalReport], _merge_dict]
    technical: Annotated[dict[str, TechnicalReport], _merge_dict]
    news: Annotated[dict[str, NewsReport], _merge_dict]
    industry: Annotated[dict[str, IndustryReport], _merge_dict]
    debate: Annotated[dict[str, DebateOutcome], _merge_dict]
    risk: Annotated[dict[str, RiskDecision], _merge_dict]
    decisions: list[PMDecision]
