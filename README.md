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

# → {"preset_id":"macd_signal","strategy_name":"MACD信号线策略",
#    "symbols":["600519.SH"],"auto_execute":true}
```

### 2. 多 Agent 辩论式股票分析 (LangGraph)

```mermaid
graph LR
    S[START] --> B[看多分析师]
    B --> E[看空分析师]
    E --> M{主持人}
    M -->|CONTINUE| B
    M -->|CONVERGED| F[综合研判]
    F --> END
```

- **看多分析师**: 挖掘利好、发展机会
- **看空分析师**: 挑战看多观点、指出风险
- **主持人**: 判断辩论是否充分，决定继续或终止
- **综合研判**: 基于多空博弈给出最终评级和策略建议

迭代式辩论（最多 2 轮），确保多空观点充分碰撞。

```bash
curl -X POST http://localhost:8001/analyze \
  -H 'Content-Type: application/json' \
  -d '{"symbol":"600519.SH","question":"近期走势"}'

# → 看多/看空分析 + 辩论轮数 + 综合研判 + 量化策略建议
```

## 快速启动

### 前置条件

- Go ≥ 1.21
- Node.js ≥ 18
- Python ≥ 3.9 + [uv](https://docs.astral.sh/uv/)
- Docker (MySQL + Redis + Kafka)

### 1. 基础设施

```bash
docker compose up -d   # MySQL, Redis, Kafka
```

### 2. 配置

复制 `.env.example` 为 `.env`，填入：

```env
TOKEN=your-api-key
URL=https://your-llm-api-base/v1
MODEL=qwen3-coder-plus
```

### 3. Python Agent Service

```bash
cd services/agent-py
uv sync
uv run uvicorn app.main:app --port 8001
```

### 4. Go API Gateway

```bash
cd services/api-gateway-go
go run ./cmd/gateway
```

### 5. Frontend

```bash
cd apps/web
npm install && npm run dev
```

打开 http://localhost:3000，侧边栏 → 🧠 AI Agent

## 项目结构

```
QuantAgent/
├── apps/web/                     # Next.js 前端
│   └── src/
│       ├── app/(agent)/agent/    # AI Agent 页面
│       └── modules/agent/        # Agent API 客户端
├── services/
│   ├── agent-py/                 # Python Agent 微服务
│   │   ├── app/main.py           # FastAPI 入口
│   │   └── app/agents/
│   │       ├── strategy_agent.py # NL → 策略解析
│   │       └── stock_analysis_agent.py  # LangGraph 多 Agent 辩论
│   └── api-gateway-go/           # Go API 网关
│       ├── cmd/gateway/          # 入口
│       └── internal/
│           ├── module/agent/     # Agent 代理层
│           └── module/quant_task/# 回测任务模块
└── docker-compose.yml
```

## 技术栈

| 层 | 技术 |
|---|---|
| Frontend | Next.js, TypeScript, React |
| Gateway | Go, Gin, JWT, WebSocket |
| Agent | Python, FastAPI, LangChain, LangGraph |
| LLM | OpenAI-compatible (DashScope/Qwen) |
| Storage | MySQL, Redis, Kafka |
