# Self-Trading Pivot — Phase 1: Data Layer + AI-First Agent Rebuild

**Date:** 2026-05-14
**Scope:** First of four phases pivoting QuantAgent from SaaS-style demo to a single-user, AI-driven self-trading workbench.
**Status:** Approved (brainstorm)
**Time budget:** ~5 weeks (25 working days)

## Why this pivot exists

The project was built as a multi-tenant SaaS-style demo: JWT auth, Kafka, multi-user data isolation, REST APIs, WebSocket fan-out. The user's actual goal is **self-trading** — using their own capital, their own platform, the AI to drive the decisions. "Stable profitability" means strategy P&L, not subscription revenue.

The mismatch matters because:

- SaaS infrastructure (auth, multi-tenancy, calling-card REST APIs) costs effort that doesn't move strategy alpha.
- The 7 textbook strategies currently shipped (MA crossover, RSI reversal, MACD, Bollinger, volume breakout, triple MA, KDJ) are public knowledge — their A-share alpha after costs is at best near-zero. Trading them with real capital is unlikely to be profitable.
- The current 7-role LangGraph agent produces free-text "investment ratings" — readable but not consumable by code, not auditable, not measurable.
- There is no decision audit, no memory across runs, no point-in-time historical AI backtest. Without these, we cannot tell whether the AI is helping or hallucinating.

This phase removes SaaS overhead and builds the foundation that an AI-driven self-trading system actually needs: typed data, structured agent contracts, decision audit, and the ability to backtest the AI itself on historical regimes.

## Goals

1. Reduce the codebase from ~12,000 LOC of SaaS demo to ~6,000 LOC of self-trading workbench.
2. Establish a local, point-in-time historical dataset (daily OHLCV, financials, corporate actions, news) covering the full A-share universe over at least 5 years.
3. Rebuild the AI agent so each role produces a Pydantic-validated structured artifact, and Bull/Bear is a sequential debate (not parallel monologue).
4. Land a decision audit database that records every recommendation with full agent inputs/outputs and joins to realized P&L 30 / 90 days later.
5. Land an AI historical backtest harness that masks the LLM's training-cutoff knowledge so we can measure the agent's edge before risking real money.
6. Replace JWT multi-user auth with a single-user environment-token gate so the work-bench is not exposed if accidentally on a LAN.

## Pre-Phase spike (~3 days, must precede the 5-week build)

Before committing to the full Phase 1 plan, run a 3-day spike that proves the assumptions this spec depends on. If any spike fails we revise this spec rather than build on quicksand.

| Spike | Validates | Pass criterion |
|---|---|---|
| akshare full bootstrap on 1 sector (e.g. 食品饮料 ~80 symbols × 5 years) | Data source viability + rate limits | < 30 minutes; > 95% coverage; no IP block |
| akshare news for 10 watch-list tickers, last 60 days | News quality (not 90% boilerplate) | Spot-check 50 random items: > 60% are material; rest is non-noise |
| LLM cost budget on 10-ticker mini-pipeline run | Model tiering math is right | Per-ticker cost matches §"LLM model tiering" estimate within 20% |
| End-to-end on 1 historical date (e.g. 2023-06-15) with Pydantic schemas | Schema validation works under real LLM output | All 50 schema validations pass after at most 1 retry-with-feedback per agent |

Spike output: a one-page memo. Pass → continue with Phase 1. Fail → revise this spec before Day 4.

## Non-goals (this phase)

- Cross-sectional portfolio backtest engine — Phase 2.
- Real broker integration (QMT / Ptrade / IB) — Phase 3.
- Monitoring dashboards, P&L attribution, alerting — Phase 4.
- Original alpha factor research. We are wiring the rails; the user will run experiments on top.
- Mobile UI, sharing, social features. The user is the only user.

## AI's role (the philosophical anchor)

AI is the **primary decision-maker**, not a filter on top of factors. Factor models exist in this system, but their job is to **prune the universe** (5500 listed → ~50 viable candidates) so the AI can spend reasoning budget where it matters. Selection, sizing, and risk judgments come from the agent pipeline.

Concretely, this means:

| Concern | Owner | Why |
|---|---|---|
| Universe pruning (liquidity, ST, recent IPO, basic factor screen) | Quant code (deterministic) | Cheap, fast, correct |
| Reading financials & extracting signals | AI (Fundamental Analyst agent) | LLMs are good at fuzzy financial reasoning |
| Reading news & extracting material events | AI (News Analyst agent) | LLMs are good at language |
| Bull/Bear thesis + rebuttal | AI (sequential debate) | LLMs reason adversarially well |
| Hard risk rules (position cap, sector cap) | Quant code (deterministic) | Must never be violated |
| Soft risk judgments (regime fit, structural concerns) | AI (Risk Officer agent) | LLM can synthesize qualitative risk |
| Final position sizing & rationale | AI (PM agent) | LLM can balance conviction with constraints |
| Decision audit & memory | Database | Must be queryable for post-hoc analysis |

