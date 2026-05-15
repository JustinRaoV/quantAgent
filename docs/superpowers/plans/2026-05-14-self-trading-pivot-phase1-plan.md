# Self-Trading Pivot Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax for tracking. Open this plan in a fresh session to execute.

**Goal:** Pivot QuantAgent from SaaS demo to single-user AI-driven self-trading workbench: build local DuckDB-backed dataset, rebuild AI agent as 9-role typed pipeline with audit trail, add point-in-time AI backtest, and slim the codebase by ~6k LOC.

**Architecture:** 9 specialized AI agents (Fundamental, Technical, News, Industry, Bull, Bear, Risk, PM, Memory) wired through LangGraph; each agent in its own file with Pydantic-validated I/O. Universe Selector (deterministic factor prefilter, no LLM) prunes 5500→50 before AI runs. Decisions written to DuckDB audit table joinable to realized P&L + benchmark. Backtest harness replays the pipeline on historical dates with LLM-cutoff masking.

**Tech Stack:** Go 1.24, Python 3.13 (uv), DuckDB, LangGraph 1.x, akshare, Pydantic v2, Anthropic SDK (Haiku/Sonnet/Opus tiered).

**Spec:** [`docs/superpowers/specs/2026-05-14-self-trading-pivot-design.md`](../specs/2026-05-14-self-trading-pivot-design.md) (commit `701a0fa`).

**Time budget:** 3-day spike + 5-week main = ~28 working days.

---

## File Structure (target post-Phase-1)

```
quantagent/
├── cmd/
│   └── data-sync/main.py             # NEW: akshare ingestion CLI
├── data/                             # NEW: DuckDB file lives here (gitignored)
│   └── quant.duckdb
├── services/
│   ├── api-gateway-go/
│   │   ├── cmd/
│   │   │   ├── gateway/              # slimmed single-user HTTP
│   │   │   └── quant/                # NEW: CLI for backtest/signals
│   │   └── internal/
│   │       ├── strategy/             # promoted from quant_task/service/strategy/
│   │       ├── backtest/             # NEW: replaces orchestrator.go
│   │       ├── data/                 # NEW: DuckDB Go reader
│   │       ├── market_data/          # slimmed: provider + kline_normalize only
│   │       ├── api/                  # NEW: gin handlers (ex /controller layers)
│   │       ├── audit/                # NEW: Go-side decision writer
│   │       ├── middleware/           # NEW: single-user bearer auth
│   │       └── bootstrap/            # slimmed config loader
│   └── agent-py/app/
│       ├── agents/                   # ONE FILE PER AGENT
│       │   ├── fundamental.py
│       │   ├── technical.py
│       │   ├── news.py
│       │   ├── industry.py
│       │   ├── debate.py             # Bull/Bear sequential
│       │   ├── risk.py
│       │   ├── pm.py
│       │   ├── memory.py
│       │   └── universe.py           # deterministic, no LLM
│       ├── pipeline/
│       │   ├── orchestrator.py       # LangGraph DAG wiring
│       │   └── state.py
│       ├── schemas/                  # Pydantic
│       │   ├── reports.py
│       │   ├── decisions.py
│       │   └── memory.py
│       ├── data/                     # DuckDB read + akshare sync
│       │   ├── reader.py
│       │   ├── sync.py
│       │   └── cutoff.py
│       ├── backtest/
│       │   ├── runner.py
│       │   └── prompts.py
│       ├── audit/writer.py
│       ├── llm/
│       │   ├── client.py             # tiered Haiku/Sonnet/Opus
│       │   └── budget.py             # ¥3000/mo cap
│       └── main.py                   # FastAPI shell
└── apps/web/                         # slimmed single-user dashboard
```

**Deleted entirely:** `services/api-gateway-go/internal/module/{auth,strategy_template,agent,config}/`, `internal/pkg/{jwt,mq,ws}/`, `apps/web/src/{app/login,app/register,app/settings,components/AuthGuard.tsx,components/Toast.tsx,components/ErrorBanner.tsx}`.

---

## Conventions

- **Working directory** for shell: repo root `/Users/justin/project/school/quantAgent`
- **Go path setup** (every Go command): `export PATH=/usr/local/go/bin:$PATH`
- **Python deps**: managed by `uv` in `services/agent-py/`
- **DuckDB Go driver**: `github.com/marcboeker/go-duckdb/v2` (CGO — needs `CGO_ENABLED=1`)
- **Branch**: create `pivot/phase1` from `main`; tag `v1-saas-demo` before starting
- **Commit format**: Conventional Commits (`feat:`, `refactor:`, `test:`, `chore:`, `docs:`)
- **TDD discipline**: every behavioural change has a test BEFORE the implementation
- **Mock LLMs in tests**: zero real-LLM calls in CI (use `unittest.mock` fixtures)

---

## Pre-Phase Spike (3 days, blocks main work)

The spike de-risks the four assumptions Phase 1 depends on. **If any task fails, write a memo and revise the spec before continuing.**

### Task S1: akshare full-sector bootstrap

**Files:** Create `scripts/spike/s1_akshare_bootstrap.py`

- [ ] Write a one-shot script that pulls 食品饮料 sector (~80 symbols) × 5 years of daily OHLCV via `akshare.stock_zh_a_hist`, writes to `/tmp/spike_quotes.parquet`
- [ ] Run: `cd services/agent-py && uv run python ../../scripts/spike/s1_akshare_bootstrap.py`
- [ ] Pass criteria (record in `docs/superpowers/spike-report.md`):
  - Wall time < 30 min
  - ≥ 95% of symbols have ≥ 1100 trading days (5y × ~250)
  - No HTTP 429 / IP block during the run
- [ ] Commit script + spike-report

### Task S2: akshare news quality

**Files:** Create `scripts/spike/s2_akshare_news.py`

- [ ] Pull news for 10 watchlist tickers (600519/000001/000858/300750/600036/601318/000725/002594/600276/300059) × last 60 days via `akshare.stock_news_em`
- [ ] Hand-classify a random 50 of the returned items: material event vs noise
- [ ] Pass criteria: ≥ 60% material; record breakdown of categories (earnings / mgmt change / policy / fluff / macro)
- [ ] Commit findings to spike-report

### Task S3: 10-ticker mini-pipeline cost validation

**Files:** Create `scripts/spike/s3_cost_check.py`

- [ ] Stub a minimal pipeline (no LangGraph yet — just sequential calls) that runs Fundamental + Technical + News + Industry + 1-round Bull + 1-round Bear + Risk + PM on 10 tickers using current Anthropic API (Haiku for analysts, Sonnet for debate/risk, Opus for PM)
- [ ] Record actual per-call cost from Anthropic billing API or `usage` field in response
- [ ] Pass criteria: per-ticker cost within 20% of spec estimate (~¥0.12/ticker)
- [ ] If exceeds budget: identify which agent is over (likely PM if context too big), document and adjust spec model tier

### Task S4: end-to-end on historical date with schema validation

**Files:** Create `scripts/spike/s4_e2e_validate.py`

- [ ] Pick historical date 2023-06-15. Pre-fetch financials (point-in-time) + news (publish_date ≤ 2023-06-15) + OHLCV for 5 tickers from spike data
- [ ] Run mini-pipeline (same as S3) but force structured output via `response_format=json_object`
- [ ] Validate each agent's output against draft Pydantic schemas
- [ ] Pass criteria: all 5 × 8 = 40 schema validations succeed within 1 retry-with-feedback per agent
- [ ] Record any schema fields that LLMs struggle with → adjust schemas in Stage 4

### Task S5 (commit gate): create `pivot/phase1` branch + tag

