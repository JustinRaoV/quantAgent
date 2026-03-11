"""
Multi-Agent Stock Analysis — 7 Roles, Parallel Graph, Config-Driven.

Graph (two parallel phases + sequential decision chain):

Phase 1 (并行研究):     financial ─┐
                         news     ─┼─→ Phase 2 (并行辩论): bull ─┐
                         technical ─┘                    bear ─┼─→ risk_officer → portfolio_manager → END
"""

import os, time, json
from typing import TypedDict, Annotated
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import StateGraph, START, END
from langgraph.types import Send


def _model():
    return os.getenv("model") or os.getenv("MODEL") or "qwen3.5-plus"


def _llm(temp=0.3):
    return ChatOpenAI(api_key=os.getenv("TOKEN"), base_url=os.getenv("URL"), model=_model(), temperature=temp)


# ────── State ──────

def _merge_dict(a: dict, b: dict) -> dict:
    return {**a, **b}

def _merge_list(a: list, b: list) -> list:
    return a + b


class State(TypedDict):
    symbol: str
    question: str
    reports: Annotated[dict, _merge_dict]   # {"financial": "...", "news": "...", ...}
    steps: Annotated[list, _merge_list]


# ────── Agent Configs ──────

AGENTS = {
    # Phase 1: parallel research
    "financial": {
        "label": "📊 财报分析师",
        "prompt": """你是财务分析师。基于公开财报数据，分析该股票：
- 核心财务指标 (ROE/净利率/营收增速/现金流)
- 盈利质量与可持续性
- 估值合理性 (PE/PB 与行业对比)
给出你的判断：财务健康度(优/良/中/差)。400字以内。""",
    },
    "news": {
        "label": "📰 新闻研究员",
        "prompt": """你是新闻与舆情研究员。分析该股票近期可能存在的：
- 重大新闻/政策变动
- 行业竞争格局变化
- 管理层动态/股东变化
- 市场情绪与资金面
给出舆情倾向(正面/中性/负面)。400字以内。""",
    },
    "technical": {
        "label": "📈 技术分析师",
        "prompt": """你是技术分析师。自主选择最适合当前行情的分析方法：
- 均线/MACD/RSI/布林带/量价 (自选重点)
- 趋势判断与关键价位
- 交易信号清晰度(明确/模糊/矛盾)
推荐一个量化策略: ma_crossover/rsi_reversal/macd_signal/bollinger_band/volume_breakout/triple_ma。
400字以内。""",
    },
    # Phase 2: parallel debate (reads phase 1)
    "bull": {
        "label": "🟢 乐观分析师",
        "prompt": """你是乐观分析师。基于研究报告，阐述看多逻辑：
{context}
- 2-3个核心看多理由
- 如果有悲观观点的前轮分析，需要针对性反驳
给出上涨目标价区间。300字以内。""",
    },
    "bear": {
        "label": "🔴 悲观分析师",
        "prompt": """你是悲观分析师。基于研究报告，挑战看多逻辑：
{context}
- 2-3个核心风险/看空理由
- 必须指出乐观分析中的逻辑漏洞
给出可能的下跌区间。300字以内。""",
    },
    # Phase 3: sequential
    "risk_officer": {
        "label": "🛡️ 首席风险官",
        "prompt": """你是首席风险官。审阅所有分析报告，评估：
{context}
- 最大回撤风险估计
- 黑天鹅场景 (1-2个)
- 仓位管理建议 (建议仓位占比)
- 风险等级(低/中/高/极高)
300字以内。""",
    },
    "portfolio_manager": {
        "label": "💼 投资经理",
        "prompt": """你是投资经理。基于全部分析做最终决策：
{context}
输出：
## 投资评级
(强烈推荐/推荐/中性/谨慎/回避)
## 核心逻辑 (50字)
## 操作建议 (具体、可执行)
## 推荐量化策略
(ma_crossover/rsi_reversal/macd_signal/bollinger_band/volume_breakout/triple_ma + 参数)
300字以内。""",
    },
}


# ────── Generic Agent Node Factory ──────

def _build_context(reports: dict) -> str:
    """Build context string from existing reports."""
    if not reports:
        return ""
    parts = []
    for name, content in reports.items():
        label = AGENTS.get(name, {}).get("label", name)
        parts.append(f"### {label}\n{content}")
    return "\n\n".join(parts)


def make_agent_node(name: str):
    """Factory: create a LangGraph node function for the given agent config."""
    cfg = AGENTS[name]

    async def node(state: State) -> dict:
        t = time.time()
        prompt_tpl = cfg["prompt"]
        ctx = _build_context(state.get("reports", {}))
        sys_prompt = prompt_tpl.format(context=ctx) if "{context}" in prompt_tpl else prompt_tpl

        user_msg = f"股票: {state['symbol']}"
        if state.get("question"):
            user_msg += f"\n关注: {state['question']}"

        resp = await _llm().ainvoke([SystemMessage(content=sys_prompt), HumanMessage(content=user_msg)])
        ms = int((time.time() - t) * 1000)

        return {
            "reports": {name: resp.content},
            "steps": [{"agent": name, "label": cfg["label"], "output": resp.content[:80] + "...", "latency_ms": ms}],
        }

    return node


# ────── Dispatcher Nodes ──────

async def phase1_dispatch(state: State) -> dict:
    return {}

def phase1_fanout(state: State) -> list:
    return [Send("financial", state), Send("news", state), Send("technical", state)]

async def phase2_dispatch(state: State) -> dict:
    return {}

def phase2_fanout(state: State) -> list:
    return [Send("bull", state), Send("bear", state)]


# ────── Build Graph ──────

def build_graph():
    g = StateGraph(State)

    # Register all agent nodes
    for name in AGENTS:
        g.add_node(name, make_agent_node(name))

    # Dispatcher nodes
    g.add_node("phase1_dispatch", phase1_dispatch)
    g.add_node("phase2_dispatch", phase2_dispatch)

    # Phase 1: parallel research (financial + news + technical)
    g.add_edge(START, "phase1_dispatch")
    g.add_conditional_edges("phase1_dispatch", phase1_fanout)

    # Fan-in → Phase 2 dispatch
    g.add_edge("financial", "phase2_dispatch")
    g.add_edge("news", "phase2_dispatch")
    g.add_edge("technical", "phase2_dispatch")

    # Phase 2: parallel debate (bull + bear)
    g.add_conditional_edges("phase2_dispatch", phase2_fanout)

    # Fan-in → risk_officer → portfolio_manager → END
    g.add_edge("bull", "risk_officer")
    g.add_edge("bear", "risk_officer")
    g.add_edge("risk_officer", "portfolio_manager")
    g.add_edge("portfolio_manager", END)

    return g.compile()


_graph = None

def get_graph():
    global _graph
    if _graph is None:
        _graph = build_graph()
    return _graph


async def analyze_stock(symbol: str, question: str = "") -> dict:
    result = await get_graph().ainvoke({
        "symbol": symbol, "question": question,
        "reports": {}, "steps": [],
    })
    return {
        "symbol": result["symbol"],
        "reports": result["reports"],
        "agents": result["steps"],
    }
