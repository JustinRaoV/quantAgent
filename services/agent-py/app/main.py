"""
QuantAgent Python Agent Microservice
=====================================
FastAPI + LangChain/LangGraph powered AI agent service.

Endpoints:
  POST /strategy  — NL → backtest strategy resolution
  POST /analyze   — Multi-agent stock analysis (LangGraph)
  POST /chat      — General agent conversation
"""

import os
import time
from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

# Load .env from project root
load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".env"))

from app.llm_client import get_llm, is_llm_available
from app.agents.strategy_agent import resolve_strategy
from app.agents.stock_analysis_agent import analyze_stock


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup / shutdown events."""
    token = os.getenv("TOKEN", "")
    url = os.getenv("URL", "")
    model = os.getenv("MODEL", "qwen-plus")
    print(f"[agent-py] LLM configured: url={url[:30]}... model={model} token={'***'+token[-6:] if token else 'MISSING'}")
    yield
    print("[agent-py] shutting down")


app = FastAPI(
    title="QuantAgent AI Agent Service",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ────────────────────────── Health ──────────────────────────

@app.get("/healthz")
async def healthz():
    return {"status": "ok", "llm_available": is_llm_available()}


# ────────────────────────── DTOs ──────────────────────────

class StrategyRequest(BaseModel):
    user_prompt: str = Field(..., min_length=2, max_length=2000)
    symbol: str = ""
    interval: str = "1d"


class StrategyResponse(BaseModel):
    preset_id: str
    strategy_name: str
    explanation: str
    params: dict = {}
    symbols: list[str] = []
    interval: str = "1d"
    auto_execute: bool = False


class AnalysisRequest(BaseModel):
    symbol: str = Field(..., min_length=3, max_length=20)
    question: str = ""


class AgentStep(BaseModel):
    agent: str
    task: str
    output: str
    latency_ms: int


class AnalysisResponse(BaseModel):
    symbol: str
    research_report: str
    technical_report: str
    final_report: str
    agents: list[AgentStep]


class ChatMessage(BaseModel):
    role: str
    content: str


class ChatRequest(BaseModel):
    messages: list[ChatMessage]
    mode: str = "chat"
    symbol: str = ""


class SuggestedAction(BaseModel):
    type: str
    label: str
    data: dict = {}


class ChatResponse(BaseModel):
    reply: str
    actions: list[SuggestedAction] = []


# ────────────────────────── Endpoints ──────────────────────────

@app.post("/strategy", response_model=StrategyResponse)
async def strategy_endpoint(req: StrategyRequest):
    """Map natural language to a concrete backtest strategy via LLM."""
    if not is_llm_available():
        raise HTTPException(503, "LLM not configured. Set TOKEN and URL in .env")
    try:
        result = await resolve_strategy(req.user_prompt, req.symbol, req.interval)
        return result
    except Exception as e:
        raise HTTPException(500, f"Strategy agent error: {e}")


@app.post("/analyze", response_model=AnalysisResponse)
async def analyze_endpoint(req: AnalysisRequest):
    """Run multi-agent stock analysis (researcher → analyst → reporter)."""
    if not is_llm_available():
        raise HTTPException(503, "LLM not configured. Set TOKEN and URL in .env")
    try:
        result = await analyze_stock(req.symbol, req.question)
        return result
    except Exception as e:
        raise HTTPException(500, f"Analysis agent error: {e}")


@app.post("/chat", response_model=ChatResponse)
async def chat_endpoint(req: ChatRequest):
    """General-purpose agent conversation."""
    if not is_llm_available():
        return ChatResponse(reply="AI Agent 未配置。请在 .env 中设置 TOKEN 和 URL。")
    try:
        llm = get_llm()
        from langchain_core.messages import HumanMessage, SystemMessage, AIMessage

        system_msg = SystemMessage(content=CHAT_SYSTEM_PROMPT)
        messages = [system_msg]
        for m in req.messages:
            if m.role == "user":
                messages.append(HumanMessage(content=m.content))
            elif m.role == "assistant":
                messages.append(AIMessage(content=m.content))

        response = await llm.ainvoke(messages)
        reply = response.content

        actions = []
        if "回测" in reply or "策略" in reply:
            actions.append(SuggestedAction(
                type="create_backtest",
                label="🚀 创建回测任务",
                data={"href": "/quant/tasks/new"},
            ))

        return ChatResponse(reply=reply, actions=actions)
    except Exception as e:
        raise HTTPException(500, f"Chat error: {e}")


CHAT_SYSTEM_PROMPT = """你是QuantAgent智能量化平台的AI助手。你可以帮助用户:
1. 理解和创建量化回测策略 — 告诉用户可以使用"AI策略解析"功能
2. 分析A股个股 — 告诉用户可以使用"AI分析"功能
3. 解释技术指标和量化概念
4. 推荐适合的回测参数和策略

保持专业、简洁。回答中使用 markdown 格式。"""