```bash
git tag v1-saas-demo                    # snapshot of current main
git push origin v1-saas-demo
git checkout -b pivot/phase1
```

After all spike tasks pass:

```bash
git add scripts/spike/ docs/superpowers/spike-report.md
git commit -m "spike: validate akshare + LLM tiered cost + schema feasibility for Phase 1"
```

---

## Stage 1: Foundation — delete SaaS overhead (Week 1, 5 tasks)

### Task 1.1: snapshot + branch

- [ ] On `pivot/phase1` (created in S5). Verify: `git branch --show-current` returns `pivot/phase1`
- [ ] Run `go test ./...` and `cd apps/web && npm run lint` to baseline. All green expected.

### Task 1.2: delete Go SaaS modules (one big atomic commit)

**Files to delete:**
- `services/api-gateway-go/internal/module/auth/` (entire)
- `services/api-gateway-go/internal/module/strategy_template/` (entire)
- `services/api-gateway-go/internal/module/agent/` (entire)
- `services/api-gateway-go/internal/module/config/` (entire)
- `services/api-gateway-go/internal/pkg/jwt/` (entire)
- `services/api-gateway-go/internal/pkg/mq/` (entire)
- `services/api-gateway-go/internal/pkg/ws/` (entire)

**Files to modify:**
- `services/api-gateway-go/cmd/gateway/main.go`: remove imports + wiring of deleted modules
- `services/api-gateway-go/internal/router/router.go`: remove auth middleware, delete routes for `/api/v1/auth/*`, `/api/v1/config/*`, `/api/v1/strategy_templates/*`, `/api/v1/agent/*`, `/ws/*`
- `services/api-gateway-go/internal/bootstrap/`: delete `kafka.go`, `redis.go` if WS hub gone; keep `mysql.go` for now (Stage 3 uses DuckDB instead)

