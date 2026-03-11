"""
Multi-Agent Stock Analysis — LangGraph with Parallel Graph + Agent Autonomy.

Graph structure (NOT a linear workflow):

                    ┌──────────────┐
          ┌────────▶│ 基本面研究员  │────────┐
          │         └──────────────┘        │
  START ──┤                                 ├──▶ 辩论主持人 ──┬──▶ 综合研判 ──▶ END
          │         ┌──────────────┐        │                │
          └────────▶│ 技术面分析师  │────────┘                │
                    └──────────────┘                         │
                         ▲                                   │
                         └───── REVISE (要求补充) ────────────┘

Key design:
  1. researcher + analyst run IN PARALLEL (fan-out / fan-in)
  2. Each agent has AUTONOMY — can self-reflect and decide to go deeper
  3. Moderator can send agents back for revision (graph cycle)
  4. NOT a linear pipeline — it's a real graph with conditional edges
"""

import os, time, asyncio, json, operator
from typing import TypedDict, Annotated
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage, SystemMessage
from langgraph.graph import StateGraph, START, END


def _model():
    return os.getenv("model") or os.getenv("MODEL") or "qwen3.5-plus"


def _llm(temp=0.4):
    return ChatOpenAI(
        api_key=os.getenv("TOKEN"), base_url=os.getenv("URL"),
        model=_model(), temperature=temp,
    )


# ────── State ──────

def merge_steps(a: list, b: list) -> list:
    """Reducer: concatenate step lists from parallel branches."""
    return a + b


class AnalysisState(TypedDict):
    symbol: str
    question: str
    fundamental: str          # 基本面分析
    technical: str            # 技术面分析
    moderator_feedback: str   # 主持人反馈
    revision_count: int
    final_report: str
    steps: Annotated[list, merge_steps]  # reducer for parallel merge


# ────── Agent: 基本面研究员 (autonomous) ──────

RESEARCHER_SYSTEM = """你是一位资深A股研究员，擅长基本面分析。

## 你的工作方式 (自主决策)
1. 先给出初步分析
2. 自我审视: 你的分析是否足够有深度？有没有遗漏关键风险？
3. 如果觉得不够，主动补充深入分析
4. 最终给出"确信度"(高/中/低)

## 分析维度 (自主选择重点)
- 主营业务与竞争壁垒
- 财务质量 (ROE/毛利率/现金流)
- 估值水平与行业对比
- 增长驱动与风险因子
- 行业政策与宏观环境

{revision}

要求: 有深度、有观点。给出你的确信度。800字以内。"""


async def researcher_node(state: AnalysisState) -> dict:
    t = time.time()
    revision = ""
    if state.get("moderator_feedback"):
        revision = f"\n\n## 主持人要求补充\n{state['moderator_feedback']}\n请针对反馈补充分析。"

    prompt = f"股票: {state['symbol']}"
    if state.get("question"):
        prompt += f"\n关注: {state['question']}"

    llm = _llm(0.3)
    resp = await llm.ainvoke([
        SystemMessage(content=RESEARCHER_SYSTEM.format(revision=revision)),
        HumanMessage(content=prompt),
    ])

    # Agent autonomy: self-reflection
    reflection = await llm.ainvoke([
        SystemMessage(content="你刚才给出了一份基本面分析。审视一下:有没有遗漏的关键点？如果有，补充1-2句。如果分析已充分，回复'分析完备'。50字以内。"),
        HumanMessage(content=resp.content),
    ])

    output = resp.content
    ref_text = reflection.content.strip()
    if "分析完备" not in ref_text:
        output += f"\n\n**[自主补充]** {ref_text}"

    ms = int((time.time() - t) * 1000)
    return {
        "fundamental": output,
        "steps": [{"agent": "researcher", "task": "基本面研究 (含自主反思)", "output": output[:80] + "...", "latency_ms": ms}],
    }


# ────── Agent: 技术面分析师 (autonomous) ──────

ANALYST_SYSTEM = """你是一位资深A股技术分析师。

## 你的工作方式 (自主决策)
1. 自主判断该股当前最适合用什么分析框架
2. 不需要面面俱到，选你认为最关键的2-3个维度深入分析
3. 自我评估: 给出"交易信号清晰度"(明确/模糊/矛盾)
4. 必须给出具体操作建议，不能含糊

## 可选分析工具 (自主选择)
- 均线系统 / MACD / RSI / 布林带 / 量价关系
- 趋势线 / 支撑压力位 / 形态分析
- 你认为最重要的就重点分析

{revision}

要求: 有观点、可操作。给出信号清晰度评估。800字以内。"""


async def analyst_node(state: AnalysisState) -> dict:
    t = time.time()
    revision = ""
    if state.get("moderator_feedback"):
        revision = f"\n\n## 主持人要求补充\n{state['moderator_feedback']}\n请针对反馈补充分析。"

    prompt = f"股票: {state['symbol']}"
    if state.get("question"):
        prompt += f"\n关注: {state['question']}"

    llm = _llm(0.3)
    resp = await llm.ainvoke([
        SystemMessage(content=ANALYST_SYSTEM.format(revision=revision)),
        HumanMessage(content=prompt),
    ])

    # Agent autonomy: decide if a strategy recommendation is needed
    strategy_check = await llm.ainvoke([
        SystemMessage(content="基于你的技术分析，从以下策略中选一个最适合该股当前状态的: ma_crossover, rsi_reversal, macd_signal, bollinger_band, volume_breakout, triple_ma。回复格式: '策略:xxx 理由:xxx'。30字以内。"),
        HumanMessage(content=resp.content),
    ])

    output = resp.content + f"\n\n**[策略推荐]** {strategy_check.content.strip()}"
    ms = int((time.time() - t) * 1000)
    return {
        "technical": output,
        "steps": [{"agent": "analyst", "task": "技术面分析 (含策略推荐)", "output": output[:80] + "...", "latency_ms": ms}],
    }


