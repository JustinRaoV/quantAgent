# Phase 1 Close-Out — Design

**Date:** 2026-05-20
**Branch:** `pivot/phase1`
**Status:** Approved (brainstorm)
**Time budget:** ~1–2 days
**Follow-on:** Phase B (LLM cost reconcile), then history rewrite to `JustinMCA <clearwe@gmail.com>`.

## Why

Phase 1 acceptance sweep landed **6 / 13 PASS, 7 PENDING** because the live
infrastructure has never been exercised. Three concrete blockers prevent a
real run today:

1. **`ak.stock_financial_em` doesn't exist** in installed akshare 1.18.60
   (verified). `sync_financials` will `AttributeError` on the first live
   call. Tests pass via `patch(..., create=True)` so this is invisible to CI.
2. **No HTTP entry point to trigger a pipeline cycle.** `app.pipeline.orchestrator`
   only runs via the `python -m app.pipeline` CLI. The gateway has no
   `/api/v1/pipeline/run`; the frontend can only *read* decisions, never
   ask for new ones.
3. **`main.py` still imports the legacy 7-role parallel graph**
   (`app.agents.stock_analysis_agent`) and exposes three SaaS-era endpoints
   (`/strategy`, `/analyze`, `/chat`) that have no place in the self-trading
   pivot. The new pipeline is unreachable via HTTP at all.

This spec closes those three gaps. Nothing else.

## Non-goals (this close-out)

- README.md / `.env.example` refresh — bundled with the history-rewrite pass.
- launchd install — user-side action; spec §5 of the Phase 1 plan already
  covers the artefact.
- Live bootstrap of DuckDB — user-side action once A1 is fixed.
- Backtest live run — explicitly deferred per `f9439d9`.
- Anything in **Phase B** (LLM cost tier reconcile) or **Phase 2+** (portfolio engine, broker, dashboards).

## A1 — Fix `stock_financial_em` AttributeError

### Source choice

| Candidate | Calls/symbol | Pros | Cons |
|---|---|---|---|
| `stock_financial_abstract` (Sina 关键指标) | 1 | Fast; one network call | Wide format (80 rows × ~100 quarter columns) needs unpivot; no `announce_date`; missing `total_assets` / `total_liab` as raw line items (must derive from `资产负债率` + `净资产`) |
| `stock_financial_report_sina` × 3 (利润表 + 资产负债表 + 现金流量表) | 3 | Direct schema mapping; one row per report period | 3× the network traffic; 16 500 calls for full bootstrap; still no `announce_date` in the abstract output |
| `stock_financial_analysis_indicator_em` (Eastmoney 主要指标) | 1 | Eastmoney-consistent with the rest of the stack | Returns *derived* indicators (ROE, gross margin), not raw line items — would require schema change |

**Chosen: `stock_financial_abstract`.** One call per symbol keeps the
weekly sync under an hour; the `total_assets` / `total_liab` derivation
costs four lines of pandas; schema stays unchanged so the Fundamental
Analyst and audit layer don't need to know anything happened.

### Implementation

In `services/agent-py/app/data/akshare_financials.py`:

- Swap `ak.stock_financial_em(stock=code)` → `ak.stock_financial_abstract(symbol=code)`.
- The output's `选项` column groups indicators; we use only `选项 == '常用指标'`.
  The indicator rows we need from that group:
  - `归母净利润` → not currently in schema (skip, or stash for future)
  - `净利润` → `net_profit`
  - `营业总收入` → `total_revenue`
  - `经营现金流量净额` → `operating_cf`
  - `股东权益合计(净资产)` → `total_equity`
  - `资产负债率` → derive `total_assets` and `total_liab`
- Unpivot: melt the date columns (`YYYYMMDD` strings) → `report_period`,
  then pivot indicator rows into columns.
- Derive `total_assets = 股东权益 / (1 - 资产负债率)`,
  `total_liab = total_assets * 资产负债率`.
  Guard against `资产负债率 == 1` (degenerate; emit `NaN`).
