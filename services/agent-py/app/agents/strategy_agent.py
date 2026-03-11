"""Strategy Agent — NL → backtest strategy."""

import os, json
from langchain_openai import ChatOpenAI
from langchain_core.messages import HumanMessage, SystemMessage


def _model():
    return os.getenv("model") or os.getenv("MODEL") or "qwen3.5-plus"


SYSTEM = """你是量化策略解析AI。将用户的自然语言映射到一个预设策略。

可用策略: ma_crossover, rsi_reversal, macd_signal, bollinger_band, volume_breakout, triple_ma
常见股票: 茅台→600519.SH, 平安→601318.SH, 比亚迪→002594.SZ, 宁德时代→300750.SZ

严格返回JSON:
{"preset_id":"ID","strategy_name":"名称","explanation":"理由","params":{},"symbols":["代码"],"interval":"1d","auto_execute":true}"""


async def resolve_strategy(prompt: str, symbol: str = "", interval: str = "1d") -> dict:
    llm = ChatOpenAI(api_key=os.getenv("TOKEN"), base_url=os.getenv("URL"), model=_model(), temperature=0.1)
    resp = await llm.ainvoke([SystemMessage(content=SYSTEM), HumanMessage(content=prompt)])
    text = resp.content.strip().removeprefix("```json").removesuffix("```").strip()

    try:
        result = json.loads(text)
    except json.JSONDecodeError:
        result = {"preset_id": "ma_crossover", "strategy_name": "双均线交叉",
                  "explanation": f"解析失败: {text[:150]}", "params": {},
                  "symbols": [symbol] if symbol else [], "interval": interval, "auto_execute": False}

    valid = {"ma_crossover", "rsi_reversal", "macd_signal", "bollinger_band", "volume_breakout", "triple_ma"}
    if result.get("preset_id") not in valid:
        result["preset_id"] = "ma_crossover"
    if not result.get("symbols") and symbol:
        result["symbols"] = [symbol]
    if not result.get("interval"):
        result["interval"] = interval
    return result
