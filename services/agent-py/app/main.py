"""QuantAgent AI Agent Service — FastAPI shell.

Phase 1 self-trading workbench: this service owns the multi-agent pipeline.
The HTTP surface is intentionally small — `/healthz` for probes and
`/pipeline/run` to kick off a cycle.

The legacy SaaS-era endpoints (`/strategy`, `/analyze`, `/chat`) and their
7-role parallel graph (`stock_analysis_agent`) are retired in this commit;
see docs/superpowers/specs/2026-05-20-phase1-closeout-design.md §A3.
"""
from __future__ import annotations

import asyncio
import logging
import os
from datetime import date, datetime
from typing import Any

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".env"))

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

log = logging.getLogger("quantagent.pipeline_run")

app = FastAPI(title="QuantAgent Agent Service")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/healthz")
async def healthz() -> dict[str, Any]:
    return {"status": "ok", "llm": bool(os.getenv("ANTHROPIC_API_KEY"))}


class PipelineRunReq(BaseModel):
    as_of: date | None = None


class PipelineRunResp(BaseModel):
    cycle_id: str
    status: str


@app.post("/pipeline/run", response_model=PipelineRunResp)
async def pipeline_run(req: PipelineRunReq) -> PipelineRunResp:
    """Fire-and-forget pipeline trigger.

    Returns immediately with a fresh `cycle_id`; the orchestrator runs on
    the asyncio loop. The frontend polls `/api/v1/decisions?cycle_id=...`
    to detect when rows for this cycle land in the audit DB.

    No status endpoint, no cancel: a worker restart loses the in-flight
    cycle, which is acceptable for a single-user dev system. Failures
    surface in the agent-py log; the audit DB is the source of truth for
    "did the cycle complete".
    """
    cycle_id = f"cycle-{datetime.utcnow().strftime('%Y%m%d%H%M%S')}"
    as_of = req.as_of or date.today()
    asyncio.create_task(_run_pipeline_background(cycle_id, as_of))
    return PipelineRunResp(cycle_id=cycle_id, status="started")


async def _run_pipeline_background(cycle_id: str, as_of: date) -> None:
    """Open a fresh DuckDB conn, build the agent bundle, run the orchestrator.

    Runs in its own task; never raises into the request lifecycle. Any
    exception is logged with cycle_id for forensics.
    """
    # Imported lazily so the import graph is empty at FastAPI startup —
    # tests can `patch("app.main._run_pipeline_background")` without
    # dragging in anthropic / duckdb.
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

    try:
        conn = open_db()
        inner = LLMClient()
        llm = BudgetedLLMClient(
            inner, conn,
            monthly_cap_cny=float(os.getenv("LLM_BUDGET_CNY", "1000")),
        )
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
        decisions = await asyncio.to_thread(run, conn, agents, as_of, cycle_id)
        log.info("pipeline cycle %s complete: %d decisions for %s",
                 cycle_id, len(decisions), as_of)
    except Exception:
        log.exception("pipeline cycle %s failed for as_of=%s", cycle_id, as_of)
