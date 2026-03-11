"""QuantAgent AI Agent Service — FastAPI + LangGraph."""

import os
from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".env"))

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from app.agents.strategy_agent import resolve_strategy
from app.agents.stock_analysis_agent import analyze_stock


def _model():
    return os.getenv("model") or os.getenv("MODEL") or "qwen3.5-plus"


app = FastAPI(title="QuantAgent Agent Service")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/healthz")
async def healthz():
    return {"status": "ok", "model": _model(), "llm": bool(os.getenv("TOKEN"))}


# ── Strategy ──
class StrategyReq(BaseModel):
    user_prompt: str
    symbol: str = ""
    interval: str = "1d"

@app.post("/strategy")
async def strategy_ep(req: StrategyReq):
    try:
        return await resolve_strategy(req.user_prompt, req.symbol, req.interval)
    except Exception as e:
        raise HTTPException(500, str(e))


# ── Analysis ──
class AnalysisReq(BaseModel):
    symbol: str
    question: str = ""

@app.post("/analyze")
async def analyze_ep(req: AnalysisReq):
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
async def chat_ep(req: ChatReq):
    from langchain_openai import ChatOpenAI
    from langchain_core.messages import HumanMessage, SystemMessage, AIMessage

    llm = ChatOpenAI(
        api_key=os.getenv("TOKEN"), base_url=os.getenv("URL"),
        model=_model(), temperature=0.3,
    )
    msgs = [SystemMessage(content="你是QuantAgent量化平台AI助手。简洁专业。")]
    for m in req.messages:
        msgs.append(HumanMessage(content=m.content) if m.role == "user" else AIMessage(content=m.content))

    resp = await llm.ainvoke(msgs)
    return {"reply": resp.content, "actions": []}