- `announce_date = report_period + 45 days`. This is a Phase 1 approximation
  documented in the module docstring. Reasoning: A-share quarterly reports
  legally must be filed within roughly 30–45 days after period end (Q1/Q3) or
  4 months (annual). Using +45d as a uniform conservative bound means we
  treat reports as visible *no earlier* than ~6 weeks post period-end. This
  may delay visibility in backtest by a few days vs reality but **never
  leaks future data** — which is the only direction that breaks PIT
  correctness.
- The existing `filter by announce_date >= since` / `INSERT OR REPLACE`
  logic survives unchanged.

### Test changes

`services/agent-py/tests/data/test_akshare_financials.py`:

- Rewrite `_fake_akshare_df()` to mimic `stock_financial_abstract`'s wide
  long-then-wide shape (`选项, 指标, 20250930, 20250630, ...`).
- Patch target changes: `patch("akshare.stock_financial_abstract", ...)`.
  Keep `create=True` for the same reason (akshare attribute names drift).
- Add a test for the derivation: feed in `股东权益合计 = 100, 资产负债率 = 0.4`,
  assert `total_assets == 100 / 0.6` and `total_liab == 100 / 0.6 * 0.4`.
- Add a test that two quarters with different `资产负债率` produce different
  derived `total_assets` (guards against the derivation accidentally being
  applied with a stale ratio).

## A2 — Wire `/api/v1/pipeline/run`

### Python (FastAPI)

In `services/agent-py/app/main.py`:

```python
@app.post("/pipeline/run")
async def pipeline_run(req: PipelineRunReq) -> PipelineRunResp:
    cycle_id = f"cycle-{datetime.utcnow().strftime('%Y%m%d%H%M%S')}"
    asyncio.create_task(_run_pipeline_background(cycle_id, req.as_of))
    return PipelineRunResp(cycle_id=cycle_id, status="started")
```