This is not "AI as filter" or "AI as advisor". This is "AI as the analyst team you don't have", with deterministic rails to keep it from doing physically-impossible things (overcapitalization, blocked stocks, etc.).

## LLM model tiering & cost budget

Different agents have different reasoning demands. Using the same model for everything is wasteful.

| Agent | Job | Model | Approx tokens per call (in / out) |
|---|---|---|---|
| Fundamental | Read structured financials, output score + thesis | Haiku 4.5 | 1 500 / 400 |
| Technical | Compute regime + key levels from indicator inputs | Haiku 4.5 | 1 500 / 400 |
| News | Read 5-20 headlines, classify sentiment + events | Haiku 4.5 | 1 500 / 400 |
| Industry | Synthesize macro + sector context | Haiku 4.5 | 1 500 / 400 |
| Bull (debate) | Build adversarial thesis (1 call/symbol — sequential 3-round debate is folded into a single call per side) | Sonnet 4.6 | 2 500 / 600 |
| Bear (debate) | Build counter-thesis seeing Bull's output | Sonnet 4.6 | 2 500 / 600 |
| Risk Officer | Combine hard rules + qualitative judgment | Sonnet 4.6 | 3 000 / 300 |
| Portfolio Manager | One batched call sees every candidate's full bundle | Opus 4.7 | 12 000 / 1 500 (scales with cycle size) |
| Memory | DB read only — no LLM call | n/a | — |

### Cost reality (calibrated against S3 spike, 2026-05-15)

The original estimates in this section assumed analyst calls at ¥0.005 each and a Sonnet debate at ¥0.025 — those numbers were aspirational, not measured. The S3 spike calculation against actual model pricing (Haiku 3/15, Sonnet 15/75, Opus 105/525 USD per 1M tokens; USD→CNY at 7.2) using the realistic prompt sizes above produced **¥3.46 per ticker per cycle**, ~30× the original ¥0.12 target.

That number is structural — it comes from the prompt sizes, not from spike artifacts. See `docs/superpowers/spike-report.md` §S3 for the per-agent breakdown.

**Cost at production cycle size (50 candidates):**

| Lane | Math | Result |
|---|---|---|
| One cycle (50 candidates) | 50 × ¥3.46 | **~¥175** |
| Live, one cycle per trading day | ¥175 × 22 | **~¥3 850 / month** |
| One full 60-month backtest sweep | ¥175 × 60 | **~¥10 500** |

**Phase 1 default budget cap: ¥1 000 / month.** This is "experiment budget" — enough for ~5 production-size cycles or hundreds of small single-ticker probes while iterating prompts. It is NOT enough for unattended daily live trading; that mode requires explicitly overriding `LLM_BUDGET_CNY` to ~¥5 000 (live) or ~¥12 000 (one backtest sweep), opt-in via env so a runaway loop can't drain the account.

The cap is enforced by `app/llm/budget.py:BudgetedLLMClient`: each call writes to `llm_calls`, and any call that would push the rolling-month sum over the cap raises `BudgetExceeded` before the API hit.

Model tier per agent is **configurable via env** (`AGENT_<NAME>_TIER=haiku|sonnet|opus`). If a future calibration shows debate quality is fine on Haiku, demoting bull/bear/risk from Sonnet would cut ~¥1.30/ticker (~38%) — the biggest single lever available without touching prompts.

