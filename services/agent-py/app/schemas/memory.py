from datetime import datetime

from pydantic import BaseModel


class PastCall(BaseModel):
    decision_ts: datetime
    action: str
    target_weight: float
    realized_pnl_pct: float | None
    rationale_excerpt: str


class MemoryContext(BaseModel):
    recent_calls_on_this_symbol: list[PastCall]
    similar_setup_outcomes: list[PastCall]
    pm_calibration: dict[str, float]
