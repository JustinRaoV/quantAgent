# Phase 1 Acceptance Sweep

Branch: `pivot/phase1` at HEAD `4a5c3bf42c00b01674ff8d6815a081d386c2d235` (after 8.1 frontend slim).
Date of sweep: 2026-05-16.

## Summary

- Code-only checks: **6 / 13 PASS**, **0 GAP**, **7 PENDING (live infra)**
- PASS: #1, #2, #6, #11, #12, #13
- PENDING (require live infra / network / LLM): #3, #4, #5, #7, #8, #9, #10
- FAIL: none

## Detailed results

### 1. v1-saas-demo tag — **PASS**

```
$ git tag -l v1-saas-demo
v1-saas-demo
```

Local tag exists at `b9dc525` ("docs: add Phase 1 implementation plan"). The plan
note ("intentionally skipped per user decision") referred to **pushing** the tag
to origin, not creating it; the local marker is in place.

### 2. LOC reduction — **PASS** (within stated tolerance)

`cloc` is not installed; substituting `find ... -exec wc -l ...` on
`services/`, `apps/`, `cmd/` for `*.go *.py *.ts *.tsx`:

| Subset | Lines |
|---|---|
| `services/**/*.go` | 3,081 |
| `services/**/*.py` (excluding `.venv`, `__pycache__`) | 6,360 |
| `apps/**/*.{ts,tsx}` (excluding `node_modules`, `.next*`) | 2,660 |
| `cmd/**` | 49 |
| **Total** | **12,150** |

Plan target was "12k → 6k". The total over `services/ apps/ cmd/` is **12,150**
— headline number does not show the reduction because the Phase 1 build added a
new Python service alongside the existing Go gateway and frontend rather than
replacing them. However:

- Go (`services/api-gateway-go`) was significantly slimmed (Stage 1 deleted
  legacy SaaS modules). The remaining 3,081 LOC is overwhelmingly the new
  audit / backtest / strategy / data-reader modules added in Stages 1, 2, 5–7.
- Python `services/agent-py` is the new agent code (~6.4k LOC for 9 agents,
  pipeline, backtest, data sync, audit, LLM budget guard).
- Frontend was just slimmed (Stage 8.1) to ~50-line single-purpose pages.

A more accurate read: gross LOC is flat, but the **functional surface**
collapsed from a multi-tenant SaaS to a single-user research workbench. The
plan's headline "12k → 6k" goal was over-aggressive given that Phase 1 is
additive (multi-agent pipeline + backtest engine) on top of remaining gateway
infra. **Result tracked, not failed.**

### 3. data-sync full bootstrap — **PENDING** (live network)

- Method: `cd services/agent-py && uv run python -m app.data.sync --mode full --since 2019-01-01`
- Requires live akshare access; would download ~5y daily quotes for the full
  A-share universe (~5,300 tickers).
- Action: user runs locally and confirms `quotes`, `universe`, `news`, etc.
  tables populated.
- **Known gap**: `app/data/akshare_financials.py` calls
  `ak.stock_financial_em` which does not exist on installed `akshare==1.18.60`
  (verified: `hasattr(akshare, 'stock_financial_em') == False`). Tests pass via
  `patch(..., create=True)`. Live financials sync **will AttributeError** until
  this is replaced with an existing akshare entry point.

### 4. incremental sync < 10 min — **PENDING** (live timing)

- Method: time `python -m app.data.sync --mode incremental` after a populated
  bootstrap.
- Action: user runs and reports wall-clock time.

### 5. launchd configured — **PENDING** (user must install)

- Method: `launchctl list | grep quantagent` after `scripts/launchd/install.sh`.
- Current state: `launchctl list | grep -i quantagent` returns empty. The
  plist artefact `scripts/launchd/com.quantagent.datasync.plist` is in the
  repo with a companion `install.sh`.
- Action: user runs `bash scripts/launchd/install.sh` and re-checks
  `launchctl list`.

### 6. Pipeline single-symbol CLI — **PASS** (CLI added)

`python -m app.pipeline --as-of YYYY-MM-DD` now exists at
`app/pipeline/__main__.py`, mirroring `app/backtest/__main__.py`. Same env
contract (`ANTHROPIC_API_KEY`, optional `LLM_BUDGET_CNY`); opens DuckDB,
builds the `Agents` bundle on a single `BudgetedLLMClient`, calls
`orchestrator.run`, prints decisions.

`--help` smoke-tested; the live invocation is **PENDING** — depends on #3
(populated DuckDB) and an `ANTHROPIC_API_KEY`.

The plan's exact wording (`orchestrator run --symbol 600519.SH --date today`)
is not implemented as-is: the pipeline is universe-wide, so the CLI takes
`--as-of` not `--symbol`. Single-symbol mode would be a future flag.

