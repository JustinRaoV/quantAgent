"""
Stock Analysis Agent — Multi-Agent Pipeline via LangGraph.

Architecture:
  researcher_node → analyst_node → reporter_node

Each node is a specialized LLM agent. The LangGraph StateGraph orchestrates
the sequential pipeline, passing accumulated state between agents.
"""

import time
from typing import TypedDict, Annotated

from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import StateGraph, START, END

from app.llm_client import get_llm


# ────────────────────── State Schema ──────────────────────

class AnalysisState(TypedDict):
    """Shared state flowing through the multi-agent graph."""
    symbol: str
    question: str
    research_report: str
    technical_report: str
    final_report: str
    agents: list  # list of AgentStep dicts


# ────────────────────── Agent Prompts ──────────────────────

RESEARCHER_PROMPT = """你是QuantAgent的资深研究员。你的专长是A股市场的基本面研究。

请对给定股票进行以下维度的分析：
1. **公司概况**: 所属行业、主营业务、市场地位、竞争优势
2. **财务分析**: 盈利能力(ROE/净利率)、成长性(收入增速)、估值水平(PE/PB)
3. **行业趋势**: 行业发展阶段、政策支持/风险、行业空间
4. **风险因素**: 经营风险、行业风险、政策风险、估值风险

要求:
- 数据引用要尽可能具体
- 结论清晰，有明确的看多/看空/中性判断
- 500字以内"""

ANALYST_PROMPT = """你是QuantAgent的资深技术分析师。你的专长是A股技术面分析。

请对给定股票进行以下维度的分析：
1. **趋势判断**: 日线/周线级别的趋势方向，是否处于上升/下降/横盘通道
2. **关键价位**: 近期支撑位和压力位的估计
3. **技术指标**: 
   - 均线系统状态(多头/空头排列)
   - MACD位置与趋势
   - RSI超买超卖状况
   - 布林带位置
4. **量价关系**: 成交量配合度
5. **操作建议**: 短期(1-2周)和中期(1-3月)的具体操作建议

要求:
- 结合A股市场特点(T+1、涨跌停板等)
- 给出具体的操作建议而非模糊表述
- 500字以内"""

REPORTER_PROMPT = """你是QuantAgent的首席投研分析师。你需要综合两位同事的分析报告，给出最终投研结论。

你会收到:
- 研究员的基本面分析报告
- 技术分析师的技术面分析报告

请给出:

## 📊 综合分析
(综合两份报告的核心发现，指出基本面和技术面是否共振)

## ⭐ 投资评级
(明确给出: 强烈推荐 / 推荐 / 中性 / 谨慎 / 回避，并说明理由)

## 🤖 量化策略建议
(基于分析结果，推荐使用系统的哪个预设策略进行回测:
- ma_crossover: 双均线交叉 — 适合趋势明确的标的
- rsi_reversal: RSI反转 — 适合震荡行情
- macd_signal: MACD金叉死叉 — 适合中期趋势交易
- bollinger_band: 布林带回归 — 适合区间震荡
- volume_breakout: 放量突破 — 适合强势突破行情
- triple_ma: 三均线系统 — 适合稳健趋势跟踪
推荐具体的参数设置)

## ⚠️ 风险提示
(核心风险点，量化建议的止损位)

要求: 800字以内。专业、简洁、可操作。"""


# ────────────────────── Agent Nodes ──────────────────────

async def researcher_node(state: AnalysisState) -> AnalysisState:
    """Fundamental analysis agent."""
    llm = get_llm()
    t = time.time()

    user_msg = f"股票代码: {state['symbol']}"
    if state.get("question"):
        user_msg += f"\n用户特别关注: {state['question']}"

    messages = [
        SystemMessage(content=RESEARCHER_PROMPT),
        HumanMessage(content=user_msg),
    ]
    response = await llm.ainvoke(messages)
    latency = int((time.time() - t) * 1000)

    state["research_report"] = response.content
    state["agents"].append({
        "agent": "researcher",
        "task": "基本面与行业分析",
        "output": response.content[:100] + "...",
        "latency_ms": latency,
    })
    return state


async def analyst_node(state: AnalysisState) -> AnalysisState:
    """Technical analysis agent."""
    llm = get_llm()
    t = time.time()

    user_msg = f"股票代码: {state['symbol']}"
    if state.get("question"):
        user_msg += f"\n用户特别关注: {state['question']}"

    messages = [
        SystemMessage(content=ANALYST_PROMPT),
        HumanMessage(content=user_msg),
    ]
    response = await llm.ainvoke(messages)
    latency = int((time.time() - t) * 1000)

    state["technical_report"] = response.content
    state["agents"].append({
        "agent": "technical_analyst",
        "task": "技术面分析",
        "output": response.content[:100] + "...",
        "latency_ms": latency,
    })
    return state


async def reporter_node(state: AnalysisState) -> AnalysisState:
    """Chief analyst agent — synthesizes all reports."""
    llm = get_llm()
    t = time.time()

    synthesis_input = (
        f"股票: {state['symbol']}\n\n"
        f"## 研究员基本面报告\n{state['research_report']}\n\n"
        f"## 技术分析师报告\n{state['technical_report']}"
    )

    messages = [
        SystemMessage(content=REPORTER_PROMPT),
        HumanMessage(content=synthesis_input),
    ]
    response = await llm.ainvoke(messages)
    latency = int((time.time() - t) * 1000)

    state["final_report"] = response.content
    state["agents"].append({
        "agent": "reporter",
        "task": "综合研判与投资建议",
        "output": response.content[:100] + "...",
        "latency_ms": latency,
    })
    return state


# ────────────────────── Graph Construction ──────────────────────

def build_analysis_graph() -> StateGraph:
    """Build the multi-agent analysis pipeline graph."""
    graph = StateGraph(AnalysisState)

    # Add nodes
    graph.add_node("researcher", researcher_node)
    graph.add_node("analyst", analyst_node)
    graph.add_node("reporter", reporter_node)

    # Define edges: researcher → analyst → reporter
    graph.add_edge(START, "researcher")
    graph.add_edge("researcher", "analyst")
    graph.add_edge("analyst", "reporter")
    graph.add_edge("reporter", END)

    return graph.compile()


# Singleton compiled graph
_analysis_graph = None


def get_analysis_graph():
    global _analysis_graph
    if _analysis_graph is None:
        _analysis_graph = build_analysis_graph()
    return _analysis_graph


# ────────────────────── Public API ──────────────────────

async def analyze_stock(symbol: str, question: str = "") -> dict:
    """
    Run multi-agent stock analysis and return the combined result.
    """
    graph = get_analysis_graph()

    initial_state: AnalysisState = {
        "symbol": symbol,
        "question": question,
        "research_report": "",
        "technical_report": "",
        "final_report": "",
        "agents": [],
    }

    result = await graph.ainvoke(initial_state)

    return {
        "symbol": result["symbol"],
        "research_report": result["research_report"],
        "technical_report": result["technical_report"],
        "final_report": result["final_report"],
        "agents": result["agents"],
    }