# ────── Agent: 辩论主持人 (routes the graph) ──────

MODERATOR_SYSTEM = """你是投研辩论主持人。你收到了两位分析师的报告。

你的职责:
1. 审视两份报告是否充分、深入
2. 两份报告的观点是否有明显矛盾需要解决
3. 决定是否需要让分析师补充

回复严格JSON:
{"decision": "SUFFICIENT" 或 "REVISE", "feedback": "如果REVISE说明需要补充什么(50字以内)"}

注意: 最多要求补充1次。如果已经是第二轮，必须回复SUFFICIENT。"""


async def moderator_node(state: AnalysisState) -> dict:
    t = time.time()
    llm = _llm(0.2)

    # Force SUFFICIENT if already revised once
    if state.get("revision_count", 0) >= 1:
        return {
            "moderator_feedback": "",
            "steps": [{"agent": "moderator", "task": "裁决: 直接通过 (已迭代1轮)", "output": "SUFFICIENT", "latency_ms": 0}],
        }

    resp = await llm.ainvoke([
        SystemMessage(content=MODERATOR_SYSTEM),
        HumanMessage(content=f"股票: {state['symbol']}\n\n## 基本面报告\n{state['fundamental']}\n\n## 技术面报告\n{state['technical']}"),
    ])

    text = resp.content.strip().removeprefix("```json").removesuffix("```").strip()
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        parsed = {"decision": "SUFFICIENT", "feedback": ""}

    decision = parsed.get("decision", "SUFFICIENT")
    feedback = parsed.get("feedback", "")
    ms = int((time.time() - t) * 1000)

    return {
        "moderator_feedback": feedback if decision == "REVISE" else "",
        "revision_count": state.get("revision_count", 0) + (1 if decision == "REVISE" else 0),
        "steps": [{"agent": "moderator", "task": f"裁决: {decision}", "output": feedback or "通过", "latency_ms": ms}],
    }


# ────── Agent: 综合研判 ──────

SYNTHESIS_SYSTEM = """基于多位分析师的充分讨论，给出最终投研结论。

## 基本面分析
{fundamental}

## 技术面分析
{technical}

请输出:
## 综合评级
(强烈推荐/推荐/中性/谨慎/回避 + 一句话理由)

## 多空核心分歧
(基本面和技术面的主要分歧，如有)

## 量化策略建议
(推荐: ma_crossover/rsi_reversal/macd_signal/bollinger_band/volume_breakout/triple_ma + 参数建议)

## 风险提示
(1-2个核心风险)

400字以内。"""


async def synthesizer_node(state: AnalysisState) -> dict:
    t = time.time()
    llm = _llm(0.3)
    resp = await llm.ainvoke([
        SystemMessage(content=SYNTHESIS_SYSTEM.format(fundamental=state["fundamental"], technical=state["technical"])),
        HumanMessage(content=f"综合分析 {state['symbol']}"),
    ])
    ms = int((time.time() - t) * 1000)
    return {
        "final_report": resp.content,
        "steps": [{"agent": "synthesizer", "task": "综合研判", "output": resp.content[:80] + "...", "latency_ms": ms}],
    }


# ────── Graph: dispatcher + routing ──────

async def dispatcher_node(state: AnalysisState) -> dict:
    """No-op node: just a routing point for fan-out."""
    return {}


def dispatch_analysts(state: AnalysisState) -> list:
    """Fan-out: send to both researchers in parallel."""
    from langgraph.types import Send
    return [Send("researcher", state), Send("analyst", state)]


def moderator_route(state: AnalysisState) -> str:
    """Route: if feedback exists → dispatcher (loop), else → synthesizer."""
    if state.get("moderator_feedback"):
        return "dispatcher"
    return "synthesizer"


# ────── Build Graph ──────

def build_graph():
    g = StateGraph(AnalysisState)

    g.add_node("dispatcher", dispatcher_node)
    g.add_node("researcher", researcher_node)
    g.add_node("analyst", analyst_node)
    g.add_node("moderator", moderator_node)
    g.add_node("synthesizer", synthesizer_node)

    # START → dispatcher → fan-out to researcher + analyst IN PARALLEL
    g.add_edge(START, "dispatcher")
    g.add_conditional_edges("dispatcher", dispatch_analysts)

    # Both → moderator (fan-in: waits for both)
    g.add_edge("researcher", "moderator")
    g.add_edge("analyst", "moderator")

    # Moderator → dispatcher (revision loop) OR synthesizer
    g.add_conditional_edges("moderator", moderator_route)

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
        "fundamental": "", "technical": "",
        "moderator_feedback": "", "revision_count": 0,
        "final_report": "", "steps": [],
    })
    return {
        "symbol": result["symbol"],
        "fundamental": result["fundamental"],
        "technical": result["technical"],
        "final_report": result["final_report"],
        "revision_count": result["revision_count"],
        "agents": result["steps"],
    }