## Architecture

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         Daily Pipeline (scheduled run)                       │
└─────────────────────────────────────────────────────────────────────────────┘

    ┌───────────────────┐    ┌──────────────────┐
    │  Data Curator     │    │ Universe         │
    │  (post-close sync)│───▶│ Selector         │
    │  akshare→DuckDB   │    │ (factor prefilter│
    │  OHLCV, fin, news │    │  ~50 candidates) │
    └───────────────────┘    └──────────┬───────┘
                                        │
                                        ▼
              ┌─────────────────────────────────────────────────────────┐
              │           Per-Stock Multi-Analyst (parallel)            │
              │                                                         │
              │  Fundamental    Technical     News         Industry    │
              │  Analyst        Analyst       Analyst      Analyst     │
              │  ↓              ↓             ↓            ↓           │
              │  {score, key_   {regime,      {sentiment,  {tailwind,  │
              │   metrics,      signal_       material,    peer_       │
              │   concerns,     strength,     events,      position}   │
              │   thesis}       levels}       red_flags}               │
              └─────────────────────────┬───────────────────────────────┘
                                        ▼
              ┌─────────────────────────────────────────────────────────┐
              │              Bull/Bear Debate (sequential)              │
              │  Bull writes thesis with target +X%                     │
              │     ↓                                                   │
              │  Bear sees Bull's thesis, rebuts specific claims        │
              │     ↓                                                   │
              │  Bull rebuts Bear's rebuttal                            │
              │     ↓                                                   │
              │  Final: each side's confidence + key disagreement       │
              └─────────────────────────┬───────────────────────────────┘
                                        ▼
              ┌─────────────────────────────────────────────────────────┐
              │  Risk Officer (deterministic rules + AI judgment)       │
              │   Hard rules (Python code):                             │
              │     - position cap, sector cap, ST/退市/recent IPO       │
              │   AI judgment (LLM):                                    │
              │     - structural concerns, regime fit, concentration    │
              │   Output: pass | size_cap | veto + reason               │
              └─────────────────────────┬───────────────────────────────┘
                                        ▼
                              ┌──────────────────┐
                              │ Memory Agent     │ (DB read, no LLM)
                              │ past calls + P&L │
                              └──────────┬───────┘
                                         │
                                         ▼
              ┌─────────────────────────────────────────────────────────┐
              │  Portfolio Manager (final allocator)                    │
              │   Inputs: all analyst outputs, debate result,           │
              │           risk decisions, current portfolio, memory     │
              │   Output: target weights, per-trade rationale,          │
              │           confidence intervals                          │
              └─────────────────────────┬───────────────────────────────┘
                                        ▼
              ┌─────────────────────────────────────────────────────────┐
              │  Decision Audit Logger                                  │
              │   Schema: decision_id, ts, ticker, side, target_weight, │
              │           agent_outputs (JSON), human_override?,        │
              │           outcome_30d, outcome_90d (joined later)       │
              └─────────────────────────┬───────────────────────────────┘
                                        ▼
                              ┌──────────────────┐
                              │ Execution stub   │
                              │ (Phase 3 wires   │
                              │  to broker)      │
                              └──────────────────┘
```

## Codebase changes

### Delete (move to git tag `v1-saas-demo`, then remove from main)

| Path | Why |
|---|---|
| `services/agent-py/app/agents/stock_analysis_agent.py` (current 7-role free-text impl) | Replaced by structured pipeline below |
| `services/api-gateway-go/internal/module/auth/` | Multi-user auth not needed for self-trading |
| `services/api-gateway-go/internal/module/strategy_template/` | UI-driven preset CRUD, no value for self-trading |
| `services/api-gateway-go/internal/pkg/jwt/` | Used only by deleted auth |
| `services/api-gateway-go/internal/pkg/mq/` (Kafka) | Self-trading doesn't need a queue |
| `services/api-gateway-go/internal/pkg/ws/` | WebSocket pushes to UI for multi-user; not needed |
| Inside `quant_task/service/orchestrator.go`: `runScreener` (legacy form), batch goroutine fan-out, WebSocket broadcast helpers | Replaced by daily pipeline that doesn't fan out to UI clients |
| `apps/web/src/app/{login,register,settings}` | No login flow in single-user mode |
| `apps/web/src/components/AuthGuard.tsx`, `Toast.tsx`, `ErrorBanner.tsx` (UI for multi-user) | Trim |

### Keep & adapt

| Path | Adaptation |
|---|---|
| `services/api-gateway-go/internal/module/quant_task/service/strategy/` | Keep entirely. Strategy interface + registry survives the pivot; will be extended in Phase 2 for cross-sectional. |
| `services/api-gateway-go/internal/module/market_data/` | Keep provider (eastmoney/sina/tencent). The HTTP client fixes from today's session stay. K-line fetch path is still useful as a real-time poke. |
| `services/agent-py/` | Replace agent body. Keep FastAPI shell, dotenv loading, Pydantic deps. |
| `apps/web/` | Keep but slim. Single-user dashboard: data status, decision log, current positions, latest agent reasoning trace. |

### Target directory layout (post-Phase 1)

The current Go layout is a SaaS-style controller/service/repository per module. For self-trading we want **one folder per concept**, not one folder per layer. Same for Python: one file per agent, not one mega-file.

**Go side (`services/api-gateway-go/`)** — one directory per concept:

```
services/api-gateway-go/
├── cmd/
│   ├── gateway/                 # single-user HTTP server (slimmed)
│   └── quant/                   # NEW: CLI for backtest/signals (replaces orchestrator goroutine fan-out)
├── internal/
│   ├── strategy/                # promoted from quant_task/service/strategy/
│   ├── backtest/                # NEW: orchestrates strategy + data, replaces orchestrator.go single+screener+batch
│   ├── data/                    # NEW: DuckDB reader (Go-side analytics pipeline)
│   ├── market_data/             # keep, slim to provider + kline_normalize only (no controller/service/dto layer)
│   ├── api/                     # NEW: gin handlers, replaces all the .../controller/ files
│   ├── audit/                   # NEW: writes Go-side backtest decisions to the same audit DB Python uses
│   ├── middleware/              # NEW: single-user bearer auth, request id, structured logger
│   └── bootstrap/               # config loading; slimmed (no kafka, no redis required)
└── go.mod / go.sum
```

Deleted entirely: `internal/module/{auth,strategy_template,agent}/`, `internal/pkg/{jwt,mq,ws}/`, `internal/module/config/` (env vars are enough), `internal/module/quant_task/{controller,repository,dto}/`, `internal/module/market_data/{controller,service,dto}/`.

**Python side (`services/agent-py/app/`)** — one file per agent:

```
services/agent-py/app/
├── agents/                      # ONE FILE PER AGENT (high cohesion)
│   ├── fundamental.py           # FundamentalAnalyst class + prompt + schema mapping
│   ├── technical.py
│   ├── news.py
│   ├── industry.py
│   ├── debate.py                # Bull/Bear sequential, encapsulated
│   ├── risk.py                  # hard rules + AI judgment
│   ├── pm.py                    # Portfolio Manager
│   ├── memory.py                # DB-read agent (no LLM)
│   └── universe.py              # deterministic factor prefilter (no LLM)
├── pipeline/
│   ├── orchestrator.py          # composes agents into LangGraph DAG (NOT a god file — only graph wiring)
│   └── state.py                 # TypedDict for pipeline state
├── schemas/
│   ├── reports.py               # FundamentalReport, NewsReport, etc.
│   ├── decisions.py             # PMDecision, RiskDecision, DebateOutcome
│   └── memory.py                # MemoryContext, PastCall
├── data/
│   ├── reader.py                # DuckDB read interface
│   ├── sync.py                  # akshare ingestion (called by cmd/data-sync/main.py)
│   └── cutoff.py                # backtest cutoff prompt-prefix helpers
├── backtest/
│   ├── runner.py                # historical sweep
│   └── prompts.py               # cutoff-masking system-prompt prefix
├── audit/
│   └── writer.py                # decisions table writer (used by both pipeline and backtest)
├── llm/
│   ├── client.py                # OpenAI-compatible wrapper, model selection per agent
│   └── budget.py                # cost tracking, monthly cap enforcement
└── main.py                      # FastAPI shell — exposes /pipeline/run, /backtest/run, /healthz
```

**Cohesion rule**: each file owns its prompt, schema mapping, and invocation logic. The `orchestrator.py` only wires nodes; it doesn't contain analyst logic. If you want to know how the Fundamental Analyst works, you read `agents/fundamental.py` and nothing else.

**Coupling rule**: agents talk to each other only through the schemas in `schemas/`. The orchestrator passes typed state objects; agents never call each other directly. This means each agent is testable in isolation with mocked LLM client + mocked DB reader.

**`cmd/data-sync/`** is a Python entrypoint at the repo root (not under `services/agent-py/`):

```
cmd/data-sync/
└── main.py                      # CLI: --mode {full,incremental,universe,news}
                                 # imports from services/agent-py/app/data/sync.py
