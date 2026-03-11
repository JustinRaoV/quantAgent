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

**不是线性 workflow，是真正的图 (Graph)**:

```
                ┌──────────────┐
      ┌────────▶│ 基本面研究员  │────────┐
      │         └──────────────┘        │
 dispatcher                              ├──▶ 主持人 ──┬──▶ 综合研判 ──▶ END
      │         ┌──────────────┐        │             │
      └────────▶│ 技术面分析师  │────────┘             │
                └──────────────┘                      │
                     ▲                                │
                     └───── REVISE (要求补充) ─────────┘
```

**关键设计**:
- **并行执行**: 基本面研究员 + 技术面分析师同时运行 (Send API fan-out)
- **Agent 自主性**: 每个 agent 自主反思、决定是否补充分析
- **迭代修订**: 主持人可要求分析师补充分析 (图的环路，max 1 轮)
- **结构化输出**: 综合评级 + 量化策略建议 + 风险提示

```bash
curl -X POST http://localhost:8001/analyze \
  -H 'Content-Type: application/json' \
  -d '{"symbol":"600519.SH","question":"近期走势"}'
# → 基本面报告 + 技术面报告 + 综合研判 + Agent 执行追踪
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
