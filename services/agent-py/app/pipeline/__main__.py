"""CLI: ``python -m app.pipeline --as-of YYYY-MM-DD``.

Opens the local DuckDB, builds the 8-agent bundle on top of a single
``BudgetedLLMClient``, and runs ``orchestrator.run`` for the given
as-of date. Prints the PM's decisions to stdout.

Mirrors :mod:`app.backtest.__main__` — same env contract
(``ANTHROPIC_API_KEY``, optional ``LLM_BUDGET_CNY``), same DuckDB path
resolution. Spends real LLM money; not for CI.
"""
from __future__ import annotations

import argparse
import os
from datetime import date

from app.agents.debate import Debate
from app.agents.fundamental import FundamentalAnalyst
from app.agents.industry import IndustryAnalyst
from app.agents.memory import MemoryAgent
from app.agents.news import NewsAnalyst
from app.agents.pm import PortfolioManager
from app.agents.risk import RiskOfficer
from app.agents.technical import TechnicalAnalyst
from app.data.sync import open_db
from app.llm.budget import BudgetedLLMClient
from app.llm.client import LLMClient
from app.pipeline.orchestrator import Agents, run


def _parse_date(s: str) -> date:
    if s == "today":
        return date.today()
    return date.fromisoformat(s)


def main() -> None:
    p = argparse.ArgumentParser(prog="python -m app.pipeline")
    p.add_argument(
        "--as-of",
        type=_parse_date,
        default=date.today(),
        help='Cycle date (YYYY-MM-DD or "today"); defaults to today',
    )
    p.add_argument(
        "--cycle-id",
        default=None,
        help="Optional cycle id for audit join; defaults to a fresh uuid4",
    )
    p.add_argument(
        "--monthly-cap-cny",
        type=float,
        default=float(os.getenv("LLM_BUDGET_CNY", "3000")),
        help="LLM monthly spend cap; matches BudgetedLLMClient default",
    )
    args = p.parse_args()

    conn = open_db()
    inner = LLMClient()  # reads ANTHROPIC_API_KEY from env
    llm = BudgetedLLMClient(inner, conn, monthly_cap_cny=args.monthly_cap_cny)
    agents = Agents(
        fundamental=FundamentalAnalyst(llm),
        technical=TechnicalAnalyst(llm),
        news=NewsAnalyst(llm),
        industry=IndustryAnalyst(llm),
        debate=Debate(llm),
        risk=RiskOfficer(llm),
        pm=PortfolioManager(llm),
        memory=MemoryAgent(conn),
    )

    decisions = run(conn, agents, as_of=args.as_of, cycle_id=args.cycle_id)
    print(f"Pipeline complete: {len(decisions)} decisions for {args.as_of}")
    for d in decisions:
        print(f"  {d.symbol}: action={d.action} target_weight={d.target_weight}")


if __name__ == "__main__":
    main()