```

Run as `python -m cmd.data-sync.main --mode incremental`.

### Migration approach

Don't do this restructure as one big-bang move. Stage it:

1. Land deletions first (the safest move; tests catch breakage immediately)
2. Promote `quant_task/service/strategy/` → `internal/strategy/` (single git mv)
3. Add new `internal/{data,backtest,api,audit,middleware}/` packages incrementally as each is built
4. Move existing handlers from `quant_task/controller/` and `market_data/controller/` into `internal/api/` only after old layers are unused

Each step is a separate commit; revertible.

## Data layer

### Storage

**DuckDB** (single file at `data/quant.duckdb`). Chosen over MySQL/Postgres because:

- Single-user, single-machine: no need for client-server.
- Cross-sectional queries (`SELECT ... FROM daily_quotes WHERE date = '2024-01-15' ORDER BY ...`) hit columnar storage — 5-10× faster than row-store on this workload.
- File-based: trivial backup, version with snapshot files.
- Queryable from Python, Go, and CLI without code change.
- Zero ops overhead.

### Schema

```sql
-- 5+ years of daily OHLCV, 复权 factor included so we can compute either raw or post-adjusted prices on read
CREATE TABLE daily_quotes (
  symbol      TEXT NOT NULL,        -- '600519.SH' canonical form
  date        DATE NOT NULL,
  open        DOUBLE,
  high        DOUBLE,
  low         DOUBLE,
  close       DOUBLE,
  volume      BIGINT,
  amount      DOUBLE,                -- 成交额 (CNY)
  adj_factor  DOUBLE,                -- 后复权
  PRIMARY KEY (symbol, date)
);

-- Quarterly + annual financials, point-in-time (the version we knew at the time of report release)
CREATE TABLE financials (
  symbol            TEXT NOT NULL,
  report_period     DATE NOT NULL,   -- '2024-09-30'
  announce_date     DATE NOT NULL,   -- when we actually saw it (critical for backtest)
  total_revenue     DOUBLE,
  net_profit        DOUBLE,
  operating_cf      DOUBLE,
  total_assets      DOUBLE,
  total_equity      DOUBLE,
  total_liab        DOUBLE,
  PRIMARY KEY (symbol, report_period)
);