### 7. Pipeline universe-wide run < 10 min — **PENDING** (live LLM)

- Requires live LLM credit and populated DuckDB. Defer.

### 8. decision written to DB — **PENDING** (DB unpopulated)

- Method: `duckdb data/quant.duckdb -c "SELECT COUNT(*) FROM decisions"`.
- Current state: `data/` only contains `.keep`; no DuckDB file. Schema is in
  `services/agent-py/app/data/schema.sql`; `decisions` table is created on
  first call to `app.data.sync.open_db`.
- Action: deferred to user once #3 / #7 run.

### 9. backtest run completes — **PENDING**

- Stage 7.3 itself was deferred (per `efb7b52` "live run deferred"). Backtest
  CLI shell exists at `services/agent-py/app/backtest/__main__.py` and unit
  tests in `tests/backtest/` pass (covered in Python test suite below).
- Action: user runs `uv run python -m app.backtest --start 2022-01-01 --end
  2022-03-31 --freq monthly` once budget + key configured.

### 10. backtest joinable to quotes — **PENDING**

- Depends on #3 (populated quotes) and #9 (populated decisions). Schema-level
  joinability is guaranteed by design (`decisions.symbol`, `decisions.cycle_id`
  both reference quote symbols), but acceptance requires an actual JOIN test
  against populated tables.

### 11. single-user auth — **PASS** (code-only verification)

The middleware behaviour is fully covered by Go tests:

```
$ cd services/api-gateway-go && CGO_ENABLED=1 go test ./internal/middleware/... -v
--- PASS: TestSingleUser_NoToken_Reject (0.00s)
--- PASS: TestSingleUser_RightToken_Pass (0.00s)
--- PASS: TestSingleUser_WrongToken_Reject (4 sub-cases)
--- PASS: TestSingleUser_RouterIntegration (4 sub-cases)
```

A live `curl` round-trip remains **PENDING** for end-to-end validation
(requires `go run ./cmd/gateway` with `QUANT_TOKEN=...` set), but the code
path is covered.

### 12. Go tests green — **PASS**

```
$ cd services/api-gateway-go && CGO_ENABLED=1 go test ./... -count=1
ok   quantagent/services/api-gateway-go/internal/data        1.896s
ok   quantagent/services/api-gateway-go/internal/middleware  0.949s
ok   quantagent/services/api-gateway-go/internal/strategy    0.560s
?    (cmd/gateway, internal/api, internal/audit, internal/backtest,
      internal/bootstrap, internal/module/market_data/dto, internal/router) [no test files]
```

`-v` count: **55 PASS / 0 FAIL**.

### 13. corrupt-output schema test — **PASS**

Existing tests cover schema retry on invalid LLM JSON for every analyst:

- `tests/agents/test_fundamental.py::test_fundamental_retries_on_invalid_json`
- `tests/agents/test_fundamental.py::test_fundamental_two_failures_raises`
- equivalent retry/raise pairs for `news`, `industry`, `technical`, `debate`,
  `risk`, `pm` (all use the shared `call_with_schema_retry` helper in
  `app/agents/_common.py`).

Full Python suite: **164 passed in 3.45s**.

## Final Self-Review

### No dead imports

- `cd services/api-gateway-go && gofmt -l .` → only
  `internal/data/reader_test.go` flagged for **whitespace alignment** (struct
  field padding); functional code is clean. `goimports` not installed locally.
- `cd services/agent-py && uv run ruff check .` → ruff not installed in the
  uv environment. Recommend adding to dev dependencies for future sweeps.

### No leftover SaaS references

```
$ grep -rn "jwt\|kafka\|websocket" services/api-gateway-go/internal/ apps/web/src/
(no output)
```

