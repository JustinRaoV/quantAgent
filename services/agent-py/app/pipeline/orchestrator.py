"""LangGraph DAG wiring the 9 agents into a single ``run()`` function.

Phase-1 shape: a sequential graph
``START -> universe -> analysts -> debate -> risk -> pm -> END``.

The four per-symbol analysts (fundamental / technical / news / industry)
are run inside one ``analysts`` node that loops over the candidate list.
This is the "simpler shape" called out in the plan: it sidesteps the
``langgraph.types.Send`` fan-out API while keeping the wiring identical
from the caller's perspective. Per-symbol parallelism is an optimization
deferred past Phase 1; the value here is the convergence shape.

The PM is a single batch call after all per-symbol work converges, so
it sees every candidate's full bundle (analyst reports + debate +
risk decision + memory context) in one shot.
"""
from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import date
from typing import Any

import duckdb
from langgraph.graph import END, START, StateGraph

from app.agents.debate import Debate
from app.agents.fundamental import FundamentalAnalyst
from app.agents.industry import IndustryAnalyst
from app.agents.memory import MemoryAgent
from app.agents.news import NewsAnalyst
from app.agents.pm import PortfolioManager
from app.agents.risk import RiskOfficer
from app.agents.technical import TechnicalAnalyst
from app.agents.universe import select_universe
from app.pipeline.state import PipelineState
from app.schemas.decisions import PMDecision

# Default proposed weight handed to risk for soft review. PM may tune the
# final weight; the risk officer is consulted on a representative size so
# its hard-rule check (and soft critique) runs against a realistic figure.
DEFAULT_PROPOSED_WEIGHT = 0.05


@dataclass
class Agents:
    """Bundle of the 8 agents the orchestrator needs.

    All agents are constructed by the caller (with their own LLM clients
    and DB connections) and handed in as a single struct so the graph
    builder doesn't have to know how to wire each one. ``MemoryAgent`` is
    here too even though it's pure SQL (not LLM-backed) — the
    orchestrator queries it once before the PM batch call.
    """

    fundamental: FundamentalAnalyst
    technical: TechnicalAnalyst
    news: NewsAnalyst
    industry: IndustryAnalyst
    debate: Debate
    risk: RiskOfficer
    pm: PortfolioManager
    memory: MemoryAgent


def build_graph(conn: duckdb.DuckDBPyConnection, agents: Agents):
    """Compile and return a LangGraph ``StateGraph`` over :class:`PipelineState`.

    ``conn`` is used exclusively by the universe selector node — every
    agent already has its own connection (memory) or LLM client.
    """
    g = StateGraph(PipelineState)

    def universe_node(state: PipelineState) -> dict[str, Any]:
        candidates = select_universe(conn, state["as_of"], target_size=50)
        return {"candidates": candidates}

    def analysts_node(state: PipelineState) -> dict[str, Any]:
        # Sequential per-symbol fan-out across the four analysts. Data
        # plumbing (financials/OHLCV/news) is intentionally placeholder;
        # the orchestrator's job is wiring, not fetching. Stage-7 backtest
        # replay swaps in real reader-backed payloads via subclassing or
        # a wrapped agent.
        as_of_str = str(state["as_of"])
        fundamental: dict = {}
        technical: dict = {}
        news: dict = {}
        industry: dict = {}
        for sym in state["candidates"]:
            fundamental[sym] = agents.fundamental.analyze(sym, as_of_str, [])
            technical[sym] = agents.technical.analyze(sym, as_of_str, [], {})
            news[sym] = agents.news.analyze(sym, as_of_str, [])
            industry[sym] = agents.industry.analyze(sym, as_of_str, "", [], [])
        return {
            "fundamental": fundamental,
            "technical": technical,
            "news": news,
            "industry": industry,
        }

    def debate_node(state: PipelineState) -> dict[str, Any]:
        debates: dict = {}
        for sym in state["candidates"]:
            reports = {
                "fundamental": state["fundamental"].get(sym),
                "technical": state["technical"].get(sym),
                "news": state["news"].get(sym),
                "industry": state["industry"].get(sym),
            }
            debates[sym] = agents.debate.run(sym, reports)
        return {"debate": debates}

    def risk_node(state: PipelineState) -> dict[str, Any]:
        risks: dict = {}
        for sym in state["candidates"]:
            risks[sym] = agents.risk.review(
                symbol=sym,
                proposed_weight=DEFAULT_PROPOSED_WEIGHT,
                reports={
                    "fundamental": state["fundamental"].get(sym),
                    "technical": state["technical"].get(sym),
                    "news": state["news"].get(sym),
                    "industry": state["industry"].get(sym),
                },
                debate=state["debate"].get(sym),
                # Phase-1 placeholder: ST/suspended flags are not yet
                # tracked in the universe table. Stage 6+ will plumb
                # these through; for now no symbol is structurally
                # disqualified.
                flags={"is_st": False, "suspended": False},
            )
        return {"risk": risks}

    def pm_node(state: PipelineState) -> dict[str, Any]:
        # Memory context is fetched for the first candidate so the PM
        # has at least one reference point. The MemoryAgent's contract
        # surfaces calibration metrics that are symbol-independent, so
        # the choice of seed symbol only matters for the
        # recent_calls_on_this_symbol slice.
        if state["candidates"]:
            memory_ctx = agents.memory.get_context(state["candidates"][0])
        else:
            memory_ctx = agents.memory.get_context("")

        candidates_payload: list[dict[str, Any]] = []
        for sym in state["candidates"]:
            candidates_payload.append(
                {
                    "symbol": sym,
                    "fundamental": state["fundamental"].get(sym),
                    "technical": state["technical"].get(sym),
                    "news": state["news"].get(sym),
                    "industry": state["industry"].get(sym),
                    "debate": state["debate"].get(sym),
                    "risk": state["risk"].get(sym),
                }
            )
        decisions = agents.pm.allocate(
            as_of=str(state["as_of"]),
            candidates=candidates_payload,
            memory=memory_ctx,
            current_portfolio=None,
        )
        return {"decisions": decisions}

    g.add_node("universe", universe_node)
    g.add_node("analysts", analysts_node)
    g.add_node("debate", debate_node)
    g.add_node("risk", risk_node)
    g.add_node("pm", pm_node)

    g.add_edge(START, "universe")
    g.add_edge("universe", "analysts")
    g.add_edge("analysts", "debate")
    g.add_edge("debate", "risk")
    g.add_edge("risk", "pm")
    g.add_edge("pm", END)

    return g.compile()


def run(
    conn: duckdb.DuckDBPyConnection,
    agents: Agents,
    as_of: date,
    cycle_id: str | None = None,
) -> list[PMDecision]:
    """Execute the full pipeline for ``as_of`` and return the PM's decisions.

    ``cycle_id`` defaults to a fresh uuid4 — the audit writer (Task 6.3)
    expects every cycle to carry a stable id so all rows from one run
    can be joined.
    """
    graph = build_graph(conn, agents)
    initial: dict[str, Any] = {
        "cycle_id": cycle_id or str(uuid.uuid4()),
        "as_of": as_of,
        "candidates": [],
        "fundamental": {},
        "technical": {},
        "news": {},
        "industry": {},
        "debate": {},
        "risk": {},
        "decisions": [],
    }
    final = graph.invoke(initial)
    return final["decisions"]