-- News headlines + abstract, for the News Analyst agent
CREATE TABLE news (
  news_id      TEXT PRIMARY KEY,
  symbol       TEXT,                  -- nullable: macro news affects all
  publish_ts   TIMESTAMP NOT NULL,
  source       TEXT NOT NULL,         -- 'eastmoney' | 'sina' | 'cninfo' | etc.
  title        TEXT NOT NULL,
  abstract     TEXT,
  url          TEXT,
  fetched_ts   TIMESTAMP NOT NULL
);
CREATE INDEX news_symbol_ts ON news(symbol, publish_ts);

-- Universe membership
CREATE TABLE universe (
  symbol       TEXT PRIMARY KEY,
  name         TEXT,
  market       TEXT,                  -- 'SH' | 'SZ' | 'BJ'
  industry     TEXT,
  list_date    DATE,
  delist_date  DATE                   -- NULL for active stocks
);

-- Decision audit
CREATE TABLE decisions (
  decision_id    TEXT PRIMARY KEY,
  decision_ts    TIMESTAMP NOT NULL,
  cycle_id       TEXT NOT NULL,        -- groups decisions made in the same pipeline run
  symbol         TEXT NOT NULL,
  action         TEXT NOT NULL,        -- 'buy' | 'sell' | 'hold'
  target_weight  DOUBLE,               -- in [0, 1]
  agent_inputs   JSON,                 -- universe row, financials snapshot, news heads
  agent_outputs  JSON,                 -- every agent's structured output
  rationale      TEXT,                 -- PM's narrative
  human_action   TEXT,                 -- nullable; the human's actual override
  executed_at    TIMESTAMP,            -- nullable; when human + broker actually filled
  realized_pnl_30d DOUBLE,             -- joined later by an evaluation job
  realized_pnl_90d DOUBLE,
  benchmark_pnl_30d DOUBLE,            -- 沪深300 same window, for true alpha
  benchmark_pnl_90d DOUBLE,
  prompt_version TEXT NOT NULL,        -- e.g., 'v3-2026-06-12' — changes invalidate cross-version P&L comparisons
  llm_models JSON                      -- which model each agent used; affects cost + reproducibility
);
CREATE INDEX decisions_cycle ON decisions(cycle_id);
CREATE INDEX decisions_symbol_ts ON decisions(symbol, decision_ts);
```

### Sources & ingestion

| Field | Source | Frequency | Notes |
|---|---|---|---|
| Daily OHLCV | `akshare.stock_zh_a_hist` | Daily 18:00 (post-close) | Free, full A-share, ~5500 symbols |
| Financials | `akshare.stock_financial_em` | Weekly | Quarterly reports trickle out; weekly cadence catches new releases |
| Corporate actions | `akshare.stock_zh_a_factor_em` | Weekly | For adj_factor — needed before next sync, otherwise prices look wrong |
| News headlines | `akshare.stock_news_em` (per ticker) + `akshare.stock_news_main_cx` (macro) | Daily | News is rate-limited; cap at top-100 watch list daily |
| Universe membership | `akshare.stock_zh_a_spot_em` (snapshot) + `akshare.stock_info_a_code_name` | Weekly | Catches new IPOs, ST status changes, delistings |

### `cmd/data-sync/` script

Single Python entrypoint:

```bash
python cmd/data-sync/main.py --mode incremental
python cmd/data-sync/main.py --mode full --since 2019-01-01    # bootstrap
python cmd/data-sync/main.py --mode universe                   # refresh universe only
python cmd/data-sync/main.py --mode news --watchlist-only      # news for current holdings + recent decisions
```

Failure → notify via ServerChan or DingTalk webhook (env-configured). Schedule via macOS launchd plist or Linux systemd timer.

**First-run bootstrap**: ~30-60 minutes, ~5500 symbols × 5 years. Subsequent incremental: 5-10 minutes.

## AI Agent rebuild

### Pydantic schemas (`agents/schemas.py`)

Every agent declares its output as a Pydantic model. LangGraph state is a typed `TypedDict`. The validation step prevents free-text drift and gives the PM agent a deterministic shape to reason over.

```python
# Per-stock analyst outputs
class FundamentalReport(BaseModel):
    score: int = Field(..., ge=0, le=100)
    key_metrics: dict[str, float]                 # {'roe': 0.18, 'net_margin': 0.25, ...}
    concerns: list[str]                           # ['毛利率连续两季度下滑', ...]
    thesis: str                                   # 2-3 sentence summary
    confidence: int = Field(..., ge=0, le=100)

class TechnicalReport(BaseModel):
    regime: Literal['trending', 'ranging', 'breakout', 'breakdown']
    signal_strength: int = Field(..., ge=0, le=100)
    key_levels: dict[str, float]                  # {'support': 30.5, 'resistance': 35.2}
    indicators: dict[str, float]                  # {'rsi_14': 65, 'macd_signal': 'cross_up', ...}