Steps:
- [ ] `rm -rf services/api-gateway-go/internal/module/{auth,strategy_template,agent,config}`
- [ ] `rm -rf services/api-gateway-go/internal/pkg/{jwt,mq,ws}`
- [ ] Edit `cmd/gateway/main.go`: comment-out / delete all references. Repeat until `go build ./...` is clean.
- [ ] Edit `router.go`: prune deleted route groups
- [ ] `export PATH=/usr/local/go/bin:$PATH && cd services/api-gateway-go && go build ./...` — must be clean
- [ ] `go test ./...` — remaining tests must pass (some may have been deleted; that's fine)
- [ ] `git add -A && git commit -m "refactor(gateway): delete SaaS modules — auth, strategy_template, agent, config, jwt, mq, ws"`

### Task 1.3: slim quant_task module

**Files to delete:**
- `services/api-gateway-go/internal/module/quant_task/controller/`
- `services/api-gateway-go/internal/module/quant_task/repository/`
- `services/api-gateway-go/internal/module/quant_task/dto/`
- `services/api-gateway-go/internal/module/quant_task/service/orchestrator.go` (replaced by `internal/backtest/` in Stage 2)
- `services/api-gateway-go/internal/module/quant_task/service/ai_strategy.go` (Python takes over AI)
- `services/api-gateway-go/internal/module/quant_task/service/service.go`, `service_test.go` (CRUD over DB irrelevant)

**Files to keep (will be moved in Stage 2):**
- `services/api-gateway-go/internal/module/quant_task/service/strategy/` (entire — promoted to `internal/strategy/` in Task 2.1)

Steps:
- [ ] `rm -rf` the listed paths
- [ ] Update `cmd/gateway/main.go` to remove all `quant_task` imports + wiring
- [ ] Update `router.go` — delete the `quant` route group
- [ ] `go build ./...` clean; `go test ./internal/module/quant_task/service/strategy/...` still green
- [ ] `git commit -m "refactor(quant_task): delete controller/repository/dto/orchestrator/ai_strategy — keep strategy package only"`

### Task 1.4: slim market_data module

**Delete:**
- `internal/module/market_data/controller/`
- `internal/module/market_data/service/`
- `internal/module/market_data/dto/` — wait, this is imported by strategy package as `marketDTO`. **Keep dto.** Only delete `controller/` and `service/`.

Steps:
- [ ] `rm -rf services/api-gateway-go/internal/module/market_data/{controller,service}`
- [ ] Update main.go + router.go — remove `/api/v1/market_data/*` routes
- [ ] `go build ./...` clean
- [ ] `git commit -m "refactor(market_data): delete controller + service — keep provider + kline_normalize for backtest reuse"`

### Task 1.5: delete frontend SaaS pieces

**Delete:**
- `apps/web/src/app/login/` `apps/web/src/app/register/` `apps/web/src/app/settings/`
- `apps/web/src/components/{AuthGuard,Toast,ErrorBanner}.tsx`
- `apps/web/src/modules/auth/` `apps/web/src/modules/config/` `apps/web/src/modules/strategy_template/`
- `apps/web/src/app/(quant_task)/` (will be rebuilt minimally in Stage 8)

Steps:
- [ ] `rm -rf` the listed paths
- [ ] Edit `apps/web/src/app/layout.tsx` and `apps/web/src/app/Sidebar.tsx`: remove references to deleted routes
- [ ] `cd apps/web && npm run build` clean
- [ ] `git commit -m "refactor(web): delete login/register/AuthGuard/auth-module — single-user simplification"`

### Task 1.6: single-user env-token middleware

**Files:** Create `services/api-gateway-go/internal/middleware/single_user.go`, `..._test.go`

```go
package middleware

import (
    "net/http"
    "strings"
    "github.com/gin-gonic/gin"
)

// SingleUser returns a middleware that requires Authorization: Bearer <expectedToken>.
// If expectedToken is empty, all requests are rejected (forces explicit configuration).
func SingleUser(expectedToken string) gin.HandlerFunc {
    return func(c *gin.Context) {
        if expectedToken == "" {
            c.AbortWithStatusJSON(http.StatusUnauthorized,
                gin.H{"error": "QUANT_TOKEN env not configured"})
            return
        }
        got := strings.TrimPrefix(c.GetHeader("Authorization"), "Bearer ")
        if got == "" || got != expectedToken {
            c.AbortWithStatusJSON(http.StatusUnauthorized,
                gin.H{"error": "invalid token"})
            return
        }
        c.Next()
    }
}
```

Test:
```go
package middleware

import (
    "net/http"
    "net/http/httptest"
    "strings"
    "testing"
    "github.com/gin-gonic/gin"
)

func newRouter(token string) *gin.Engine {
    r := gin.New()
    r.GET("/p", SingleUser(token), func(c *gin.Context) { c.Status(200) })
    return r
}

func TestSingleUser_NoToken_Reject(t *testing.T) {
    r := newRouter("")
    w := httptest.NewRecorder()
    r.ServeHTTP(w, httptest.NewRequest("GET", "/p", nil))
    if w.Code != http.StatusUnauthorized { t.Fatalf("got %d", w.Code) }
}
func TestSingleUser_RightToken_Pass(t *testing.T) {
    r := newRouter("secret")
    req := httptest.NewRequest("GET", "/p", strings.NewReader(""))
    req.Header.Set("Authorization", "Bearer secret")
    w := httptest.NewRecorder()
    r.ServeHTTP(w, req)
    if w.Code != 200 { t.Fatalf("got %d", w.Code) }
}
func TestSingleUser_WrongToken_Reject(t *testing.T) {
    r := newRouter("secret")
    req := httptest.NewRequest("GET", "/p", nil)
    req.Header.Set("Authorization", "Bearer wrong")
    w := httptest.NewRecorder()
    r.ServeHTTP(w, req)
    if w.Code != http.StatusUnauthorized { t.Fatalf("got %d", w.Code) }
}
```

Steps:
- [ ] Write `single_user_test.go` first (TDD), run → fail (no implementation)
- [ ] Write `single_user.go` per above
- [ ] Run `go test ./internal/middleware/...` — all 3 PASS
- [ ] In `cmd/gateway/main.go`: read `QUANT_TOKEN` from env; pass to `router.NewEngine`
- [ ] In `router.go`: apply `middleware.SingleUser(d.Cfg.Token)` to all `/api/v1/*` routes; leave `/healthz` open
- [ ] Boot gateway with `QUANT_TOKEN=test123` and curl-verify access pattern
- [ ] `git commit -m "feat(middleware): single-user env-token auth replacing JWT"`

---

## Stage 2: Go directory restructure (Week 1-2, 4 tasks)

### Task 2.1: promote strategy package

```bash
git mv services/api-gateway-go/internal/module/quant_task/service/strategy services/api-gateway-go/internal/strategy
```

- [ ] Update all import paths: `find services/api-gateway-go -name "*.go" -exec sed -i.bak 's|internal/module/quant_task/service/strategy|internal/strategy|g' {} \;`
- [ ] `find services/api-gateway-go -name "*.go.bak" -delete`
- [ ] `go build ./...` clean
- [ ] `go test ./internal/strategy/...` green
- [ ] After this task `internal/module/quant_task/` should be empty — `rmdir` it
- [ ] `git commit -m "refactor: promote internal/module/quant_task/service/strategy to internal/strategy"`

### Task 2.2: create skeleton packages

**Files:** Create empty packages with doc.go each:
- `internal/data/doc.go` — DuckDB read interface (filled in Stage 3)
- `internal/backtest/doc.go` — backtest orchestrator (filled in Stage 7)
- `internal/api/doc.go` — gin handlers (filled in Stage 6)
- `internal/audit/doc.go` — audit writer (filled in Stage 6)

Each `doc.go` is just a package declaration + 3-line comment describing intended responsibility. Example:

```go
// Package data provides read access to the local DuckDB historical dataset.
// Used by internal/backtest for replay; not used by live HTTP path.
package data
```

- [ ] Create the 4 empty packages
- [ ] `go build ./...` clean (empty packages compile)
- [ ] `git commit -m "refactor: scaffold internal/{data,backtest,api,audit} packages"`

### Task 2.3: add DuckDB Go dependency

```bash
cd services/api-gateway-go
go get github.com/marcboeker/go-duckdb/v2@latest
```

- [ ] `CGO_ENABLED=1 go build ./...` succeeds (CGO needed for DuckDB)
- [ ] Verify build setup: `cat <<'EOF' > /tmp/dbtest.go && go run /tmp/dbtest.go && rm /tmp/dbtest.go`
  ```go
  package main
  import (
      "database/sql"
      _ "github.com/marcboeker/go-duckdb/v2"
      "fmt"
  )
  func main() {
      db, err := sql.Open("duckdb", "")
      if err != nil { panic(err) }
      defer db.Close()
      var v string
      db.QueryRow("SELECT version()").Scan(&v)
      fmt.Println("DuckDB version:", v)
  }
  ```
- [ ] `git commit -m "chore(go.mod): add go-duckdb v2 dependency"`

### Task 2.4: data dir + gitignore

- [ ] Create `data/` at repo root, add to `.gitignore`:
  ```
  /data/*.duckdb
  /data/*.duckdb.wal
  /data/*.parquet
  ```
- [ ] `git commit -m "chore: add data/ for DuckDB; gitignore the database files"`

---

## Stage 3: Data Layer (Week 2-3, 8 tasks)

### Task 3.1: DuckDB schema + Python migration runner

**Files:** Create `services/agent-py/app/data/__init__.py`, `services/agent-py/app/data/schema.sql`, `services/agent-py/app/data/sync.py` (initial migration only — actual sync impl in 3.3+)

`schema.sql` contains the 5 tables from spec §"Data layer/Schema" (daily_quotes, financials, news, universe, decisions). Copy verbatim from spec.

`sync.py` — initial:
```python
from pathlib import Path
import duckdb

DEFAULT_DB = Path(__file__).resolve().parents[3] / "data" / "quant.duckdb"

def open_db(path: Path | None = None) -> duckdb.DuckDBPyConnection:
    return duckdb.connect(str(path or DEFAULT_DB))

def migrate(conn: duckdb.DuckDBPyConnection) -> None:
    schema = (Path(__file__).parent / "schema.sql").read_text()
    conn.execute(schema)
```

Test: `services/agent-py/tests/data/test_migrate.py`
```python
import duckdb
from app.data.sync import migrate

def test_migrate_creates_tables():
    conn = duckdb.connect(":memory:")
    migrate(conn)
    tables = {r[0] for r in conn.execute("SELECT table_name FROM information_schema.tables").fetchall()}
    expected = {"daily_quotes", "financials", "news", "universe", "decisions"}
    assert expected.issubset(tables)

def test_decisions_has_benchmark_cols():
    conn = duckdb.connect(":memory:")
    migrate(conn)
    cols = {r[0] for r in conn.execute("DESCRIBE decisions").fetchall()}
    assert "benchmark_pnl_30d" in cols
    assert "prompt_version" in cols
```

Steps:
- [ ] Add `duckdb`, `pytest`, `akshare` to `services/agent-py/pyproject.toml` deps
- [ ] `cd services/agent-py && uv sync`
- [ ] Write test → fail (no migrate fn)
- [ ] Write `schema.sql` from spec + `sync.py`
- [ ] Run test → pass
- [ ] `git commit -m "feat(data): DuckDB schema + Python migration runner"`

### Task 3.2: cmd/data-sync CLI shell

**Files:** Create `cmd/data-sync/main.py`, `cmd/data-sync/__init__.py`

```python
"""Data sync CLI: pull A-share data from akshare into local DuckDB."""
import argparse
import sys
from pathlib import Path

# Add agent-py to path so we can import app.data
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "agent-py"))
from app.data.sync import open_db, migrate

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", required=True,
                        choices=["full", "incremental", "universe", "news"])
    parser.add_argument("--since", default="2019-01-01")
    parser.add_argument("--watchlist-only", action="store_true")
    args = parser.parse_args()
    
    conn = open_db()
    migrate(conn)
    
    if args.mode == "full":
        from app.data.akshare_quotes import sync_full
        sync_full(conn, since=args.since)
    elif args.mode == "incremental":
        from app.data.akshare_quotes import sync_incremental
        sync_incremental(conn)
    elif args.mode == "universe":
        from app.data.akshare_universe import sync_universe
        sync_universe(conn)
    elif args.mode == "news":
        from app.data.akshare_news import sync_news
        sync_news(conn, watchlist_only=args.watchlist_only)
    
    conn.close()
    print(f"sync mode={args.mode} done")

if __name__ == "__main__":
    main()
```

Steps:
- [ ] Create files. Sub-modules `akshare_quotes`, `akshare_universe`, `akshare_news` are filled in 3.3-3.5. For now, lazy-import works because `--mode` selects only one.
- [ ] Test stub: `cd services/agent-py && uv run python ../../cmd/data-sync/main.py --help` shows usage
- [ ] `git commit -m "feat(data-sync): CLI shell with mode dispatch"`

### Task 3.3: akshare daily_quotes ingestion

**Files:** `services/agent-py/app/data/akshare_quotes.py`, `tests/data/test_akshare_quotes.py`

Function shape:
```python
import akshare as ak
import duckdb
import pandas as pd
from datetime import date, timedelta

def fetch_one_symbol(code: str, market_suffix: str, start: str) -> pd.DataFrame:
    """code='600519', suffix='SH'. Returns DataFrame with columns:
    symbol, date, open, high, low, close, volume, amount, adj_factor."""
    raw = ak.stock_zh_a_hist(symbol=code, period="daily",
                              start_date=start.replace("-", ""),
                              end_date=date.today().strftime("%Y%m%d"),
                              adjust="hfq")
    raw = raw.rename(columns={"日期": "date", "开盘": "open", "最高": "high",
                              "最低": "low", "收盘": "close", "成交量": "volume",
                              "成交额": "amount"})
    raw["symbol"] = f"{code}.{market_suffix}"
    raw["adj_factor"] = 1.0  # akshare hfq already applied; placeholder
    return raw[["symbol", "date", "open", "high", "low", "close", "volume", "amount", "adj_factor"]]

def sync_full(conn: duckdb.DuckDBPyConnection, since: str) -> None:
    """Pull all A-shares listed at start of `since` window."""
    universe = conn.execute("SELECT symbol FROM universe WHERE delist_date IS NULL").fetchall()
    for (sym,) in universe:
        code, mkt = sym.split(".")
        df = fetch_one_symbol(code, mkt, since)
        conn.execute("INSERT OR REPLACE INTO daily_quotes SELECT * FROM df")

def sync_incremental(conn: duckdb.DuckDBPyConnection) -> None:
    """Fill from latest date in db to today, per symbol."""
    rows = conn.execute("""
        SELECT u.symbol, COALESCE(MAX(q.date), DATE '2019-01-01') AS last_date
        FROM universe u LEFT JOIN daily_quotes q ON u.symbol = q.symbol
        WHERE u.delist_date IS NULL
        GROUP BY u.symbol
    """).fetchall()
    for sym, last_date in rows:
        if last_date >= date.today() - timedelta(days=1):
            continue
        code, mkt = sym.split(".")
        df = fetch_one_symbol(code, mkt, (last_date + timedelta(days=1)).isoformat())
        if not df.empty:
            conn.execute("INSERT OR IGNORE INTO daily_quotes SELECT * FROM df")
```

Test (mocking akshare):
```python
from unittest.mock import patch, MagicMock
import pandas as pd
import duckdb
from app.data.sync import migrate
from app.data.akshare_quotes import fetch_one_symbol, sync_full

def test_fetch_one_symbol_shape():
    fake = pd.DataFrame({"日期": ["2024-01-02"], "开盘": [100.0], "最高": [105.0],
                         "最低": [99.0], "收盘": [103.0], "成交量": [1000], "成交额": [103000]})
    with patch("akshare.stock_zh_a_hist", return_value=fake):
        df = fetch_one_symbol("600519", "SH", "2024-01-01")
    assert list(df.columns) == ["symbol","date","open","high","low","close","volume","amount","adj_factor"]
    assert df.iloc[0]["symbol"] == "600519.SH"

def test_sync_full_populates_table():
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute("INSERT INTO universe VALUES ('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)")
    fake = pd.DataFrame({"日期": ["2024-01-02"], "开盘": [100.0], "最高": [105.0],
                         "最低": [99.0], "收盘": [103.0], "成交量": [1000], "成交额": [103000]})
    with patch("akshare.stock_zh_a_hist", return_value=fake):
        sync_full(conn, "2024-01-01")
    n = conn.execute("SELECT COUNT(*) FROM daily_quotes").fetchone()[0]
    assert n == 1
```

Steps:
- [ ] Write test → fail
- [ ] Write `akshare_quotes.py`
- [ ] Run test → pass
- [ ] `git commit -m "feat(data): akshare daily_quotes full + incremental sync"`

### Task 3.4: akshare financials ingestion

**Files:** `services/agent-py/app/data/akshare_financials.py`, test

Function `sync_financials(conn, since: str)` — pulls quarterly reports via `ak.stock_financial_em(stock=code)`, normalizes columns to match `financials` schema, INSERT OR REPLACE keyed on `(symbol, report_period)`. Critical: also store `announce_date` (the day the report was published) — used by backtest for point-in-time queries.

Test pattern: same shape as 3.3 (mock akshare, verify table populates). 1 happy-path test.

- [ ] Write test → fail
- [ ] Write `akshare_financials.py` (~50 LOC)
- [ ] Test pass
- [ ] `git commit -m "feat(data): akshare quarterly financials sync with announce_date"`

### Task 3.5: akshare news ingestion

**Files:** `services/agent-py/app/data/akshare_news.py`, test

Function `sync_news(conn, watchlist_only=False)` — pulls per-ticker news via `ak.stock_news_em(symbol=code)` for last 30 days; if `watchlist_only`, restricts to symbols in current decisions or current holdings. Schema matches `news` table. Dedup by `news_id` (hash of `title + url + publish_ts`).

- [ ] Write test (mock akshare returning 5 fake news items)
- [ ] Implement
- [ ] Test pass
- [ ] `git commit -m "feat(data): akshare news sync (per-ticker + dedup)"`

### Task 3.6: akshare universe sync

**Files:** `services/agent-py/app/data/akshare_universe.py`, test

Function `sync_universe(conn)` — pulls full A-share list via `ak.stock_zh_a_spot_em()`, derives `(symbol, name, market, industry)`. Detects delistings by comparing previous `universe` rows to current snapshot — stocks in DB but not in snapshot get `delist_date = today`. New IPOs get added with `list_date = today` (best effort if akshare doesn't expose it).

- [ ] Write test
- [ ] Implement (~70 LOC)
- [ ] Test pass
- [ ] `git commit -m "feat(data): akshare universe sync with delist detection"`

### Task 3.7: Python data/reader.py

**Files:** `services/agent-py/app/data/reader.py`, test

Read interface used by all agents. Methods (each ~5-20 LOC):
- `get_universe(conn, date) -> list[Symbol]` — listed-by-date filter
- `get_quotes(conn, symbol, start, end) -> DataFrame`
- `get_financials_pit(conn, symbol, as_of_date) -> dict` — point-in-time: latest report with `announce_date <= as_of_date`
- `get_news(conn, symbol, since, until) -> list[NewsItem]`

Test: insert fixture rows, query each method, verify shapes + PIT correctness.

- [ ] Write tests (4 cases, one per method)
- [ ] Implement reader.py
- [ ] Test pass
- [ ] `git commit -m "feat(data): Python DuckDB reader with point-in-time financial queries"`

### Task 3.8: Go internal/data/ DuckDB reader

**Files:** `services/api-gateway-go/internal/data/reader.go`, `reader_test.go`

Mirrors Python reader but Go-side, used by `internal/backtest`:

```go
package data

import (
    "database/sql"
    _ "github.com/marcboeker/go-duckdb/v2"
    marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

type Reader struct{ db *sql.DB }

func Open(path string) (*Reader, error) {
    db, err := sql.Open("duckdb", path)
    if err != nil { return nil, err }
    return &Reader{db: db}, nil
}

func (r *Reader) GetQuotes(symbol, start, end string) ([]marketDTO.KLineData, error) {
    rows, err := r.db.Query(`SELECT date, open, high, low, close, volume
                              FROM daily_quotes
                              WHERE symbol = ? AND date BETWEEN ? AND ?
                              ORDER BY date`, symbol, start, end)
    if err != nil { return nil, err }
    defer rows.Close()
    var out []marketDTO.KLineData
    for rows.Next() {
        var k marketDTO.KLineData
        var d string
        if err := rows.Scan(&d, &k.Open, &k.High, &k.Low, &k.Close, &k.Volume); err != nil { return nil, err }
        // Convert d (YYYY-MM-DD) to unix ts...
        out = append(out, k)
    }
    return out, nil
}
```

Test uses `:memory:` DuckDB, inserts 5 rows, calls `GetQuotes`, asserts shape.

- [ ] Write test → fail
- [ ] Implement reader.go
- [ ] `CGO_ENABLED=1 go test ./internal/data/...` pass
- [ ] `git commit -m "feat(data): Go DuckDB reader for backtest engine"`

### Task 3.9: launchd plist for daily incremental

**Files:** `scripts/launchd/com.quantagent.datasync.plist`, `scripts/launchd/install.sh`

Plist runs `cmd/data-sync/main.py --mode incremental` Mon-Fri 18:00 local. `install.sh` copies to `~/Library/LaunchAgents/` and `launchctl load`s it.

- [ ] Create files; document install steps in `docs/data-sync-schedule.md`
- [ ] Manually verify: `launchctl list | grep quantagent` shows the agent after install
- [ ] `git commit -m "chore(data-sync): launchd plist for nightly incremental sync"`

---

## Stage 4: Schemas + LLM infrastructure (Week 3, 5 tasks)

### Task 4.1: schemas/reports.py

**Files:** `services/agent-py/app/schemas/__init__.py`, `services/agent-py/app/schemas/reports.py`, test

Copy schemas verbatim from spec §"AI Agent rebuild/Pydantic schemas":
- `FundamentalReport`, `TechnicalReport`, `NewsReport`, `MaterialEvent`, `IndustryReport`

Test: instantiate each with valid + invalid data; assert validation behavior:
```python
import pytest
from pydantic import ValidationError
from app.schemas.reports import FundamentalReport

def test_fundamental_score_in_range():
    r = FundamentalReport(score=75, key_metrics={"roe": 0.18}, concerns=[],
                          thesis="solid", confidence=80)
    assert r.score == 75

def test_fundamental_score_out_of_range():
    with pytest.raises(ValidationError):
        FundamentalReport(score=150, key_metrics={}, concerns=[],
                          thesis="x", confidence=50)
```

- [ ] Write tests for each schema (5-7 tests)
- [ ] Implement schemas
- [ ] Test pass
- [ ] `git commit -m "feat(schemas): per-stock analyst report schemas with Pydantic validation"`

### Task 4.2: schemas/decisions.py

**Files:** `services/agent-py/app/schemas/decisions.py`, test

Copy `DebateOutcome`, `RiskDecision`, `PMDecision` from spec.

- [ ] TDD: 4 tests (one per schema + one cross-validation: PMDecision with target_weight > 1 must fail)
- [ ] Implement
- [ ] `git commit -m "feat(schemas): debate, risk, PM decision schemas"`

### Task 4.3: schemas/memory.py

**Files:** `services/agent-py/app/schemas/memory.py`, test

`MemoryContext`, `PastCall` per spec.

- [ ] 2 tests
- [ ] Implement
- [ ] `git commit -m "feat(schemas): memory context for PM lookback"`

### Task 4.4: llm/client.py with model tiering

**Files:** `services/agent-py/app/llm/__init__.py`, `services/agent-py/app/llm/client.py`, test

```python
import os
from anthropic import Anthropic
from typing import Literal

Tier = Literal["haiku", "sonnet", "opus"]

MODEL_IDS: dict[Tier, str] = {
    "haiku": "claude-haiku-4-5-20251001",
    "sonnet": "claude-sonnet-4-6",
    "opus": "claude-opus-4-7",
}

# Per-agent default tier; overridable via env (e.g., AGENT_FUNDAMENTAL_TIER=sonnet)
AGENT_TIER_DEFAULTS: dict[str, Tier] = {
    "fundamental": "haiku",
    "technical": "haiku",
    "news": "haiku",
    "industry": "haiku",
    "bull": "sonnet",
    "bear": "sonnet",
    "risk": "sonnet",
    "pm": "opus",
}

def tier_for_agent(agent: str) -> Tier:
    env_key = f"AGENT_{agent.upper()}_TIER"
    return os.getenv(env_key, AGENT_TIER_DEFAULTS[agent])  # type: ignore

class LLMClient:
    def __init__(self, api_key: str | None = None):
        self.client = Anthropic(api_key=api_key or os.environ["ANTHROPIC_API_KEY"])

    def call(self, *, agent: str, system: str, user: str,
             max_tokens: int = 1024, temperature: float = 0.3) -> tuple[str, dict]:
        """Returns (text, usage_dict). usage_dict has input_tokens, output_tokens, cost_cny."""
        model = MODEL_IDS[tier_for_agent(agent)]
        resp = self.client.messages.create(
            model=model, max_tokens=max_tokens, temperature=temperature,
            system=system, messages=[{"role": "user", "content": user}],
        )
        text = resp.content[0].text
        usage = {
            "input_tokens": resp.usage.input_tokens,
            "output_tokens": resp.usage.output_tokens,
            "cost_cny": _cost_cny(model, resp.usage.input_tokens, resp.usage.output_tokens),
            "model": model,
        }
        return text, usage

# Cost table (CNY per 1M tokens, approximate as of model release)
_PRICING = {
    "claude-haiku-4-5-20251001": (3, 15),     # input, output
    "claude-sonnet-4-6":         (15, 75),
    "claude-opus-4-7":           (105, 525),
}

def _cost_cny(model: str, in_tok: int, out_tok: int) -> float:
    pi, po = _PRICING[model]
    # Convert USD → CNY at 7.2 (rough)
    return (in_tok * pi + out_tok * po) / 1_000_000 * 7.2
```

Test (mocking Anthropic):
```python
from unittest.mock import patch, MagicMock
from app.llm.client import LLMClient, tier_for_agent

def test_tier_for_agent_default():
    assert tier_for_agent("fundamental") == "haiku"
    assert tier_for_agent("pm") == "opus"

def test_tier_env_override(monkeypatch):
    monkeypatch.setenv("AGENT_FUNDAMENTAL_TIER", "sonnet")
    assert tier_for_agent("fundamental") == "sonnet"

def test_call_uses_tier_model():
    fake_resp = MagicMock()
    fake_resp.content = [MagicMock(text="ok")]
    fake_resp.usage = MagicMock(input_tokens=100, output_tokens=50)
    with patch("app.llm.client.Anthropic") as M:
        M.return_value.messages.create.return_value = fake_resp
        c = LLMClient(api_key="x")
        text, usage = c.call(agent="fundamental", system="s", user="u")
    assert text == "ok"
    assert usage["model"] == "claude-haiku-4-5-20251001"
    assert usage["cost_cny"] > 0
```

- [ ] TDD
- [ ] Add `anthropic` to deps; `uv sync`
- [ ] `git commit -m "feat(llm): tiered Anthropic client with per-agent model + cost tracking"`

### Task 4.5: llm/budget.py with monthly cap

**Files:** `services/agent-py/app/llm/budget.py`, test

DuckDB-backed cumulative cost tracker. Wraps `LLMClient.call` to record each call's cost; rejects new calls when current month's total exceeds `LLM_BUDGET_CNY` env (default ¥3000).

```python
import os
import duckdb
from datetime import date
from app.llm.client import LLMClient

class BudgetExceeded(Exception): pass

class BudgetedLLMClient:
    def __init__(self, inner: LLMClient, conn: duckdb.DuckDBPyConnection,
                 monthly_cap_cny: float = 3000.0):
        self.inner = inner
        self.conn = conn
        self.cap = monthly_cap_cny
        self._ensure_table()

    def _ensure_table(self):
        self.conn.execute("""
            CREATE TABLE IF NOT EXISTS llm_calls (
                ts TIMESTAMP, agent TEXT, model TEXT,
                input_tokens INTEGER, output_tokens INTEGER, cost_cny DOUBLE
            )""")

    def month_cost(self) -> float:
        first = date.today().replace(day=1).isoformat()
        return self.conn.execute(
            "SELECT COALESCE(SUM(cost_cny), 0) FROM llm_calls WHERE ts >= ?", [first]
        ).fetchone()[0]

    def call(self, *, agent: str, system: str, user: str, **kw):
        if self.month_cost() >= self.cap:
            raise BudgetExceeded(f"monthly cap {self.cap} CNY hit")
        text, usage = self.inner.call(agent=agent, system=system, user=user, **kw)
        self.conn.execute("INSERT INTO llm_calls VALUES (now(), ?, ?, ?, ?, ?)",
                          [agent, usage["model"], usage["input_tokens"],
                           usage["output_tokens"], usage["cost_cny"]])
        return text, usage
```

Tests: 3 cases — cost recorded, month_cost summation correct, BudgetExceeded raised when over cap.

- [ ] TDD
- [ ] `git commit -m "feat(llm): monthly budget enforcement with DuckDB call log"`

---

## Stage 5: AI Agents (Week 3-4, 9 tasks)

### Task 5.1: agents/universe.py — deterministic prefilter (no LLM)

**Files:** `services/agent-py/app/agents/__init__.py`, `services/agent-py/app/agents/universe.py`, test

Pure SQL-based filter. No LLM. Inputs: `(conn, as_of_date)`. Output: `list[str]` of ~50 candidate symbols.

```python
import duckdb
from datetime import date

def select_universe(conn: duckdb.DuckDBPyConnection, as_of: date,
                    target_size: int = 50) -> list[str]:
    """Return ~target_size candidate symbols for AI analysis on `as_of`.
    Filters: listed ≥ 1 year, not ST, avg 20d turnover ≥ 50M CNY,
             not currently suspended on `as_of`. Top by composite factor score."""
    sql = """
    WITH base AS (
      SELECT u.symbol
      FROM universe u
      WHERE u.delist_date IS NULL OR u.delist_date > ?
        AND u.list_date <= (? - INTERVAL '1 year')
        AND u.name NOT LIKE '%ST%' AND u.name NOT LIKE '%退%'
    ),
    liquidity AS (
      SELECT symbol, AVG(amount) AS avg_amount
      FROM daily_quotes
      WHERE date BETWEEN (? - INTERVAL '40 days') AND ?
      GROUP BY symbol
      HAVING AVG(amount) >= 50_000_000
    ),
    momentum AS (
      SELECT symbol,
             (LAST(close ORDER BY date) / FIRST(close ORDER BY date)) - 1 AS mom_60d
      FROM daily_quotes
      WHERE date BETWEEN (? - INTERVAL '90 days') AND ?
      GROUP BY symbol
    )
    SELECT b.symbol
    FROM base b
    JOIN liquidity l USING (symbol)
    JOIN momentum m USING (symbol)
    ORDER BY m.mom_60d DESC
    LIMIT ?
    """
    rows = conn.execute(sql, [as_of, as_of, as_of, as_of, as_of, as_of, target_size]).fetchall()
    return [r[0] for r in rows]
```

Test: insert 100 fake universe + quotes; call `select_universe(d, target_size=10)`; assert returns 10 symbols, all meeting filters.

- [ ] TDD
- [ ] `git commit -m "feat(agents): universe deterministic prefilter"`

### Task 5.2: agents/fundamental.py — TEMPLATE for all subsequent agents

**Files:** `services/agent-py/app/agents/fundamental.py`, test. **This task establishes the pattern; tasks 5.3-5.8 follow the same shape.**

```python
"""Fundamental Analyst — reads point-in-time financials, outputs structured score."""
import json
from typing import Any
from app.llm.budget import BudgetedLLMClient
from app.schemas.reports import FundamentalReport

PROMPT_VERSION = "fundamental-v1"

SYSTEM_PROMPT = """You are a senior equity analyst specialized in A-share fundamentals.
You will receive structured quarterly financials for ONE company. Your job:
1. Compute key ratios (ROE, net margin, revenue growth, debt/equity)
2. Identify concerns from the data ONLY (no speculation about future events)
3. Output a single JSON object matching the FundamentalReport schema:
{"score": 0-100, "key_metrics": {"roe": float, "net_margin": float, ...},
 "concerns": ["..."], "thesis": "2-3 sentences", "confidence": 0-100}

Rules:
- Output JSON only, no prose, no markdown fences
- "score" reflects fundamental health (100 = excellent), not buy/sell signal
- "concerns" must reference specific numbers from input (e.g., "ROE dropped from 18% to 9%")
- If a ratio cannot be computed (missing data), exclude it from key_metrics
"""

USER_TEMPLATE = """Symbol: {symbol}
As-of date: {as_of}

Quarterly financials (most recent first, point-in-time as known on {as_of}):
{financials_json}

Output the JSON now."""

class FundamentalAnalyst:
    def __init__(self, llm: BudgetedLLMClient):
        self.llm = llm

    def analyze(self, symbol: str, as_of: str, financials: list[dict]) -> FundamentalReport:
        user_msg = USER_TEMPLATE.format(
            symbol=symbol, as_of=as_of,
            financials_json=json.dumps(financials, default=str, ensure_ascii=False)
        )
        # Try once; retry once with feedback if schema fails
        for attempt in range(2):
            text, _usage = self.llm.call(agent="fundamental",
                                         system=SYSTEM_PROMPT, user=user_msg)
            try:
                return FundamentalReport.model_validate_json(text)
            except Exception as e:
                if attempt == 0:
                    user_msg += f"\n\nYour previous output failed schema validation: {e}\nReturn corrected JSON."
                else:
                    raise
```

Test:
```python
from unittest.mock import MagicMock
from app.agents.fundamental import FundamentalAnalyst
from app.schemas.reports import FundamentalReport

def test_fundamental_returns_valid_report():
    llm = MagicMock()
    llm.call.return_value = ('{"score": 75, "key_metrics": {"roe": 0.18},'
                             ' "concerns": ["毛利率两季度下滑"],'
                             ' "thesis": "稳健", "confidence": 80}', {})
    a = FundamentalAnalyst(llm)
    r = a.analyze("600519.SH", "2024-06-30", [{"period": "2024-03-31", "net_profit": 1.5e10}])
    assert isinstance(r, FundamentalReport)
    assert r.score == 75

def test_fundamental_retries_on_invalid_json():
    llm = MagicMock()
    llm.call.side_effect = [
        ('{"score": "high"}', {}),  # invalid: score must be int
        ('{"score": 75, "key_metrics": {}, "concerns": [], "thesis": "x", "confidence": 70}', {}),
    ]
    a = FundamentalAnalyst(llm)
    r = a.analyze("600519.SH", "2024-06-30", [])
    assert r.score == 75
    assert llm.call.call_count == 2
```

Steps:
- [ ] Write tests (2 cases above + 1 case for "two failures → raises")
- [ ] Run → fail
- [ ] Implement `fundamental.py` per above
- [ ] Test pass
- [ ] `git commit -m "feat(agents): fundamental analyst with schema retry"`

### Task 5.3-5.5: technical, news, industry analysts

Each follows Task 5.2's exact structure: `SYSTEM_PROMPT`, `USER_TEMPLATE`, `<Name>Analyst` class with `.analyze(...)` method that retries once on schema failure. Output schema differs:

| Agent | File | Schema | Input | Prompt focus |
|---|---|---|---|---|
| 5.3 Technical | `technical.py` | `TechnicalReport` | OHLCV last 60 days + computed indicators (RSI, MACD, MA20/50) | Identify regime (trending/ranging/breakout/breakdown), key support/resistance |
| 5.4 News | `news.py` | `NewsReport` | List of news items (title + abstract + ts) for last 30 days | Sentiment, material events with type, red flags (fraud allegations, mgmt issues) |
| 5.5 Industry | `industry.py` | `IndustryReport` | Sector + 5 peer comps' headline metrics + recent macro news | Tailwind/headwind, peer position |

For each: 2-3 tests (happy path, retry, edge case like empty news list). Implementation ~80-100 LOC each, mirroring 5.2.

Steps (per agent):
- [ ] Write tests
- [ ] Implement
- [ ] Test pass
- [ ] `git commit -m "feat(agents): <name> analyst"`

### Task 5.6: agents/debate.py — Bull/Bear sequential

**Files:** `services/agent-py/app/agents/debate.py`, test

Implements 3-round debate: Bull → Bear (with Bull's thesis as input) → Bull final (with Bear's rebuttal). Output: `DebateOutcome`.

```python
class Debate:
    def __init__(self, llm: BudgetedLLMClient):
        self.llm = llm

    def run(self, symbol: str, reports: dict[str, Any]) -> DebateOutcome:
        # Round 1: Bull initial thesis
        bull_initial, _ = self.llm.call(agent="bull", system=BULL_R1_SYS,
            user=BULL_R1_USER.format(symbol=symbol, reports=json.dumps(reports, default=str)))
        # Round 2: Bear rebuts
        bear_rebut, _ = self.llm.call(agent="bear", system=BEAR_R2_SYS,
            user=BEAR_R2_USER.format(symbol=symbol, reports=..., bull=bull_initial))
        # Round 3: Bull final defense
        bull_final, _ = self.llm.call(agent="bull", system=BULL_R3_SYS,
            user=BULL_R3_USER.format(symbol=symbol, bear=bear_rebut, bull_initial=bull_initial))
        # Synthesize into DebateOutcome (one more LLM call OR deterministic parse)
        ...
```

Tests: mock LLM to return fixed Bull/Bear texts, assert DebateOutcome fields populated correctly.

- [ ] TDD (3 tests)
- [ ] Implement
- [ ] `git commit -m "feat(agents): bull/bear sequential 3-round debate"`

### Task 5.7: agents/risk.py

**Files:** `services/agent-py/app/agents/risk.py`, test

Two-layer: (a) deterministic hard rules (max position, sector cap, ST flag, suspension) implemented in Python without LLM. (b) AI judgment layer for soft concerns. Output: `RiskDecision`.

Hard rules veto first; only if hard rules pass, AI is called for soft judgment.

- [ ] TDD: 4 tests (hard veto, soft veto, size_cap, pass)
- [ ] Implement
- [ ] `git commit -m "feat(agents): risk officer with hard rules + AI soft judgment"`

### Task 5.8: agents/pm.py — Portfolio Manager

**Files:** `services/agent-py/app/agents/pm.py`, test

Inputs: all per-symbol artifacts (analysts, debate, risk) + current portfolio + memory context. Output: list of `PMDecision` with target weights summing to ≤ 1.0. Single Opus call.

Critical detail: PM is invoked ONCE for the whole batch (~50 candidates), not per-symbol. Larger context, higher-tier model.

- [ ] TDD: 3 tests (allocates within budget, respects risk veto, references memory)
- [ ] Implement
- [ ] `git commit -m "feat(agents): portfolio manager with batch allocation"`

### Task 5.9: agents/memory.py — DB-read agent (no LLM)

**Files:** `services/agent-py/app/agents/memory.py`, test

Pure DuckDB lookup. Returns `MemoryContext` from `decisions` table:
- last 5 calls on this symbol
- pm_calibration: hit rate of past high-confidence picks

- [ ] TDD: 2 tests (with empty history, with populated history)
- [ ] Implement
- [ ] `git commit -m "feat(agents): memory agent (DB read, no LLM)"`

---

## Stage 6: Pipeline + Audit (Week 4, 4 tasks)

### Task 6.1: pipeline/state.py

**Files:** `services/agent-py/app/pipeline/state.py`, test

```python
from typing import TypedDict, Annotated
from datetime import date
from app.schemas.reports import FundamentalReport, TechnicalReport, NewsReport, IndustryReport
from app.schemas.decisions import DebateOutcome, RiskDecision, PMDecision

# LangGraph reducer for parallel writes
def _merge_dict(a: dict, b: dict) -> dict: return {**a, **b}

class PipelineState(TypedDict):
    cycle_id: str
    as_of: date
    candidates: list[str]                                          # from universe
    fundamental: Annotated[dict[str, FundamentalReport], _merge_dict]
    technical: Annotated[dict[str, TechnicalReport], _merge_dict]
    news: Annotated[dict[str, NewsReport], _merge_dict]
    industry: Annotated[dict[str, IndustryReport], _merge_dict]
    debate: Annotated[dict[str, DebateOutcome], _merge_dict]
    risk: Annotated[dict[str, RiskDecision], _merge_dict]
    decisions: list[PMDecision]                                    # final
```

- [ ] Single test: instantiate state, validate fields
- [ ] `git commit -m "feat(pipeline): typed state for LangGraph DAG"`

### Task 6.2: pipeline/orchestrator.py — LangGraph DAG

**Files:** `services/agent-py/app/pipeline/orchestrator.py`, test

Composes the 9 agents into a DAG: `universe → [fundamental, technical, news, industry parallel per-symbol] → debate per-symbol → risk per-symbol → memory → pm (single batch call) → audit_write`.

Implementation: ~150 LOC of `StateGraph` wiring. No agent logic in this file — only graph composition. Use `langgraph.types.Send` for parallel per-symbol fan-out.

Test: mock all agents; run orchestrator on 3 symbols; assert state ends with 3 decisions.

- [ ] TDD (1 integration test with mocks)
- [ ] Implement
- [ ] `git commit -m "feat(pipeline): LangGraph orchestrator wiring 9 agents"`

### Task 6.3: audit/writer.py

**Files:** `services/agent-py/app/audit/__init__.py`, `services/agent-py/app/audit/writer.py`, test

Writes one row per `PMDecision` to `decisions` table. Includes `cycle_id`, `agent_inputs JSON`, `agent_outputs JSON`, `prompt_version` (concatenation of each agent's PROMPT_VERSION), `llm_models JSON`.

- [ ] TDD
- [ ] Implement (~50 LOC)
- [ ] `git commit -m "feat(audit): decision writer with full provenance"`

### Task 6.4: outcome backfill job

**Files:** `services/agent-py/app/audit/backfill.py`, test

Daily job: for each decision with `realized_pnl_30d IS NULL` and `decision_ts ≤ today - 30d`, look up close at decision_date and decision_date+30d in daily_quotes; compute return. Same for 90d. Also compute benchmark return (沪深300 = 000300.SH or similar).

- [ ] TDD
- [ ] Implement
- [ ] Add launchd plist for daily 19:00 run
- [ ] `git commit -m "feat(audit): outcome backfill job for 30/90d realized P&L + benchmark"`

---

## Stage 7: AI Historical Backtest (Week 4-5, 3 tasks)

### Task 7.1: backtest/prompts.py — cutoff masking

**Files:** `services/agent-py/app/backtest/__init__.py`, `services/agent-py/app/backtest/prompts.py`, test

```python
def cutoff_prefix(decision_date: str) -> str:
    return f"""IMPORTANT: Today is {decision_date}. You have NO knowledge of any
event, market price, news headline, or company action that occurred AFTER this date.
If anything in the conversation references events after {decision_date}, treat them
as if they don't exist. Do not reference 2024 events when reasoning about 2022.
Do not anchor your analysis on outcomes you may know from training data.
"""
```

Test: assert prefix contains correct date, no future leakage strings.

- [ ] TDD
- [ ] Implement (small)
- [ ] `git commit -m "feat(backtest): LLM cutoff-masking system prompt prefix"`

### Task 7.2: backtest/runner.py — point-in-time replay

**Files:** `services/agent-py/app/backtest/runner.py`, test

Replays the orchestrator on historical dates with point-in-time data. Key: when constructing each agent's input, filter financial reports by `announce_date ≤ decision_date` and news by `publish_ts ≤ decision_date`. Inject `cutoff_prefix` into each LLM call's system prompt.

```python
class BacktestRun:
    def __init__(self, conn, llm, llm_cutoff_date):
        self.conn = conn
        self.llm = llm
        self.cutoff = llm_cutoff_date  # don't backtest past this minus 60d buffer

    def run_at(self, decision_date: date) -> list[PMDecision]:
        if decision_date > self.cutoff - timedelta(days=60):
            raise ValueError("decision_date too recent vs LLM cutoff")
        # 1. universe at decision_date (no future delistings)
        # 2. PIT financials, PIT news
        # 3. Inject cutoff prefix into all system prompts via wrapped LLM client
        # 4. Run orchestrator with cycle_id='backtest_<decision_date>'
        # 5. Return decisions

    def run_window(self, start: date, end: date, freq: str = "monthly"):
        dates = _generate_dates(start, end, freq)
        for d in dates:
            self.run_at(d)
        # Compute equity curve from decisions table
```

- [ ] TDD: 1 test with mocked LLM, 1 test verifying PIT filter
- [ ] Implement
- [ ] `git commit -m "feat(backtest): point-in-time replay with cutoff masking"`

### Task 7.3: small backtest validation

- [ ] Run: `cd services/agent-py && uv run python -m app.backtest.runner --start 2022-01-01 --end 2022-03-31 --freq monthly --sector 食品饮料`
- [ ] 3 monthly cycles × ~20 candidates × ~9 LLM calls = ~540 calls. Cost ~¥3-4.
- [ ] Verify decisions table has 3 cycle_ids, equity curve computable
- [ ] Compare to buy-and-hold benchmark on the same sector
- [ ] Document findings in `docs/superpowers/backtest-pilot.md`
- [ ] `git commit -m "test(backtest): pilot run 2022 Q1 on 食品饮料 sector"`

---

## Stage 8: Frontend slim + Acceptance (Week 5, 3 tasks)

### Task 8.1: slim frontend + minimal dashboard

**Files:** Modify `apps/web/src/app/page.tsx`, create `apps/web/src/app/decisions/page.tsx` (decision log), `apps/web/src/app/portfolio/page.tsx` (placeholder for current holdings)

The dashboard:
- Home: data status (last sync ts, row counts) + latest cycle's decisions
- /decisions: paginated table from `/api/v1/decisions`
- /portfolio: current target weights (placeholder until Phase 3 broker integration)

Single-user — no auth UI; user manually sets `Authorization` header in localStorage.

- [ ] Implement 3 pages (~150 LOC total)
- [ ] `npm run build` clean
- [ ] `git commit -m "feat(web): slim single-user dashboard — data status, decisions, portfolio"`

### Task 8.2: end-to-end integration

- [ ] Boot gateway with `QUANT_TOKEN=test`
- [ ] Boot Python FastAPI: `cd services/agent-py && uv run uvicorn app.main:app --port 8001`
- [ ] Boot frontend: `cd apps/web && npm run dev`
- [ ] Trigger pipeline run via API: `curl -X POST localhost:8080/api/v1/pipeline/run -H "Authorization: Bearer test"`
- [ ] Verify decisions appear in /decisions page
- [ ] `git commit -m "test(integration): full pipeline run end-to-end"`

### Task 8.3: Phase 1 acceptance sweep

Walk through spec §"Phase 1 Acceptance Criteria" item by item:

| # | Criterion | Verify |
|---|---|---|
| 1 | tag v1-saas-demo created | `git tag -l v1-saas-demo` |
| 2 | LOC reduced 12k→6k | `cloc services/ apps/ cmd/` |
| 3 | data-sync full bootstrap works | Run `--mode full --since 2019-01-01`, count rows |
| 4 | incremental < 10 min | Time `--mode incremental` |
| 5 | launchd configured | `launchctl list | grep quantagent` |
| 6 | pipeline single-symbol run | `python -m app.pipeline.orchestrator run --symbol 600519.SH --date today` |
| 7 | pipeline universe-wide run < 10 min | timed |
| 8 | decision written to DB | `duckdb data/quant.duckdb -c "SELECT COUNT(*) FROM decisions"` |
| 9 | backtest run completes | Task 7.3 already done |
| 10 | backtest joinable to quotes | SQL JOIN test |
| 11 | single-user auth works | curl with/without token |
| 12 | Go tests green | `go test ./...` |
| 13 | corrupt-output schema test | Forced bad LLM response → schema rejects |

- [ ] Run each, record pass/fail in `docs/superpowers/phase1-acceptance.md`
- [ ] All 13 must pass to declare Phase 1 done
- [ ] `git commit -m "test: Phase 1 acceptance sweep — all 13 criteria pass"`

---

## Final Self-Review

Before claiming Phase 1 done:

1. **No dead imports**: `goimports -l services/api-gateway-go/...` empty; `ruff check services/agent-py/` clean
2. **No leftover SaaS references**: `grep -rn "auth\|jwt\|kafka\|websocket" services/api-gateway-go/internal/ apps/web/src/` returns only intentional matches
3. **All schemas validated**: every agent's output goes through Pydantic before the next agent reads it (audit any `dict[str, Any]` usage)
4. **No real LLM in tests**: `grep -rn "anthropic.Anthropic()" services/agent-py/tests/` empty
5. **Budget guard active**: `BudgetedLLMClient` is the only LLM client wired to agents (not bare `LLMClient`)
6. **Branch hygiene**: `git log main..pivot/phase1 --oneline | wc -l` between 40-60 commits

---

## Execution handoff

**Plan complete and saved.** This plan is large (5 weeks of work, 47 tasks across spike + 8 stages). Recommended execution:

1. **In a NEW Claude Code session** (this conversation has accumulated significant context), open the repo and invoke:
   ```
   /superpowers:subagent-driven-development
   ```
   passing this plan path as input.

2. **Execute Pre-Phase Spike (S1-S5) FIRST as one tight loop**. If any spike task fails, **stop**, write the memo, and revise the spec before touching main work.

3. **For Stage 1 (deletions)**: do all 5 tasks in one sitting — they're mechanical and low-risk together. Run full `go test ./...` between tasks.

4. **For Stages 2-7**: one stage per session. Each subagent gets the stage's tasks; review between stages, not between tasks.

5. **For Stage 8 acceptance**: one sitting; if any criterion fails, fix immediately or escalate.

6. **Common pitfalls to watch**:
   - DuckDB CGO build: `CGO_ENABLED=1` required; if cross-compiling, add to env
   - akshare rate limits: incremental sync is sensitive; the launchd schedule should not collide with manual runs
   - LLM cost runaway: confirm `BudgetedLLMClient` wraps every agent BEFORE running backtest at 7.3
   - Cutoff masking: easily forgotten on retries — verify the prefix is in EVERY system prompt during backtest