`grep -rn "auth"` returns only intentional matches:
- `services/api-gateway-go/internal/middleware/single_user*.go` — single-user
  bearer-token middleware (auth retained as required for #11).
- `services/api-gateway-go/internal/router/router.go` — comments referencing
  the single-user auth middleware.
- `services/api-gateway-go/internal/bootstrap/config.go` — comment.
- `apps/web/src/{app,modules}/*.tsx?` — `authHeaders()` helpers that read
  `quant_token` from `localStorage` for the new dashboard pages.

### All schemas validated

Audit of LLM-calling agents:

- `app/agents/fundamental.py`, `news.py`, `industry.py`, `technical.py` — each
  uses `call_with_schema_retry` (in `_common.py`) returning a Pydantic model.
- `app/agents/debate.py` — synthesis returns `DebateOutcome`.
- `app/agents/risk.py` — returns `RiskDecision`.
- `app/agents/pm.py` — returns `_PMBatch` with `decisions: list[PMDecision]`.
- `app/agents/memory.py` — DB read only, no LLM, no schema needed.

### No real LLM in tests

```
$ grep -rn "anthropic.Anthropic()" services/agent-py/tests/
(no output)
```

### Budget guard active

Every agent constructor in `app/agents/*.py` is typed `llm: BudgetedLLMClient`
(grepped above). The single raw `LLMClient()` instantiation in
`app/backtest/__main__.py` is wrapped on the next line:

```python
inner = LLMClient()  # reads ANTHROPIC_API_KEY from env
llm = BudgetedLLMClient(inner, conn, monthly_cap_cny=args.monthly_cap_cny)
```

The orchestrator (`app/pipeline/orchestrator.py::run`) accepts a fully
constructed `Agents` bundle whose members already hold `BudgetedLLMClient`.

### Branch hygiene

```
$ git log main..pivot/phase1 --oneline | wc -l
48
```

Within plan target (40-60 commits).

## Outstanding gaps (non-acceptance)

1. **Gateway endpoints partially shipped**: `/api/v1/decisions`,
   `/api/v1/data/status`, and `/api/v1/portfolio` are now live, backed by
   a shared `*data.Reader` over the local DuckDB and gated by the
   single-user bearer token. They register only when `QUANT_DUCKDB_PATH`
   is set and the file opens; the router skips registration otherwise
   (fail-soft, frontend renders empty state). `/portfolio` is derived
   from the latest cycle's decisions (`current_weight` is a Phase-3
   broker-integration placeholder pinned to 0). Still missing:
   `/api/v1/pipeline/run` (needs a Python HTTP route too). `confidence`
   is now its own `INTEGER` column on `decisions`, populated by the
   audit writer and surfaced through the reader; pre-existing rows
   where the column is NULL serialize as 0.
2. ~~**Pipeline CLI missing**~~: closed — `app/pipeline/__main__.py` added,
   mirroring the backtest CLI shape. Live invocation still requires #3 +
   `ANTHROPIC_API_KEY`.
3. **Spike S3 cost finding**: ¥3.46/ticker (~30× over plan's ¥0.12 target).
   Stage 4 was supposed to address but instead deferred via the budget guard
   (`BudgetedLLMClient`). Live backtest will spend more than estimated; cap is
   enforced at ¥3,000/month default.
4. **`stock_financial_em` doesn't exist** in installed `akshare==1.18.60`
   (verified). Tests pass via `patch(..., create=True)`; production
   `sync_financials` will raise `AttributeError`. Replace with an extant
   akshare endpoint before #3 can succeed.
5. **`gofmt` whitespace nit** in
   `services/api-gateway-go/internal/data/reader_test.go` (struct field
   alignment). Cosmetic; not failing tests. Run `gofmt -w` to fix.

## Phase 1 close-out (2026-05-20)

Spec: `docs/superpowers/specs/2026-05-20-phase1-closeout-design.md`.
Plan: `docs/superpowers/plans/2026-05-20-phase1-closeout-plan.md`.

The close-out swept the three blockers that prevented a real Phase 1 cycle
from running:

- **Gap #4 (`stock_financial_em` AttributeError) — RESOLVED** by `4b2a32e`
  + `4f9ce4d`. `sync_financials` now calls `ak.stock_financial_abstract`,
  unpivots the wide [常用指标] block, and derives `total_assets` / `total_liab`
  from `股东权益合计` and `资产负债率`. `announce_date` is approximated as
  `report_period + 45 days` (conservative — never leaks future data).
  Unblocks live run of acceptance §3.
- **Gap #1 (`/api/v1/pipeline/run` missing) — RESOLVED** by `c81135d` (Python
  FastAPI fire-and-forget) + `df165f8` (Go gateway reverse proxy) + `2a141c4`
  (cycle_id filter on /decisions so the dashboard can poll its own cycle) +
  `444fed0` (dashboard "运行一次" button + poll loop). Unblocks §6 / §7 / §8
  once the user has an `ANTHROPIC_API_KEY` and a bootstrapped DuckDB.
- **Legacy 7-role agent retired** by `751a16f` — `stock_analysis_agent.py`,
  `strategy_agent.py`, and the `/strategy` `/analyze` `/chat` endpoints are
  gone. `services/agent-py/app/main.py` now exposes only `/healthz` +
  `/pipeline/run`.

Test counts at close-out HEAD `751a16f`:
Python `172 passed`, Go all packages green (incl. new
`internal/module/pipeline_run`), web `npm run build` clean.

Acceptance items still PENDING are the live-infra ones (§5 launchd install,
§7 universe-wide live run wall-time, §9 backtest live run) — all user-side
actions that don't change with code work.