class NewsReport(BaseModel):
    sentiment: float = Field(..., ge=-1, le=1)
    material_events: list[MaterialEvent]
    red_flags: list[str]
    coverage_window_days: int

class MaterialEvent(BaseModel):
    event_type: Literal['earnings', 'policy', 'mgmt_change', 'shareholder_change',
                        'lawsuit', 'fraud_allegation', 'partnership', 'other']
    date: date
    summary: str
    impact: Literal['positive', 'negative', 'neutral']

class IndustryReport(BaseModel):
    sector: str
    macro_tailwind: int = Field(..., ge=-3, le=3)  # -3 = strong headwind, +3 = strong tailwind
    peer_position: Literal['leader', 'top_quartile', 'middle', 'lagging']
    key_drivers: list[str]

class DebateOutcome(BaseModel):
    bull_thesis: str
    bull_target_pct: float                         # e.g., +25
    bear_thesis: str
    bear_target_pct: float                         # e.g., -10
    key_disagreement: str
    bull_final_confidence: int = Field(..., ge=0, le=100)
    bear_final_confidence: int = Field(..., ge=0, le=100)

class RiskDecision(BaseModel):
    verdict: Literal['pass', 'size_cap', 'veto']
    max_weight: float | None                       # if size_cap
    reasons: list[str]                             # always, even on pass
    hard_rule_violations: list[str]                # deterministic rule failures, if any

class PMDecision(BaseModel):
    symbol: str
    action: Literal['buy', 'sell', 'hold']
    target_weight: float = Field(..., ge=0, le=1)
    confidence: int = Field(..., ge=0, le=100)
    rationale: str                                 # narrative for the audit log
    contributing_signals: dict[str, str]           # which agent's view tipped which way
```

### Bull/Bear sequential debate

The current implementation runs Bull and Bear in parallel (each generates a thesis independently) — that's not a debate, it's two monologues.

The fix: run them sequentially, with each side seeing the other's previous output:

```python
# Round 1: Bull writes initial thesis given all analyst reports
bull_initial = await llm.invoke(BULL_PROMPT_R1.format(reports=analyst_reports))

# Round 2: Bear sees Bull's thesis, must rebut specific claims
bear_rebuttal = await llm.invoke(BEAR_PROMPT_R2.format(
    reports=analyst_reports,
    bull_thesis=bull_initial
))

# Round 3: Bull sees Bear's rebuttal, defends or concedes
bull_final = await llm.invoke(BULL_PROMPT_R3.format(
    reports=analyst_reports,
    bull_initial=bull_initial,
    bear_rebuttal=bear_rebuttal
))

# Compose DebateOutcome with both sides' final conviction
```

Cost per debate: ~3 LLM calls (vs. current 2). For 50 candidates × 1 debate = 150 calls/day. At ¥0.05/call → ¥7.50/day → ¥225/month. Acceptable.

### Universe Selector (factor pre-filter)

Pure Python, no LLM. Run before the per-stock analyst loop. Reduces 5500 symbols to ~50 candidates.

```python
def select_universe(date: date, db: DuckDB) -> list[str]:
    """Return ~50 candidates for AI analysis on `date`."""
    # 1. Listed for at least 1 year (no IPO noise)
    # 2. Not ST, not in delisting risk warning
    # 3. Avg daily turnover ≥ 50M CNY (liquidity)
    # 4. Not currently suspended
    # 5. Filter by composite factor score (top 20% on momentum + low vol + ROE)
    # 6. Cap at 50, sorted by composite score desc
```

Why deterministic instead of AI: this is high-volume, low-judgment work. Looking at 5500 candidates with an LLM would cost ¥275/day and add no value over a SQL query. The AI gets to spend its budget on the 50 that matter.

### Memory Agent

Reads past 30 days of decisions + their outcomes from the audit DB. Provides context to the PM:

```python
class MemoryContext(BaseModel):
    recent_calls_on_this_symbol: list[PastCall]   # last 5 calls on this ticker
    similar_setup_outcomes: list[PastCall]        # cluster by sector + factor signature
    pm_calibration: dict[str, float]              # {'high_conf_hit_rate_30d': 0.62, ...}

class PastCall(BaseModel):
    decision_ts: datetime
    action: str
    target_weight: float
    realized_pnl_pct: float | None                # may be None if too recent
    rationale_excerpt: str
```

The PM sees this in its prompt: "Last quarter you called this stock buy at 5% weight; it returned -8%. Bear's thesis at the time mentioned supply chain risk that did materialize."

Phase 1 implements this; the actual learning loop (changing PM behavior based on memory) is implicit — the PM is told to consider memory; we don't fine-tune.

## Decision Audit

Every pipeline run writes one row per ticker considered (whether ultimately bought, sold, or held). The audit record is a complete reproduction artifact: someone can replay the pipeline with the same inputs and verify the agent outputs are deterministic given fixed prompts and a fixed seed (modulo LLM nondeterminism, which we'll log).

A separate evaluation job runs daily:

```python
# Backfill realized P&L into past decisions
def backfill_outcomes(today: date, db: DuckDB):
    # For each decision_ts T, lookup price at T and at T+30, T+90
    # Compute realized return; update realized_pnl_30d, realized_pnl_90d
    # Skip rows where T+30 hasn't elapsed yet
