# QuantAgent — 智能量化分析平台

A股量化回测平台 + AI Agent 智能分析。

## 架构

```
┌──────────────┐     ┌───────────────────┐     ┌─────────────────────┐
│  Next.js     │────▶│  Go API Gateway   │────▶│  Python Agent (uv)  │
│  Frontend    │     │  :8080            │     │  :8001              │
│  :3000       │     │  JWT / Proxy      │     │  LangGraph + LLM   │
└──────────────┘     └───────────────────┘     └─────────────────────┘
                            │
                     ┌──────┼──────┐
                     │      │      │
                   MySQL  Redis  Kafka
```

## AI Agent 能力

### 1. 策略解析 (NL → 回测策略)

用自然语言描述交易思路，AI 自动映射到系统内置策略并提取参数。

```bash
curl -X POST http://localhost:8001/strategy \
  -H 'Content-Type: application/json' \
  -d '{"user_prompt":"帮我用MACD策略回测贵州茅台"}'
# → {"preset_id":"macd_signal","symbols":["600519.SH"],"auto_execute":true}
```

### 2. 多 Agent 并行分析 (LangGraph 图结构)

**不是线性 workflow，是真正的并行图 (Graph)**:

```
               ┌──────────────┐
     ┌────────▶│ 📊 财报分析师 │───────┐
     │         └──────────────┘       │
     │         ┌──────────────┐       ├──▶ 🟢 乐观分析师 ─┬─▶ 🛡️ 首席风险官
Phase 1        │ 📰 新闻研究员 │       │                 │
(并行研究)─────▶│              │───────┤                 │         │
     │         └──────────────┘       │                 │         ▼
     │         ┌──────────────┐       ├──▶ 🔴 悲观分析师 ─┴─▶ 💼 投资经理
     └────────▶│ 📈 技术分析师 │───────┘                             │
               └──────────────┘       Phase 2                   (最终评级)
                                      (并行辩论)
```

**关键设计**:
- **7大角色分工**: 财报、新闻、技术、乐观、悲观、风控、投资经理
- **两阶段并行**: Phase 1 (3个研究员并行) → Phase 2 (多空分析师并行)，大幅降低总耗时
- **Config-driven 工厂模式**: 所有 Agent 共用底层推理逻辑，仅通过配置驱动，核心代码不到 200 行
- **结构化输出**: 最终由投资经理输出买卖评级与量化策略推荐

```bash
curl -X POST http://localhost:8001/analyze \
  -H 'Content-Type: application/json' \
  -d '{"symbol":"600519.SH","question":"近期走势"}'
# → 7份独立的 Agent 报告 + 组合研判 + 执行追踪
```

## 快速启动

### 前置条件

- Go ≥ 1.21, Node.js ≥ 18, Python ≥ 3.9
- [uv](https://docs.astral.sh/uv/) — Python 包管理
- Docker (MySQL + Redis + Kafka)

### 配置

复制 `.env.example` 为 `.env`，填入 LLM API 信息:

```env
TOKEN=your-api-key
URL=https://your-llm-api-base/v1
model=qwen3.5-plus
```

### 启动

```bash
# 1. 基础设施
docker compose up -d

# 2. Python Agent (uv 管理)
cd services/agent-py && uv sync && uv run uvicorn app.main:app --port 8001

# 3. Go Gateway
cd services/api-gateway-go && go run ./cmd/gateway

# 4. Frontend
cd apps/web && npm install && npm run dev
```

打开 http://localhost:3000 → 🧠 AI Agent

## 项目结构

```
QuantAgent/
├── apps/web/                     # Next.js 前端
├── services/
│   ├── agent-py/                 # Python Agent 微服务 (uv)
│   │   ├── app/main.py           # FastAPI 入口 (3 endpoint)
│   │   └── app/agents/
│   │       ├── strategy_agent.py # NL → 策略
│   │       └── stock_analysis_agent.py  # LangGraph 并行图
│   └── api-gateway-go/           # Go API 网关
└── docker-compose.yml
```

## 技术栈

| 层 | 技术 |
|---|---|
| Frontend | Next.js, TypeScript |
| Gateway | Go, Gin, JWT |
| Agent | Python, FastAPI, LangChain, LangGraph |
| LLM | OpenAI-compatible (DashScope/Qwen) |
| Infra | MySQL, Redis, Kafka |
