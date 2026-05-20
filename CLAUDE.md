# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Architecture

Three-service monorepo. Frontend → Go gateway → Python agent. Infra (MySQL/Redis/Kafka) is shared and optional.

```
apps/web (Next.js :3000) ──▶ services/api-gateway-go (Gin :8080) ──▶ services/agent-py (FastAPI :8001)
                                       │
                              MySQL / Redis / Kafka (docker compose)
```

- **Gateway proxies `/api/v1/agent/{strategy,analyze,chat}`** to the Python service via `AGENT_SERVICE_URL` (default `http://127.0.0.1:8001`). See `services/api-gateway-go/internal/module/agent/proxy.go` and the `agentGroup` block in `internal/router/router.go`.
- **Gateway is fail-soft**: if Redis or MySQL fails to init, it falls back to in-memory storage and logs a `WARN` rather than crashing (see `cmd/gateway/main.go`). Kafka init is fatal.
- **JWT secret auto-generates** when `JWT_SECRET` is unset — tokens won't survive a gateway restart. Set it explicitly for any persistent dev session (`bootstrap/config.go`).
- **Auth model**: `/api/v1/auth/{login,register}` is public + rate-limited; everything else under `/api/v1/*` requires `Authorization: Bearer <jwt>`. WebSocket routes (`/ws/market_data`, `/ws/quant_task`) live outside `/api/v1`.

### Go gateway module layout

Each feature is a self-contained module under `services/api-gateway-go/internal/module/<name>/` with the same shape: `controller/`, `service/`, `repository/`, `dto/`. Modules: `auth`, `config`, `market_data`, `quant_task`, `strategy_template`, `agent` (proxy-only, no repo). Wiring happens in `cmd/gateway/main.go`; the router takes a single `Deps` struct.

### Python agent — multi-role LangGraph

`services/agent-py/app/agents/stock_analysis_agent.py` is a 3-phase parallel graph driven by config, not code:

- **Single factory**: `make_agent_node(name)` builds every node from the `AGENTS` dict (label + prompt). Adding a role = one dict entry.
- **State merging**: `reports` is `Annotated[dict, _merge_dict]` so parallel branches can write without clobbering. `steps` is `Annotated[list, _merge_list]`.
- **Phase fan-out** uses `langgraph.types.Send` from dispatcher nodes. Phase 1 (financial/news/technical) → Phase 2 (bull/bear) → risk_officer → portfolio_manager → END.
- **Graph is built once and cached** via `get_graph()` — don't re-compile per request.

### Phase 1 self-trading pivot (`pivot/phase1`)

New Python modules: `app/data/` (DuckDB ingestion + PIT reader), `app/pipeline/` (linear LangGraph: universe→analysts→debate→risk→pm), `app/audit/`, `app/backtest/`. The legacy 3-phase parallel graph above still exists; `app/pipeline/orchestrator.py` is the new entry point. DuckDB lives at `services/agent-py/db/quant.duckdb`; Go gateway reads the same file via go-duckdb v2 (CGO). Nightly sync runs via launchd — see `docs/data-sync-schedule.md`. Phase status: `docs/superpowers/phase1-acceptance.md`.

## Commands

```bash
# Infra (MySQL + Redis + Kafka)
docker compose up -d

# Python agent (uses uv, requires Python ≥ 3.13)
cd services/agent-py && uv sync && uv run uvicorn app.main:app --port 8001

# Go gateway (Go ≥ 1.24)
cd services/api-gateway-go && go run ./cmd/gateway
go test ./...                          # all tests
go test ./internal/module/quant_task/... -run TestName  # single test

# Frontend (Next.js 15 + React 19)
cd apps/web && npm install && npm run dev   # uses NEXT_DIST_DIR=.next-dev
npm run build                                # uses NEXT_DIST_DIR=.next-build
npm run lint
```

## Configuration quirks

- **`.env` lives at repo root**, not per-service. The Python agent loads it via a relative path: `services/agent-py/app/main.py` → `../../../.env`. There is no `.env.example` checked in despite README mention.
- **LLM env vars are lowercase**: `TOKEN`, `URL`, `model` (the Python code reads `model` first, then `MODEL` as fallback).
- **Gateway YAML config is example-only**: `configs/config.example.yaml` is not loaded — `LoadConfig` reads env vars directly. Set `MYSQL_ENABLED=false` / `REDIS_ENABLED=false` / `KAFKA_ENABLED=false` to disable a dep.
- **Frontend uses split build dirs** (`.next-dev` and `.next-build`) so dev and build don't stomp each other; both are gitignored.

## Testing

- Go: standard `go test`. Tests exist for router, ws hub, and `quant_task` / `market_data` repos & services. No mocks of the DB — repos are tested with real connections (skipped when MySQL is disabled).
- Python (Phase 1 pivot): all tests mock akshare and the LLM — **no live network, no real Anthropic calls**. Use `unittest.mock.patch(..., create=True)` for `ak.stock_financial_em` (akshare 1.18.60 actually exposes `stock_financial_analysis_indicator_em`; production callsite still needs the swap). `app/agents/_common.py:call_with_schema_retry` is the pattern for Pydantic-validated LLM calls — narrows `except` to `(ValidationError, ValueError)` so transport errors aren't fed back as schema bugs.
- Web: no tests yet, only `next lint`.