```

This dataset becomes the **only honest measure of whether the AI is helping**. After 6 months of decisions, we can ask:

- Per-agent precision: when Fundamental Analyst gave score ≥ 80, did 30-day return beat the universe?
- Per-debate signal: did high bull-confidence picks outperform high bear-confidence picks?
- Risk Officer veto value: did vetoed names actually underperform?

Without this, we can't tell agent value from luck.

## AI Historical Backtest

This is the most important piece in Phase 1, and the most underspecified in the original codebase.

### Why it must exist

Without historical backtest, we cannot tell if the agent has any edge. If we wire it to a broker on day one, we are doing experimental science with our own capital.

### Why it's hard

1. **LLM training cutoff**: GPT-4o knows what happened in 2024 H1 if we ask about a 2023 stock pick. The model can "remember" the actual outcome and back-rationalize a thesis. We must mask this.

2. **Point-in-time data**: financial reports get restated; the AI must see the version known on date T, not the latest revision.

3. **News timing**: news has a publish timestamp; we must filter `publish_ts ≤ decision_ts`.

4. **Adjusted prices**: the AI sees fundamentals as known on T, but pretty-printed prices should still use T's adjusted (post-split) values for comparability.

### Approach

```python
class BacktestRun:
    """Replay the agent on historical dates with knowledge cutoff applied."""

    def __init__(self, db: DuckDB, llm_cutoff: date):
        # llm_cutoff: the LLM's training data cutoff. Don't backtest dates after this minus a buffer.
        self.db = db
        self.llm_cutoff = llm_cutoff

    def run_at(self, decision_date: date) -> list[PMDecision]:
        # 1. Build universe as it was on decision_date (no future delistings)
        # 2. Load financials with announce_date ≤ decision_date (point-in-time)
        # 3. Load news with publish_ts ≤ decision_date (top N most recent)
        # 4. Inject system prompt prefix: "Today is {decision_date}. You have no
        #    knowledge of events after this date. Do not reference any specific
        #    market price, news headline, or company event from after this date.
        #    If a piece of context appears to be from after this date, ignore it."
        # 5. Run pipeline → save decisions tagged with cycle_id='backtest_{decision_date}'
        # 6. Compare to realized 30d/90d returns from daily_quotes

    def run_window(self, start: date, end: date, freq: str = 'monthly'):
        # Sweep monthly (or weekly) decision points; emit per-period agent outputs;
        # compute equity curve assuming target_weights are filled at decision_date close
