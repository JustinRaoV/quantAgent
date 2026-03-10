"""
Strategy Agent — Natural Language → Backtest Strategy Resolution.

Uses LangChain structured output to reliably map user intent to one of
the 6 built-in preset strategies with extracted parameters.
"""

import json
from typing import Optional

from langchain_core.messages import HumanMessage, SystemMessage
from pydantic import BaseModel, Field

from app.llm_client import get_llm


SYSTEM_PROMPT = """你是QuantAgent的核心策略AI助手。

你的工作是理解用户的自然语言策略描述，将其映射到系统内置的量化策略引擎。

## 系统内置策略

| ID | 名称 | 说明 | 可调参数 |
|----|------|------|----------|
| ma_crossover | 双均线交叉 | 短MA上穿长MA买入，下穿卖出 | short_ma(默认5), long_ma(默认20) |
| rsi_reversal | RSI反转 | RSI<超卖线买入，>超买线卖出 | period(默认14), oversold(默认30), overbought(默认70) |
| macd_signal | MACD金叉死叉 | DIF上穿DEA买入，下穿卖出 | fast(默认12), slow(默认26), signal(默认9) |
| bollinger_band | 布林带回归 | 触及下轨买入，上轨卖出 | period(默认20), std_dev(默认2.0) |
| volume_breakout | 放量突破 | 量>均量N倍且创新高买入 | vol_ratio(默认2.0), lookback(默认20) |
| triple_ma | 三均线系统 | MA5>MA10>MA30多头排列买入 | ma1(默认5), ma2(默认10), ma3(默认30) |

## 你的任务

1. 理解用户想要什么样的策略。
2. 选择最匹配的 preset_id（只能从上面6个中选）。
3. 如果用户提到了具体参数值（如"10日均线"），提取出来放到 params 中。
4. 如果用户提到了具体股票（如"茅台"、"600519"），提取股票代码到 symbols 中。
5. 如果描述非常模糊无法确定，就选择 ma_crossover 作为默认。

## 回复格式 (严格JSON)

```json
{
  "preset_id": "策略ID",
  "strategy_name": "策略中文名",
  "explanation": "为什么选择这个策略的一句话解释",
  "params": {"参数名": 数值},
  "symbols": ["股票代码如600519.SH"],
  "interval": "K线周期(1d/1h/15m等)",
  "auto_execute": true
}
```

常见股票代码映射:
- 茅台/贵州茅台 → 600519.SH
- 平安/中国平安 → 601318.SH
- 招商银行 → 600036.SH
- 比亚迪 → 002594.SZ  
- 宁德时代 → 300750.SZ

只返回JSON，不要包含其他文字。"""


async def resolve_strategy(user_prompt: str, default_symbol: str = "", default_interval: str = "1d") -> dict:
    """
    Resolve a natural-language strategy description to a concrete preset.
    
    Returns a dict matching StrategyResponse schema.
    """
    llm = get_llm()

    messages = [
        SystemMessage(content=SYSTEM_PROMPT),
        HumanMessage(content=user_prompt),
    ]

    response = await llm.ainvoke(messages)
    content = response.content.strip()

    # Strip code fences
    if content.startswith("```"):
        lines = content.split("\n")
        content = "\n".join(lines[1:])
        if content.endswith("```"):
            content = content[:-3].strip()

    try:
        result = json.loads(content)
    except json.JSONDecodeError:
        # Fallback if LLM doesn't return valid JSON
        return {
            "preset_id": "ma_crossover",
            "strategy_name": "双均线交叉 (MA5/MA20)",
            "explanation": f"AI返回非JSON格式，已回退到默认策略。原始回复: {content[:200]}",
            "params": {},
            "symbols": [default_symbol] if default_symbol else [],
            "interval": default_interval,
            "auto_execute": False,
        }

    # Validate preset_id
    valid_presets = {"ma_crossover", "rsi_reversal", "macd_signal", "bollinger_band", "volume_breakout", "triple_ma"}
    if result.get("preset_id") not in valid_presets:
        result["preset_id"] = "ma_crossover"
        result["explanation"] = result.get("explanation", "") + " (策略ID无效，已回退)"

    # Apply defaults
    if not result.get("symbols") and default_symbol:
        result["symbols"] = [default_symbol]
    if not result.get("interval"):
        result["interval"] = default_interval
    if "auto_execute" not in result:
        result["auto_execute"] = True
    if not result.get("params"):
        result["params"] = {}

    return result
