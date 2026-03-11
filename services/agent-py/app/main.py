"""QuantAgent AI Agent Service — FastAPI + LangGraph."""

import os
from dotenv import load_dotenv

# Load .env from project root
load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".env"))

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.agents.strategy_agent import resolve_strategy
from app.agents.stock_analysis_agent import analyze_stock

app = FastAPI(title="QuantAgent Agent Service")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


def _get_llm():
    from langchain_openai import ChatOpenAI
    return ChatOpenAI(
        api_key=os.getenv("TOKEN", ""),
        base_url=os.getenv("URL", ""),
        model=os.getenv("MODEL", "qwen3-coder-plus"),
        temperature=0.3,
    )


@app.get("/healthz")
async def healthz():
    return {"status": "ok", "llm": bool(os.getenv("TOKEN"))}


# ── Strategy Agent ──

class StrategyReq(BaseModel):
    user_prompt: str
    symbol: str = ""
    interval: str = "1d"

@app.post("/strategy")
async def strategy_endpoint(req: StrategyReq):
    try:
        return await resolve_strategy(req.user_prompt, req.symbol, req.interval)
    except Exception as e:
        raise HTTPException(500, str(e))


# ── Stock Analysis (Multi-Agent with Iteration) ──

class AnalysisReq(BaseModel):
    symbol: str
    question: str = ""

@app.post("/analyze")
async def analyze_endpoint(req: AnalysisReq):
    try:
        return await analyze_stock(req.symbol, req.question)
    except Exception as e:
        raise HTTPException(500, str(e))


# ── Chat ──

class ChatMsg(BaseModel):
    role: str
    content: str

class ChatReq(BaseModel):
    messages: list[ChatMsg]

@app.post("/chat")
async def chat_endpoint(req: ChatReq):
    from langchain_core.messages import HumanMessage, SystemMessage, AIMessage
    llm = _get_llm()

    msgs = [SystemMessage(content="你是QuantAgent量化平台的AI助手。帮助用户理解量化策略和A股分析。简洁专业。")]
    for m in req.messages:
        if m.role == "user":
            msgs.append(HumanMessage(content=m.content))
        else:
            msgs.append(AIMessage(content=m.content))

    resp = await llm.ainvoke(msgs)
    return {"reply": resp.content, "actions": []}
