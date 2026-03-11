"""
Multi-Agent Stock Analysis — LangGraph with Iterative Debate.

Architecture (with iteration):
  1. Bull Analyst: writes bullish analysis
  2. Bear Analyst: writes bearish counter-analysis  
  3. Moderator: decides if debate needs another round or is converged
  4. If not converged → loop back to step 1 (max 2 rounds)
  5. Final Synthesizer: produces actionable report

This creates a real multi-agent debate where agents challenge
each other's views before reaching a consensus.
"""

import os, time
from typing import TypedDict
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import StateGraph, START, END


class DebateState(TypedDict):
    symbol: str
    question: str
    bull_analysis: str
    bear_analysis: str
    debate_round: int
    converged: bool
    final_report: str
    steps: list  # agent execution trace


def _llm():
    return ChatOpenAI(
        api_key=os.getenv("TOKEN"), base_url=os.getenv("URL"),
        model=os.getenv("MODEL", "qwen3-coder-plus"), temperature=0.4,
    )


BULL_PROMPT = """你是一位看多分析师。对给定股票给出看多分析。
{context}
要求: 300字以内，列出2-3个核心看多理由。如果有前一轮看空分析师的观点，你需要针对性反驳。"""

BEAR_PROMPT = """你是一位看空分析师。对给定股票给出看空分析。
{context}
要求: 300字以内，列出2-3个核心风险/看空理由。你需要针对性挑战看多分析师的观点。"""

MODERATOR_PROMPT = """你是辩论主持人。判断以下多空分析是否已经充分覆盖了关键观点。

看多观点:
{bull}

看空观点:
{bear}

如果双方已充分讨论（各自回应了对方的核心论点），回复"CONVERGED"。
如果还有重要遗漏需要继续辩论，回复"CONTINUE"并说明需要补充什么。
只回复一个词: CONVERGED 或 CONTINUE"""

SYNTHESIS_PROMPT = """基于以下多空辩论，给出最终投研结论。

## 看多分析
{bull}

## 看空分析  
{bear}

请输出:
## 综合评级
(强烈推荐/推荐/中性/谨慎/回避)

## 核心逻辑
(综合多空观点，50字)

## 量化建议
(推荐一个回测策略: ma_crossover/rsi_reversal/macd_signal/bollinger_band/volume_breakout/triple_ma，说明理由)

## 风险提示
(最重要的1-2个风险)

300字以内。"""


async def bull_node(state: DebateState) -> DebateState:
    t = time.time()
    ctx = f"股票: {state['symbol']}"
    if state["debate_round"] > 0:
        ctx += f"\n\n上一轮看空观点(你需要反驳):\n{state['bear_analysis']}"

    llm = _llm()
    resp = await llm.ainvoke([
        SystemMessage(content=BULL_PROMPT.format(context=ctx)),
        HumanMessage(content=f"分析 {state['symbol']}" + (f" {state['question']}" if state.get("question") else "")),
    ])
    state["bull_analysis"] = resp.content
    state["steps"].append({"agent": f"bull_analyst_r{state['debate_round']}", "task": "看多分析",
                           "output": resp.content[:80] + "...", "latency_ms": int((time.time() - t) * 1000)})
    return state


async def bear_node(state: DebateState) -> DebateState:
    t = time.time()
    ctx = f"股票: {state['symbol']}\n\n看多分析师观点(你需要挑战):\n{state['bull_analysis']}"

    llm = _llm()
    resp = await llm.ainvoke([
        SystemMessage(content=BEAR_PROMPT.format(context=ctx)),
        HumanMessage(content=f"分析 {state['symbol']}" + (f" {state['question']}" if state.get("question") else "")),
    ])
    state["bear_analysis"] = resp.content
    state["steps"].append({"agent": f"bear_analyst_r{state['debate_round']}", "task": "看空分析",
                           "output": resp.content[:80] + "...", "latency_ms": int((time.time() - t) * 1000)})
    return state


async def moderator_node(state: DebateState) -> DebateState:
    t = time.time()
    llm = _llm()
    resp = await llm.ainvoke([
        SystemMessage(content=MODERATOR_PROMPT.format(bull=state["bull_analysis"], bear=state["bear_analysis"])),
        HumanMessage(content="判断辩论是否充分"),
    ])

    decision = resp.content.strip().upper()
    state["converged"] = "CONVERGED" in decision or state["debate_round"] >= 1  # max 2 rounds
    state["debate_round"] += 1
    state["steps"].append({"agent": "moderator", "task": f"辩论裁判 (round {state['debate_round']})",
                           "output": decision[:80], "latency_ms": int((time.time() - t) * 1000)})
    return state


async def synthesizer_node(state: DebateState) -> DebateState:
    t = time.time()
    llm = _llm()
    resp = await llm.ainvoke([
        SystemMessage(content=SYNTHESIS_PROMPT.format(bull=state["bull_analysis"], bear=state["bear_analysis"])),
        HumanMessage(content=f"综合分析 {state['symbol']}"),
    ])
    state["final_report"] = resp.content
    state["steps"].append({"agent": "synthesizer", "task": "综合研判",
                           "output": resp.content[:80] + "...", "latency_ms": int((time.time() - t) * 1000)})
    return state


def should_continue(state: DebateState) -> str:
    """Route: if debate converged → synthesize, else → another round."""
    return "synthesizer" if state["converged"] else "bull"


def build_graph():
    g = StateGraph(DebateState)
    g.add_node("bull", bull_node)
    g.add_node("bear", bear_node)
    g.add_node("moderator", moderator_node)
    g.add_node("synthesizer", synthesizer_node)

    g.add_edge(START, "bull")
    g.add_edge("bull", "bear")
    g.add_edge("bear", "moderator")
    g.add_conditional_edges("moderator", should_continue, {"bull": "bull", "synthesizer": "synthesizer"})
    g.add_edge("synthesizer", END)
    return g.compile()


_graph = None

def get_graph():
    global _graph
    if _graph is None:
        _graph = build_graph()
    return _graph


async def analyze_stock(symbol: str, question: str = "") -> dict:
    graph = get_graph()
    result = await graph.ainvoke({
        "symbol": symbol, "question": question,
        "bull_analysis": "", "bear_analysis": "",
        "debate_round": 0, "converged": False,
        "final_report": "", "steps": [],
    })
    return {
        "symbol": result["symbol"],
        "bull_analysis": result["bull_analysis"],
        "bear_analysis": result["bear_analysis"],
        "final_report": result["final_report"],
        "debate_rounds": result["debate_round"],
        "agents": result["steps"],
    }