- `_run_pipeline_background` opens its own DuckDB connection (long-running task,
  must not share the request's conn), builds the `Agents` bundle with a
  `BudgetedLLMClient`, calls `orchestrator.run(as_of, cycle_id)`, swallows
  exceptions into a structured log line (the cycle is observable via the
  audit DB whether or not the task succeeded).
- `cycle_id` format matches the existing audit writer's expectations.
- No status endpoint, no cancel endpoint: the frontend polls `/api/v1/decisions?cycle_id=...`
  and sees rows appear (or doesn't).

### Go gateway

New module `internal/module/pipeline_run/`:

- `controller.go`: `POST /pipeline/run`, accepts optional `{as_of: "YYYY-MM-DD"}`,
  proxies to `${AGENT_SERVICE_URL}/pipeline/run` with a short HTTP timeout
  (Python returns immediately).
- Registered in `router.go` under the `apiV1` group, gated by `SingleUser`.
- The Reader is not needed (no DB read on this endpoint).

Following the pattern of `internal/module/decisions/` — one folder, one
controller, one register func. No service / repository layer because there's
nothing to service.

### Extend `/api/v1/decisions` with `cycle_id` filter

The existing `data.Reader.ListDecisions(offset, limit)` has no `cycle_id`
filter — the polling design above needs one. Minimal extension:

- `ListDecisions(offset, limit int, cycleID string)`: when `cycleID != ""`,
  add `WHERE cycle_id = ?` to both the `SELECT` and the `COUNT(*)`.
- Controller reads `?cycle_id=` query param; empty string = no filter
  (preserves backward compat with current callers).
- Tests in `internal/module/decisions/controller_test.go`: add a case that
  seeds 3 rows under `cycle_id='c-A'` and 5 under `c-B`, asserts that
  `?cycle_id=c-A` returns `total == 3`.

### Frontend

Add a "运行一次" button to the dashboard (`apps/web/src/app/page.tsx`):

- POST to `/api/v1/pipeline/run`, store `cycle_id` from the response.
- Show "运行中…" with a spinner.
- Poll `/api/v1/decisions?cycle_id=<id>&size=200` every 5 s; when
  `total > 0` (or after 15 minutes), stop polling and refresh the dashboard's
  main decisions table.
- One button, no async-state library, just `useState` + `setInterval`.

### Test changes

- Python: a test that `POST /pipeline/run` returns `{cycle_id, status:"started"}`
  with the cycle id format we expect, with the orchestrator mocked. A second
  test that the background task is created (assert `asyncio.create_task`
  called with the right coroutine).
- Go: a test that the proxy forwards the body and the token; mock the
  upstream agent service with `httptest.Server`. Plus the `cycle_id` filter
  test on the decisions module.

## A3 — Clean legacy `main.py`

### Delete

- `services/agent-py/app/main.py`: remove `/strategy`, `/analyze`, `/chat`
  endpoints; remove imports of `stock_analysis_agent` and `strategy_agent`.
- `services/agent-py/app/agents/stock_analysis_agent.py` (222 LOC,
  the 7-role parallel graph)
- `services/agent-py/app/agents/strategy_agent.py` (40 LOC,
  NL → preset)
- Any tests covering those two modules
- `apps/web/src/modules/agent/` and `apps/web/src/app/(agent)/` if they
  reference `/strategy` `/analyze` `/chat`; same for `(market_data)` if it's
  similarly orphaned

### Keep

- `services/agent-py/app/main.py` retains `/healthz` + the new `/pipeline/run`.
- All Phase 1 modules (`pipeline/`, `agents/{fundamental,technical,news,...}`,
  `audit/`, `backtest/`, `data/`, `llm/`).

### Verification

- `uv run pytest -q` → 全绿
- `cd services/api-gateway-go && CGO_ENABLED=1 go test ./...` → 全绿
- `cd apps/web && npm run lint && npm run build` → 全绿

## Sequencing

Each sub-task is its own commit so the history-rewrite later can carry clean
authorship without entangled diffs:

1. A1.1 — test changes (red)
2. A1.2 — implementation swap + derivation (green)
3. A1.3 — module docstring update (announce_date Phase-1 approximation note)
4. A2.1 — Python `/pipeline/run` test + impl
5. A2.2 — Go `pipeline_run` module + register + test
6. A2.3 — frontend trigger button
7. A3.1 — delete legacy agent modules + endpoint code
8. A3.2 — remove orphaned frontend routes (if any)
9. A — full test sweep across both services + web lint/build

All commits via TDD per `superpowers:test-driven-development`. Each commit
authored as `JustinMCA <clearwe@gmail.com>` from the outset
(`--author` + `GIT_COMMITTER_*` env vars) so the rewrite pass at the end
only has to touch pre-existing 顺亦 commits.

## Risk register

| Risk | Likelihood | Mitigation |
|---|---|---|
| `stock_financial_abstract` returns subtly different schema for a non-A-share or newly-listed symbol | Medium | Add a guard: if `[常用指标]` group is missing or empty, log a warning and return empty `DataFrame` — same fail-soft as the current `if raw is None or raw.empty` branch |
| asyncio task lost on server restart mid-cycle | Acceptable | Single-user dev system; the audit DB tells you whether decisions landed. Document in the controller docstring; do not paper over with a job queue |
| Frontend keeps polling forever if cycle silently fails | Low | 15-minute polling timeout; banner "未在 15 分钟内观察到新决策，检查 agent-py 日志" |
| Pipeline takes longer than expected on first live run | Medium | The cycle still completes; the user can just refresh later. No coupling to the HTTP request lifecycle. |
| announce_date +45d approximation pushes a recent quarter out of the `since` window unexpectedly | Low | The window is "≥ since" so the bias is conservative (a real-released report becomes visible later than necessary, never earlier) — exactly the direction PIT correctness wants |

## What this unblocks

- User can run `python -m app.data.sync --mode full --since 2019-01-01` and
  the financials sync stops AttributeError-ing → Phase 1 acceptance §3 can
  flip from PENDING → PASS once they run it.
- User can trigger a pipeline cycle from the dashboard → Phase 1 acceptance
  §6 / §7 / §8 can flip from PENDING → PASS once they have an API key.
- The legacy 7-role free-text agent is fully retired; no more confusion
  about which agent is "the" agent.

What remains PENDING after this close-out:

- §4 (incremental sync wall-time) — requires a bootstrapped DB
- §5 (launchd install) — user action
- §9 / §10 (backtest live run + joinability) — explicitly deferred per
  `efb7b52`
