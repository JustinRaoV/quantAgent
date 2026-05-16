"""Point-in-time backtest runner.

Wraps :mod:`app.pipeline.orchestrator` with two backtest-only behaviors:

* All system prompts get :func:`app.backtest.prompts.cutoff_prefix` prepended
  so the LLM is told (imperfectly) to ignore post-cutoff knowledge.
* The wrapped LLM enforces a buffer against the model's own training cutoff
  -- we refuse to backtest within ``LLM_CUTOFF_BUFFER_DAYS`` of the cutoff.

PIT data fetching (financials/news/universe) is the responsibility of the
orchestrator's input-fetching layer; here we only wire the LLM and call
``run`` with a properly historical ``as_of``.
"""
from __future__ import annotations

from dataclasses import dataclass
from datetime import date, timedelta
from typing import Iterable

import duckdb

from app.backtest.prompts import cutoff_prefix
from app.llm.budget import BudgetedLLMClient
from app.pipeline.orchestrator import Agents, run as orchestrator_run
from app.schemas.decisions import PMDecision

LLM_CUTOFF_BUFFER_DAYS = 60


class _CutoffMaskedLLM:
    """Wraps a ``BudgetedLLMClient`` so every call's system prompt is prepended
    with the cutoff-masking prefix for the current decision date.

    The wrapper is per-cycle: ``BacktestRun`` creates one per ``run_at(d)``.
    """

    def __init__(self, inner: BudgetedLLMClient, decision_date: str):
        self._inner = inner
        self._prefix = cutoff_prefix(decision_date)

    def call(self, *, agent: str, system: str, user: str, **kw):
        return self._inner.call(
            agent=agent,
            system=self._prefix + "\n\n" + system,
            user=user,
            **kw,
        )


@dataclass
class BacktestRun:
    conn: duckdb.DuckDBPyConnection
    llm: BudgetedLLMClient
    llm_cutoff_date: date  # the LLM's own training cutoff (informational)

    def run_at(self, decision_date: date) -> list[PMDecision]:
        if decision_date > self.llm_cutoff_date - timedelta(days=LLM_CUTOFF_BUFFER_DAYS):
            raise ValueError(
                f"decision_date {decision_date} too recent vs LLM cutoff "
                f"{self.llm_cutoff_date} (buffer {LLM_CUTOFF_BUFFER_DAYS}d)"
            )
        masked = _CutoffMaskedLLM(self.llm, decision_date.isoformat())
        agents = self._build_agents(masked)
        return orchestrator_run(
            self.conn,
            agents,
            as_of=decision_date,
            cycle_id=f"backtest_{decision_date.isoformat()}",
        )

    def run_window(
        self, start: date, end: date, freq: str = "monthly"
    ) -> dict[date, list[PMDecision]]:
        out: dict[date, list[PMDecision]] = {}
        for d in _generate_dates(start, end, freq):
            out[d] = self.run_at(d)
        return out

    def _build_agents(self, masked_llm) -> Agents:
        # Lazy import to avoid heavy module load at import time.
        from app.agents.debate import Debate
        from app.agents.fundamental import FundamentalAnalyst
        from app.agents.industry import IndustryAnalyst
        from app.agents.memory import MemoryAgent
        from app.agents.news import NewsAnalyst
        from app.agents.pm import PortfolioManager
        from app.agents.risk import RiskOfficer
        from app.agents.technical import TechnicalAnalyst

        return Agents(
            fundamental=FundamentalAnalyst(masked_llm),
            technical=TechnicalAnalyst(masked_llm),
            news=NewsAnalyst(masked_llm),
            industry=IndustryAnalyst(masked_llm),
            debate=Debate(masked_llm),
            risk=RiskOfficer(masked_llm),
            pm=PortfolioManager(masked_llm),
            memory=MemoryAgent(self.conn),
        )


def _generate_dates(start: date, end: date, freq: str) -> Iterable[date]:
    if freq == "monthly":
        d = start
        while d <= end:
            yield d
            # Advance to roughly 30 days later, then snap to the 1st of the
            # next month to keep cycle cadence stable.
            year = d.year + (1 if d.month == 12 else 0)
            month = 1 if d.month == 12 else d.month + 1
            d = date(year, month, 1)
    elif freq == "weekly":
        d = start
        while d <= end:
            yield d
            d = d + timedelta(days=7)
    else:
        raise ValueError(f"unsupported freq {freq!r}; expected 'monthly' or 'weekly'")