```

### Cost & runtime estimate

- 5 years × 12 months = 60 decision dates
- 50 candidates per date × ~10 LLM calls per candidate (4 analysts + 3 debate + risk + PM + a Memory call) = 500 calls/date
- Total: 30,000 calls × ¥0.05/call = **¥1,500 for one full backtest run**
- Runtime: ~2-3 hours assuming 10 concurrent calls

This cost is acceptable as long as we don't tweak prompts daily. Treat it like a unit test: run on every meaningful prompt change.

### Cutoff caveat

GPT-4o cutoff is roughly Oct 2023; Claude Sonnet 4.6 is around early 2025. We can't truthfully backtest dates after the cutoff (the model has seen it). For a useful sample, backtest 2019-01-01 through max(LLM cutoff − 6 months). Even with the buffer, we get 4+ years of monthly samples.

Acknowledged limitation: even with cutoff masking, the model has structural knowledge ("China crackdown on EdTech happened summer 2021") that biases its 2020 reasoning. We can't fully eliminate this. A regime-shift sanity check (does the agent perform similarly in pre- vs post-cutoff windows when both have ample history?) is the closest we can get to a fairness measure.

## Single-user auth

Replace JWT with environment-token bearer. The Go gateway middleware:

```go
// internal/middleware/single_user.go
func SingleUser(expectedToken string) gin.HandlerFunc {
    return func(c *gin.Context) {
        if expectedToken == "" {
            // Token unset → reject all requests. Forces config.
            c.AbortWithStatusJSON(http.StatusUnauthorized,
                gin.H{"error": "QUANT_TOKEN env not configured"})
            return
        }
        got := strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer ")
        if got != expectedToken {
            c.AbortWithStatusJSON(http.StatusUnauthorized,
                gin.H{"error": "invalid token"})
            return
        }
        c.Next()
    }
}
```

Frontend reads token from `localStorage` (set once manually). No login flow, no users table, no JWT library, no rotating secret. The user controls the env at startup.

This is appropriate for self-trading because the threat model is:
- Not data theft (the data's all public anyway)
- Not user-account hijacking (no users)
- Just "don't let the random LAN scanner POST to /execute"

## Phase 1 Acceptance Criteria

1. ✅ Git tag `v1-saas-demo` created from current `main` HEAD before any deletions.
2. ✅ Net LOC reduced from ~12k to ~6k after deletions (excluding fixtures and the new components).
3. ✅ `python cmd/data-sync/main.py --mode full --since 2019-01-01` populates DuckDB with ≥ 5500 symbols × 5 years of daily OHLCV + financials + 4 weeks of news.
4. ✅ `python cmd/data-sync/main.py --mode incremental` runs in < 10 minutes after the bootstrap.
5. ✅ launchd / systemd timer fires the incremental sync on every trading day at 18:00 local.
6. ✅ The new agent pipeline runs on a single ticker via `python -m app.agents.pipeline run --symbol 600519.SH --date today` and produces a complete `PMDecision` validated against the schemas.
7. ✅ End-to-end: `python -m app.agents.pipeline run --date today` (no `--symbol`) runs Universe Selector → per-stock analysts → debate → risk → PM across the selected ~50 candidates, producing a list of `PMDecision`s within 10 minutes.
8. ✅ Decision is written to the `decisions` table with all agent outputs as JSON.
9. ✅ Backtest harness `python -m app.agents.backtest run --start 2022-01-01 --end 2023-06-30 --freq monthly` completes one full sweep, writes 18 cycle results, and emits an equity curve.
10. ✅ Backtest results joinable to `daily_quotes` for outcome P&L reconstruction.
11. ✅ Single-user auth: requests with the right `Authorization: Bearer …` succeed; without it, 401.
12. ✅ All existing Go tests still pass (the strategy package and market_data tests stay green).
13. ✅ A new test, `python -m app.agents.test_pipeline`, confirms the pipeline survives a deliberately corrupted analyst output (e.g., schema validation rejects it before reaching the PM).

## Risks & open questions

| Risk | Likelihood | Mitigation |
|---|---|---|
| akshare blocks scraping mid-bootstrap | Medium | Split bootstrap into chunks (1 year at a time); add resume logic; switch to Tushare Pro (¥500/yr) if persistent |
| News data quality is poor (missing or noise) | High | Start with eastmoney + cninfo; manually inspect a week of output; iterate. Don't gate Phase 1 on perfect news. |
| LLM cost exceeds budget when running daily live + occasional backtest | Medium | Cap candidates to 30 instead of 50 (saves 40%); use Haiku for analysts and Opus only for PM; check monthly LLM bill |
| Agent's 30-day P&L correlation looks like noise after 6 months of decisions | High | This is the actual question. If the agent has no edge, we'll know — and the response is to redesign prompts, change data inputs, or accept this isn't profitable. The whole audit DB exists to reveal this fact early, not hide it. |
| Cutoff masking doesn't fully prevent leakage | Medium | Validate with a sanity check: agent's pre-cutoff vs post-cutoff hit rate. If gap is large, model is leaking; replace prompts that name dates / events |
| Strategy package interface doesn't extend cleanly to portfolio-level (Phase 2 problem) | Low | Phase 2 redesigns explicitly; Phase 1 leaves single-asset Engine intact |
| Prompt iteration invalidates historical agent_outputs comparability | High (we will iterate prompts) | Every agent has a `prompt_version` constant. The `decisions.prompt_version` field freezes which version made the call. Cross-version P&L comparisons are explicitly NOT computed automatically. A prompt change means starting a new evaluation cohort. |
| Verifying actual LLM cutoff dates | Low | Before backtest, run a probe: ask the model "what happened on date X" for several X values; identify the latest date the model gives confident detail on. Use that minus 60-day buffer as the backtest end date. |
| User shares an AI-generated signal publicly (e.g., on Weibo / 雪球) | Low (depends on user) | Personal use only. **Sharing AI-generated investment recommendations publicly likely qualifies as 投资顾问业务** under 《证券投资顾问业务暂行规定》 and requires a license. The pipeline output is intended for the operator's own account only. This is a process discipline, not an enforced gate. |

## What's deferred

To **Phase 2** (cross-sectional engine):
- Portfolio backtest engine (multi-asset, monthly rebalance)
- Portfolio strategy interface (vs current per-asset Strategy interface)
- Risk-parity / equal-weight / signal-weighted allocators
- Rolling factor research workbench

To **Phase 3** (paper-to-live):
- Broker abstraction (QMT XtQuant, Ptrade, IB, simulated)
- Real-time order management
- Position reconciliation between agent's beliefs and broker reality

To **Phase 4** (monitoring + risk):
- PnL dashboard with attribution by agent / sector / factor
- Drawdown alerts
- Position-vs-benchmark exposure monitoring
- Human override workflow

## Out of scope permanently

- Multi-user / multi-tenant features
- Public REST APIs for third parties
- Mobile app
- Live broadcasting / sharing of signals
- Selling subscriptions / SaaS revenue

These are explicitly **not part of this product** under the self-trading framing.
