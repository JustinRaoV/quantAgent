# Phase 1 Close-Out Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close the three blockers preventing a real Phase 1 cycle from running: fix the `ak.stock_financial_em` AttributeError, expose `/api/v1/pipeline/run`, retire the legacy SaaS-era agent endpoints.

**Architecture:** Three sub-features land sequentially. A1 swaps one akshare function and updates a single test file. A2 wires a fire-and-forget HTTP trigger (Python FastAPI background task → Go reverse proxy → dashboard button) and adds a `cycle_id` filter to `/api/v1/decisions`. A3 deletes the unreferenced 7-role free-text agent and its three orphaned endpoints.

**Tech Stack:** akshare 1.18.60, DuckDB, FastAPI + asyncio, Go 1.24 + Gin, Next.js 15.

**Author identity:** every commit in this plan MUST be authored as
`JustinMCA <clearwe@gmail.com>`. Use this incantation:

```bash
GIT_COMMITTER_NAME='JustinMCA' GIT_COMMITTER_EMAIL='clearwe@gmail.com' \
  git commit --author='JustinMCA <clearwe@gmail.com>' -m "..."
```

Why: the surrounding repo memory rule says non-work commits in this repo must
be under JustinMCA, never the default 顺亦 work identity, and never via
`git config` global. The final history-rewrite pass at the very end of the
Phase 1 close-out work will sweep up pre-existing 顺亦 commits; making *new*
commits under the right identity from the start keeps that rewrite small.

---

## File map

**Modify**
- `services/agent-py/app/data/akshare_financials.py` — swap call site to `stock_financial_abstract`, add derivation
- `services/agent-py/tests/data/test_akshare_financials.py` — rewrite fixture to abstract's shape
- `services/agent-py/app/main.py` — drop legacy endpoints; add `/pipeline/run`
- `services/api-gateway-go/internal/data/reader.go` — extend `ListDecisions` with `cycleID` filter
- `services/api-gateway-go/internal/module/decisions/controller.go` — pass `?cycle_id=` through
- `services/api-gateway-go/internal/module/decisions/controller_test.go` — add filter test
- `services/api-gateway-go/internal/bootstrap/config.go` — add `AgentServiceURL` field
- `services/api-gateway-go/internal/router/router.go` — register `pipeline_run` module
- `apps/web/src/app/page.tsx` — add "运行一次" button + poll loop

**Create**
- `services/agent-py/tests/api/test_pipeline_run.py` — Python endpoint test
- `services/api-gateway-go/internal/module/pipeline_run/controller.go`
- `services/api-gateway-go/internal/module/pipeline_run/controller_test.go`

**Delete**
- `services/agent-py/app/agents/stock_analysis_agent.py`
- `services/agent-py/app/agents/strategy_agent.py`
- `services/agent-py/tests/agents/test_stock_analysis_agent.py` (if it exists)
- `services/agent-py/tests/agents/test_strategy_agent.py` (if it exists)
- Any `apps/web/src/app/(agent)/` route + `apps/web/src/modules/agent/` files that reference `/strategy` `/analyze` `/chat`

---

## Task 1: A1 — Fix akshare financials AttributeError

**Files:**
- Modify: `services/agent-py/app/data/akshare_financials.py`
- Modify: `services/agent-py/tests/data/test_akshare_financials.py`

The current call site is `ak.stock_financial_em(stock=code)` (does not exist on akshare 1.18.60). Replacement is `ak.stock_financial_abstract(symbol=code)`, which returns a wide table grouped by `选项`. We use only `选项 == '常用指标'`.

The output's date columns are bare `YYYYMMDD` strings. The indicator rows we keep:

| Indicator row name | Schema column |
|---|---|
| `净利润` | `net_profit` |
| `营业总收入` | `total_revenue` |
| `经营现金流量净额` | `operating_cf` |
| `股东权益合计(净资产)` | `total_equity` |
| `资产负债率` | (intermediate; not stored) |

`total_assets` and `total_liab` are not in the abstract output; derive from the two we have:
- `total_assets = total_equity / (1 - 资产负债率)`
- `total_liab   = total_assets * 资产负债率`

`announce_date` is not in this source. Use `report_period + 45 days` (A-share quarterly disclosure window is ~30–45 days; using +45 means we are conservative — we treat reports as visible *later* than reality, never earlier, so PIT correctness in backtest cannot leak).

- [ ] **Step 1.1: Rewrite the test fixture**

Replace `_fake_akshare_df()` in `services/agent-py/tests/data/test_akshare_financials.py` to mimic the wide abstract format. The two existing tests (`test_sync_financials_inserts_rows`, `test_sync_financials_filters_by_since`) must pass against the new fixture with the new implementation — adjust their expected values to match the derived `total_assets` / `total_liab` and the +45d announce date.

Add two NEW tests:
1. `test_sync_financials_derives_total_assets_and_liab` — asserts the algebra is right with concrete numbers.
2. `test_sync_financials_skips_when_resangfu_is_one` — feeds in `资产负债率 == 1.0` and asserts the row is dropped (avoid `ZeroDivisionError` / `inf`).

```python
"""Tests for akshare quarterly financials ingestion.

Per stage-3 idiom: NEVER call live akshare. Patch ``akshare.stock_financial_abstract``
with fixture DataFrames mimicking the wide abstract format (one row per
indicator, one column per quarter as ``YYYYMMDD`` strings).
"""
import datetime as _dt
from unittest.mock import patch

import duckdb
import pandas as pd

from app.data.akshare_financials import sync_financials
from app.data.sync import migrate


def _fake_akshare_df() -> pd.DataFrame:
    """Mimic ``ak.stock_financial_abstract`` (wide: indicator × quarter).

    Two quarters of data for the [常用指标] group only — the implementation
    filters on 选项 so we don't bother synthesizing the other groups.

    Derivation math (asserted in dedicated test below):
      total_equity = 2.0e11, 资产负债率 = 0.2
        → total_assets = 2.0e11 / 0.8 = 2.5e11
        → total_liab   = 2.5e11 * 0.2 = 5.0e10
      total_equity = 1.9e11, 资产负债率 = 0.208333..
        → total_assets = 2.4e11, total_liab = 5.0e10
    """
    return pd.DataFrame(
        {
            "选项":  ["常用指标"] * 5,
            "指标":  ["净利润", "营业总收入", "经营现金流量净额",
                     "股东权益合计(净资产)", "资产负债率"],
            "20240331": [2.4e10, 4.6e10, 3.0e10, 2.0e11, 0.2],
            "20231231": [7.5e10, 1.5e11, 9.0e10, 1.9e11, 0.20833333],
        }
    )


def test_sync_financials_inserts_rows():
    """sync_financials pulls each active universe symbol's reports and inserts."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df()

    # `create=True` because akshare attribute names drift between releases.
    with patch("akshare.stock_financial_abstract", return_value=fake, create=True) as m:
        sync_financials(conn, "2024-01-01")

    assert m.call_count == 1
    # Both quarters have announce_date = report_period + 45 days, both ≥ 2024-01-01.
    rows = conn.execute(
        "SELECT symbol, report_period, announce_date, net_profit "
        "FROM financials ORDER BY report_period"
    ).fetchall()
    assert len(rows) == 2
    assert rows[0][0] == "600519.SH"
    # report_period stored as DATE
    assert isinstance(rows[0][2], (_dt.date, _dt.datetime))
    assert rows[1][1].isoformat().startswith("2024-03-31")
    assert rows[1][3] == 2.4e10


def test_sync_financials_filters_by_since():
    """Reports with derived announce_date earlier than `since` are dropped."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df()

    # announce dates: 2024-05-15 (Q1 24) and 2024-02-14 (Q4 23) at +45d.
    # since=2024-03-01 keeps only Q1 24.
    with patch("akshare.stock_financial_abstract", return_value=fake, create=True):
        sync_financials(conn, "2024-03-01")

    rows = conn.execute("SELECT report_period FROM financials").fetchall()
    assert len(rows) == 1
    assert rows[0][0].isoformat().startswith("2024-03-31")


def test_sync_financials_derives_total_assets_and_liab():
    """total_assets = 股东权益 / (1 - 资产负债率); total_liab = total_assets * 资产负债率."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    fake = _fake_akshare_df()

    with patch("akshare.stock_financial_abstract", return_value=fake, create=True):
        sync_financials(conn, "2023-01-01")

    rows = conn.execute(
        "SELECT report_period, total_equity, total_assets, total_liab "
        "FROM financials ORDER BY report_period"
    ).fetchall()
    # Q4 23: equity=1.9e11, ratio=0.20833333 → assets≈2.4e11, liab≈5.0e10
    assert rows[0][1] == 1.9e11
    assert abs(rows[0][2] - 2.4e11) < 1e7
    assert abs(rows[0][3] - 5.0e10) < 1e7
    # Q1 24: equity=2.0e11, ratio=0.2 → assets=2.5e11, liab=5.0e10
    assert rows[1][1] == 2.0e11
    assert abs(rows[1][2] - 2.5e11) < 1e6
    assert abs(rows[1][3] - 5.0e10) < 1e6


def test_sync_financials_drops_degenerate_ratio():
    """资产负债率 == 1.0 is degenerate (division by zero); row must be dropped."""
    conn = duckdb.connect(":memory:")
    migrate(conn)
    conn.execute(
        "INSERT INTO universe VALUES "
        "('600519.SH', '贵州茅台', 'SH', '白酒', '2001-08-27', NULL)"
    )
    bad = pd.DataFrame(
        {
            "选项":  ["常用指标"] * 5,
            "指标":  ["净利润", "营业总收入", "经营现金流量净额",
                     "股东权益合计(净资产)", "资产负债率"],
            "20240331": [2.4e10, 4.6e10, 3.0e10, 2.0e11, 1.0],
        }
    )
    with patch("akshare.stock_financial_abstract", return_value=bad, create=True):
        sync_financials(conn, "2023-01-01")

    rows = conn.execute("SELECT COUNT(*) FROM financials").fetchone()
    assert rows[0] == 0
```

- [ ] **Step 1.2: Run tests to verify they fail**

```bash
cd services/agent-py && uv run pytest tests/data/test_akshare_financials.py -v
```

Expected: all four tests FAIL because the implementation still calls `stock_financial_em` and uses the old schema.

- [ ] **Step 1.3: Rewrite `akshare_financials.py`**

Replace the entire file contents:

```python
"""akshare ingestion for ``financials``.

Source: ``ak.stock_financial_abstract`` (Sina 关键指标). Pulls one wide
DataFrame per symbol (indicator rows × quarter columns), keeps the
[常用指标] group, unpivots to long format, derives ``total_assets`` and
``total_liab`` from ``股东权益合计`` and ``资产负债率`` (the abstract source
doesn't expose them as raw line items), and ``INSERT OR REPLACE``s into
the ``financials`` table keyed on ``(symbol, report_period)``.

Why not ``stock_financial_em``: that attribute was removed in akshare
1.18.x; calling it raises AttributeError at runtime even though our tests
masked the failure via ``patch(..., create=True)``.

PIT caveat: the abstract source does not carry an announce date. We
approximate ``announce_date = report_period + 45 days`` — A-share
quarterly reports must be filed within ~30–45 days of period end
(annuals within 4 months). The +45d bias is conservative (treats
reports as visible *later* than reality), which keeps backtest PIT
correctness one-sided: we may underuse data, never leak future data.
"""
from __future__ import annotations

import akshare as ak
import duckdb
import numpy as np
import pandas as pd

# Final column order — matches schema.sql financials definition.
_COLUMNS = [
    "symbol",
    "report_period",
    "announce_date",
    "total_revenue",
    "net_profit",
    "operating_cf",
    "total_assets",
    "total_equity",
    "total_liab",
]

# Map abstract's [常用指标] row labels → schema columns we keep verbatim.
# `资产负债率` is consumed by the derivation below, not stored.
_INDICATOR_MAP = {
    "净利润":                       "net_profit",
    "营业总收入":                   "total_revenue",
    "经营现金流量净额":             "operating_cf",
    "股东权益合计(净资产)":         "total_equity",
}
_RATIO_LABEL = "资产负债率"

ANNOUNCE_DAYS_OFFSET = 45


def fetch_one_symbol(code: str, market_suffix: str, since: str) -> pd.DataFrame:
    """Fetch one symbol's quarterly financial reports from Sina abstract.

    Returns a long-format DataFrame with the canonical column order. Rows
    where `资产负债率 == 1.0` (degenerate; division by zero in the
    derivation) are silently dropped — same fail-soft posture as the
    `raw is None or raw.empty` guard.
    """
    raw = ak.stock_financial_abstract(symbol=code)
    if raw is None or raw.empty:
        return pd.DataFrame(columns=_COLUMNS)

    common = raw[raw["选项"] == "常用指标"]
    if common.empty:
        return pd.DataFrame(columns=_COLUMNS)

    # Date columns are bare YYYYMMDD strings; melt → (指标, report_period, value).
    date_cols = [c for c in common.columns if c not in ("选项", "指标")]
    long = common.melt(
        id_vars=["指标"], value_vars=date_cols,
        var_name="report_period", value_name="value",
    )
    long = long.dropna(subset=["value"])
    # Pivot indicators into columns.
    wide = long.pivot(index="report_period", columns="指标", values="value").reset_index()
    wide["report_period"] = pd.to_datetime(wide["report_period"], format="%Y%m%d")

    # Carry the four kept indicators across (NaN if missing).
    for label, col in _INDICATOR_MAP.items():
        wide[col] = wide[label] if label in wide.columns else np.nan

    # Derive total_assets / total_liab from equity + leverage ratio.
    ratio = wide[_RATIO_LABEL] if _RATIO_LABEL in wide.columns else pd.Series([np.nan] * len(wide))
    wide = wide.assign(_ratio=ratio)
    # Drop rows where ratio is exactly 1.0 (degenerate) or missing/non-finite.
    valid = wide["_ratio"].notna() & (wide["_ratio"] != 1.0)
    wide = wide[valid].copy()
    wide["total_assets"] = wide["total_equity"] / (1.0 - wide["_ratio"])
    wide["total_liab"]   = wide["total_assets"] * wide["_ratio"]

    wide["announce_date"] = wide["report_period"] + pd.Timedelta(days=ANNOUNCE_DAYS_OFFSET)
    cutoff = pd.to_datetime(since)
    wide = wide[wide["announce_date"] >= cutoff]
    wide["symbol"] = f"{code}.{market_suffix}"

    return wide.reindex(columns=_COLUMNS)


def sync_financials(conn: duckdb.DuckDBPyConnection, since: str) -> None:
    """Pull financial reports for every active universe symbol.

    ``INSERT OR REPLACE`` so reruns overwrite stale rows for the same
    ``(symbol, report_period)`` PK rather than crashing.
    """
    universe = conn.execute(
        "SELECT symbol FROM universe WHERE delist_date IS NULL"
    ).fetchall()
    for (sym,) in universe:
        code, mkt = sym.split(".")
        df = fetch_one_symbol(code, mkt, since)  # noqa: F841 — used by DuckDB scanner
        if df.empty:
            continue
        conn.execute("INSERT OR REPLACE INTO financials SELECT * FROM df")
```

- [ ] **Step 1.4: Run tests to verify they pass**

```bash
cd services/agent-py && uv run pytest tests/data/test_akshare_financials.py -v
```

Expected: 4 passed.

- [ ] **Step 1.5: Full Python test sweep (no regressions)**

```bash
cd services/agent-py && uv run pytest -q
```

Expected: same count as before plus the 2 new tests = 166 passed (was 164).

- [ ] **Step 1.6: Commit**

```bash
cd /Users/justin/project/school/quantAgent && \
git add services/agent-py/app/data/akshare_financials.py \
        services/agent-py/tests/data/test_akshare_financials.py && \
GIT_COMMITTER_NAME='JustinMCA' GIT_COMMITTER_EMAIL='clearwe@gmail.com' \
  git commit --author='JustinMCA <clearwe@gmail.com>' \
  -m "fix(data): swap to stock_financial_abstract; derive total_assets/liab"
```

---

## Task 2: A2.1 — `cycle_id` filter on `/api/v1/decisions`

**Files:**
- Modify: `services/api-gateway-go/internal/data/reader.go`
- Modify: `services/api-gateway-go/internal/module/decisions/controller.go`
- Modify: `services/api-gateway-go/internal/module/decisions/controller_test.go`

- [ ] **Step 2.1: Add failing test for `cycle_id` filter**

Append to `services/api-gateway-go/internal/module/decisions/controller_test.go`:

```go
func TestController_GET_Decisions_CycleIDFilter(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "cycfilter.duckdb")
	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if _, err := db.Exec(decisionsDDL); err != nil {
		t.Fatalf("ddl: %v", err)
	}
	// 3 rows on cycle c-A, 5 rows on cycle c-B.
	for i := 0; i < 3; i++ {
		if _, err := db.Exec(
			`INSERT INTO decisions (decision_id, decision_ts, cycle_id, symbol, action, target_weight, confidence, rationale, prompt_version)
			 VALUES (?, ?, 'c-A', 's-A', 'buy', 0.05, 60, 'r', 'v1')`,
			"a-"+itoa(i), "2026-05-01 09:"+twoDigit(i)+":00",
		); err != nil {
			t.Fatalf("seed A: %v", err)
		}
	}
	for i := 0; i < 5; i++ {
		if _, err := db.Exec(
			`INSERT INTO decisions (decision_id, decision_ts, cycle_id, symbol, action, target_weight, confidence, rationale, prompt_version)
			 VALUES (?, ?, 'c-B', 's-B', 'sell', 0.0, 70, 'r', 'v1')`,
			"b-"+itoa(i), "2026-05-02 09:"+twoDigit(i)+":00",
		); err != nil {
			t.Fatalf("seed B: %v", err)
		}
	}
	db.Close()

	r, err := data.Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = r.Close() })

	gin.SetMode(gin.TestMode)
	engine := gin.New()
	decisions.Register(engine.Group("/api/v1"), r)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/decisions?cycle_id=c-A", nil)
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	var resp struct {
		Items []data.Decision `json:"items"`
		Total int             `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Total != 3 {
		t.Errorf("filtered total = %d, want 3", resp.Total)
	}
	for _, it := range resp.Items {
		if it.CycleID != "c-A" {
			t.Errorf("got row with cycle_id %q, want c-A", it.CycleID)
		}
	}
}
```

- [ ] **Step 2.2: Run test to verify it fails**

```bash
cd services/api-gateway-go && CGO_ENABLED=1 go test ./internal/module/decisions/... -run TestController_GET_Decisions_CycleIDFilter -v
```

Expected: FAIL — `?cycle_id=c-A` returns all 8 rows because the filter is not implemented.

- [ ] **Step 2.3: Extend `ListDecisions` with `cycleID` filter**

In `services/api-gateway-go/internal/data/reader.go`, replace the existing `ListDecisions` method:

```go
// ListDecisions returns one page of decisions ordered by decision_ts DESC,
// plus the unfiltered total row count for pagination UI. offset/limit are in
// rows; out-of-range offset returns an empty page but the same total.
//
// When cycleID is non-empty, both the count and the page restrict to rows
// belonging to that cycle. This is how the dashboard's "运行一次" button
// detects new decisions: it polls with the cycle_id it just kicked off.
func (r *Reader) ListDecisions(offset, limit int, cycleID string) ([]Decision, int, error) {
	var (
		total       int
		countQuery  = `SELECT COUNT(*) FROM decisions`
		listQuery   = `SELECT decision_id, decision_ts, cycle_id, symbol,
		                      action, target_weight, confidence, COALESCE(rationale, '')
		                 FROM decisions
		                ORDER BY decision_ts DESC
		                LIMIT ? OFFSET ?`
		countArgs []interface{}
		listArgs  = []interface{}{limit, offset}
	)
	if cycleID != "" {
		countQuery = `SELECT COUNT(*) FROM decisions WHERE cycle_id = ?`
		countArgs = []interface{}{cycleID}
		listQuery = `SELECT decision_id, decision_ts, cycle_id, symbol,
		                    action, target_weight, confidence, COALESCE(rationale, '')
		               FROM decisions
		              WHERE cycle_id = ?
		              ORDER BY decision_ts DESC
		              LIMIT ? OFFSET ?`
		listArgs = []interface{}{cycleID, limit, offset}
	}

	if err := r.db.QueryRow(countQuery, countArgs...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("data: count decisions: %w", err)
	}

	rows, err := r.db.Query(listQuery, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("data: query decisions: %w", err)
	}
	defer rows.Close()

	var out []Decision
	for rows.Next() {
		var (
			d    Decision
			ts   time.Time
			tw   sql.NullFloat64
			conf sql.NullInt64
		)
		if err := rows.Scan(&d.DecisionID, &ts, &d.CycleID, &d.Symbol,
			&d.Action, &tw, &conf, &d.Rationale); err != nil {
			return nil, 0, fmt.Errorf("data: scan decision row: %w", err)
		}
		d.DecisionTS = ts.UTC().Format(time.RFC3339)
		if tw.Valid {
			d.TargetWeight = tw.Float64
		}
		if conf.Valid {
			d.Confidence = int(conf.Int64)
		}
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("data: iterate decision rows: %w", err)
	}
	return out, total, nil
}
```

- [ ] **Step 2.4: Update controller to pass `cycle_id` through**

In `services/api-gateway-go/internal/module/decisions/controller.go`, edit the handler body:

```go
		page := parsePositiveInt(c.Query("page"), 1)
		size := parsePositiveInt(c.Query("size"), defaultPageSize)
		if size > maxPageSize {
			size = maxPageSize
		}
		offset := (page - 1) * size
		cycleID := c.Query("cycle_id")

		items, total, err := r.ListDecisions(offset, size, cycleID)
```

- [ ] **Step 2.5: Run all decisions tests**

```bash
cd services/api-gateway-go && CGO_ENABLED=1 go test ./internal/module/decisions/... -v
```

Expected: all tests pass, including the new `TestController_GET_Decisions_CycleIDFilter`.

- [ ] **Step 2.6: Full Go test sweep (no regressions)**

```bash
cd services/api-gateway-go && CGO_ENABLED=1 go test ./...
```

Expected: 56 PASS (was 55, +1 from cycle_id filter test).

- [ ] **Step 2.7: Commit**

```bash
cd /Users/justin/project/school/quantAgent && \
git add services/api-gateway-go/internal/data/reader.go \
        services/api-gateway-go/internal/module/decisions/controller.go \
        services/api-gateway-go/internal/module/decisions/controller_test.go && \
GIT_COMMITTER_NAME='JustinMCA' GIT_COMMITTER_EMAIL='clearwe@gmail.com' \
  git commit --author='JustinMCA <clearwe@gmail.com>' \
  -m "feat(decisions): add ?cycle_id= filter so pipeline-run can poll its own cycle"
```

---

## Task 3: A2.2 — Python `POST /pipeline/run`

**Files:**
- Modify: `services/agent-py/app/main.py`
- Create: `services/agent-py/tests/api/__init__.py` (empty)
- Create: `services/agent-py/tests/api/test_pipeline_run.py`

- [ ] **Step 3.1: Create the test directory marker**

```bash
mkdir -p /Users/justin/project/school/quantAgent/services/agent-py/tests/api
touch /Users/justin/project/school/quantAgent/services/agent-py/tests/api/__init__.py
```

- [ ] **Step 3.2: Write the failing endpoint test**

Create `services/agent-py/tests/api/test_pipeline_run.py`:

```python
"""Tests for POST /pipeline/run — fire-and-forget cycle trigger.

The endpoint must:
  - return immediately with a freshly minted cycle_id and status="started"
  - schedule the orchestrator on the asyncio loop (NOT block the request)
  - tolerate missing/empty body (default as_of = today)
"""
import re
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from app.main import app


@pytest.fixture
def client():
    return TestClient(app)


def test_pipeline_run_returns_cycle_id_and_started_status(client):
    # We don't want the real orchestrator to fire (no DuckDB, no LLM key).
    with patch("app.main._run_pipeline_background", return_value=None) as m:
        resp = client.post("/pipeline/run", json={})
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "started"
    # cycle id format: cycle-YYYYMMDDhhmmss (UTC seconds resolution).
    assert re.fullmatch(r"cycle-\d{14}", body["cycle_id"]), body["cycle_id"]
    # The background coroutine was scheduled exactly once.
    assert m.call_count == 1
    cycle_arg = m.call_args.args[0]
    assert cycle_arg == body["cycle_id"]


def test_pipeline_run_accepts_as_of(client):
    with patch("app.main._run_pipeline_background", return_value=None) as m:
        resp = client.post("/pipeline/run", json={"as_of": "2024-06-15"})
    assert resp.status_code == 200
    # The as_of we passed flows through to the background task.
    assert m.call_args.args[1].isoformat() == "2024-06-15"


def test_pipeline_run_rejects_bad_as_of(client):
    resp = client.post("/pipeline/run", json={"as_of": "not-a-date"})
    assert resp.status_code == 422  # FastAPI validation error
```

- [ ] **Step 3.3: Run the test to verify it fails**

```bash
cd services/agent-py && uv run pytest tests/api/test_pipeline_run.py -v
```

Expected: FAIL — `app.main` has no `_run_pipeline_background`, no `/pipeline/run` route.

- [ ] **Step 3.4: Rewrite `services/agent-py/app/main.py`**

Replace the file contents:

```python
"""QuantAgent AI Agent Service — FastAPI shell.

Phase 1 self-trading workbench: this service owns the multi-agent pipeline.
The HTTP surface is intentionally small — `/healthz` for probes and
`/pipeline/run` to kick off a cycle.

The legacy SaaS-era endpoints (`/strategy`, `/analyze`, `/chat`) and their
7-role parallel graph (`stock_analysis_agent`) are retired in this commit;
see docs/superpowers/specs/2026-05-20-phase1-closeout-design.md §A3.
"""
from __future__ import annotations

import asyncio
import logging
import os
from datetime import date, datetime
from typing import Any

from dotenv import load_dotenv

load_dotenv(os.path.join(os.path.dirname(__file__), "..", "..", "..", ".env"))

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

log = logging.getLogger("quantagent.pipeline_run")

app = FastAPI(title="QuantAgent Agent Service")
app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])


@app.get("/healthz")
async def healthz() -> dict[str, Any]:
    return {"status": "ok", "llm": bool(os.getenv("ANTHROPIC_API_KEY"))}


class PipelineRunReq(BaseModel):
    as_of: date | None = None


class PipelineRunResp(BaseModel):
    cycle_id: str
    status: str


@app.post("/pipeline/run", response_model=PipelineRunResp)
async def pipeline_run(req: PipelineRunReq) -> PipelineRunResp:
    """Fire-and-forget pipeline trigger.

    Returns immediately with a fresh `cycle_id`; the orchestrator runs on
    the asyncio loop. The frontend polls `/api/v1/decisions?cycle_id=...`
    to detect when rows for this cycle land in the audit DB.

    No status endpoint, no cancel: a worker restart loses the in-flight
    cycle, which is acceptable for a single-user dev system. Failures
    surface in the agent-py log; the audit DB is the source of truth for
    "did the cycle complete".
    """
    cycle_id = f"cycle-{datetime.utcnow().strftime('%Y%m%d%H%M%S')}"
    as_of = req.as_of or date.today()
    asyncio.create_task(_run_pipeline_background(cycle_id, as_of))
    return PipelineRunResp(cycle_id=cycle_id, status="started")


async def _run_pipeline_background(cycle_id: str, as_of: date) -> None:
    """Open a fresh DuckDB conn, build the agent bundle, run the orchestrator.

    Runs in its own task; never raises into the request lifecycle. Any
    exception is logged with cycle_id for forensics.
    """
    # Imported lazily so the import graph is empty at FastAPI startup —
    # tests can `patch("app.main._run_pipeline_background")` without
    # dragging in anthropic / duckdb.
    from app.agents.debate import Debate
    from app.agents.fundamental import FundamentalAnalyst
    from app.agents.industry import IndustryAnalyst
    from app.agents.memory import MemoryAgent
    from app.agents.news import NewsAnalyst
    from app.agents.pm import PortfolioManager
    from app.agents.risk import RiskOfficer
    from app.agents.technical import TechnicalAnalyst
    from app.data.sync import open_db
    from app.llm.budget import BudgetedLLMClient
    from app.llm.client import LLMClient
    from app.pipeline.orchestrator import Agents, run

    try:
        conn = open_db()
        inner = LLMClient()
        llm = BudgetedLLMClient(
            inner, conn,
            monthly_cap_cny=float(os.getenv("LLM_BUDGET_CNY", "3000")),
        )
        agents = Agents(
            fundamental=FundamentalAnalyst(llm),
            technical=TechnicalAnalyst(llm),
            news=NewsAnalyst(llm),
            industry=IndustryAnalyst(llm),
            debate=Debate(llm),
            risk=RiskOfficer(llm),
            pm=PortfolioManager(llm),
            memory=MemoryAgent(conn),
        )
        decisions = await asyncio.to_thread(run, conn, agents, as_of, cycle_id)
        log.info("pipeline cycle %s complete: %d decisions for %s",
                 cycle_id, len(decisions), as_of)
    except Exception:
        log.exception("pipeline cycle %s failed for as_of=%s", cycle_id, as_of)
```

- [ ] **Step 3.5: Run the test to verify it passes**

```bash
cd services/agent-py && uv run pytest tests/api/test_pipeline_run.py -v
```

Expected: 3 passed.

- [ ] **Step 3.6: Full Python sweep**

```bash
cd services/agent-py && uv run pytest -q
```

Expected: previous count + 3 new tests = 169 passed.
(Note: tests for the legacy `stock_analysis_agent` may exist and fail because we removed its endpoints — that is addressed in Task 6.)

If any tests fail because they import `app.agents.strategy_agent` or `app.agents.stock_analysis_agent`, defer to Task 6 — do **not** fix them here.

- [ ] **Step 3.7: Commit**

```bash
cd /Users/justin/project/school/quantAgent && \
git add services/agent-py/app/main.py \
        services/agent-py/tests/api/__init__.py \
        services/agent-py/tests/api/test_pipeline_run.py && \
GIT_COMMITTER_NAME='JustinMCA' GIT_COMMITTER_EMAIL='clearwe@gmail.com' \
  git commit --author='JustinMCA <clearwe@gmail.com>' \
  -m "feat(agent-py): POST /pipeline/run — fire-and-forget cycle trigger"
```

---

## Task 4: A2.3 — Go gateway `pipeline_run` proxy

**Files:**
- Modify: `services/api-gateway-go/internal/bootstrap/config.go`
- Create: `services/api-gateway-go/internal/module/pipeline_run/controller.go`
- Create: `services/api-gateway-go/internal/module/pipeline_run/controller_test.go`
- Modify: `services/api-gateway-go/internal/router/router.go`
- Modify: `services/api-gateway-go/cmd/gateway/main.go`

The pivot stripped out `AGENT_SERVICE_URL` when the legacy agent proxy was deleted. We re-add it as a single field on `bootstrap.Config`, defaulting to `http://127.0.0.1:8001`.

- [ ] **Step 4.1: Write failing controller test**

Create `services/api-gateway-go/internal/module/pipeline_run/controller_test.go`:

```go
package pipeline_run_test

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"

	"quantagent/services/api-gateway-go/internal/module/pipeline_run"
)

func TestController_POST_PipelineRun_ProxiesBodyAndReturnsUpstreamJSON(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/pipeline/run" {
			t.Errorf("upstream got %s %s, want POST /pipeline/run", r.Method, r.URL.Path)
		}
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), `"as_of":"2024-06-15"`) {
			t.Errorf("upstream body = %s, missing as_of forwarding", string(body))
		}
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"cycle_id":"cycle-20260520111213","status":"started"}`))
	}))
	defer upstream.Close()

	gin.SetMode(gin.TestMode)
	engine := gin.New()
	pipeline_run.Register(engine.Group("/api/v1"), upstream.URL)

	req := httptest.NewRequest(http.MethodPost, "/api/v1/pipeline/run",
		strings.NewReader(`{"as_of":"2024-06-15"}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}
	var resp struct {
		CycleID string `json:"cycle_id"`
		Status  string `json:"status"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.CycleID != "cycle-20260520111213" {
		t.Errorf("CycleID = %q, want cycle-20260520111213", resp.CycleID)
	}
	if resp.Status != "started" {
		t.Errorf("Status = %q, want started", resp.Status)
	}
}

func TestController_POST_PipelineRun_UpstreamUnreachable502(t *testing.T) {
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	// Port 1 is reserved (RFC 6335) — almost certainly nothing listens.
	pipeline_run.Register(engine.Group("/api/v1"), "http://127.0.0.1:1")

	req := httptest.NewRequest(http.MethodPost, "/api/v1/pipeline/run",
		strings.NewReader(`{}`))
	req.Header.Set("Content-Type", "application/json")
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusBadGateway {
		t.Errorf("status = %d, want 502 when upstream unreachable", rec.Code)
	}
}
```

- [ ] **Step 4.2: Run test to verify it fails**

```bash
cd services/api-gateway-go && CGO_ENABLED=1 go test ./internal/module/pipeline_run/... -v
```

Expected: build failure — module doesn't exist yet.

- [ ] **Step 4.3: Create the controller**

Create `services/api-gateway-go/internal/module/pipeline_run/controller.go`:

```go
// Package pipeline_run exposes POST /api/v1/pipeline/run — a thin reverse
// proxy onto the Python agent service's /pipeline/run endpoint.
//
// Why not a full reverse-proxy library: there is exactly one route, one
// method, and a small JSON body. The bytes.NewReader + http.Client shape
// is easier to test (a single httptest.Server stub) and contains the proxy
// behavior in ~25 LOC.
package pipeline_run

import (
	"bytes"
	"io"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

// httpClient is a package-level shared client so connections pool across
// requests. 30s ceiling: the upstream returns ~immediately (it spawns a
// background task), so 30s is generous; if upstream hangs we want to fail
// the request rather than block the user's browser indefinitely.
var httpClient = &http.Client{Timeout: 30 * time.Second}

// Register wires POST /pipeline/run onto rg. agentServiceURL is the base
// URL of the Python service (e.g. "http://127.0.0.1:8001"), no trailing
// slash. The route forwards the request body verbatim and surfaces the
// upstream response body and Content-Type to the caller.
func Register(rg *gin.RouterGroup, agentServiceURL string) {
	rg.POST("/pipeline/run", func(c *gin.Context) {
		body, err := io.ReadAll(c.Request.Body)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "read request body: " + err.Error()})
			return
		}
		req, err := http.NewRequestWithContext(c.Request.Context(),
			http.MethodPost, agentServiceURL+"/pipeline/run", bytes.NewReader(body))
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "build upstream request: " + err.Error()})
			return
		}
		req.Header.Set("Content-Type", "application/json")

		resp, err := httpClient.Do(req)
		if err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": "agent service unreachable: " + err.Error()})
			return
		}
		defer resp.Body.Close()

		respBody, err := io.ReadAll(resp.Body)
		if err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": "read upstream response: " + err.Error()})
			return
		}
		ct := resp.Header.Get("Content-Type")
		if ct == "" {
			ct = "application/json"
		}
		c.Data(resp.StatusCode, ct, respBody)
	})
}
```

- [ ] **Step 4.4: Add `AgentServiceURL` to `bootstrap.Config`**

In `services/api-gateway-go/internal/bootstrap/config.go`, edit the `Config` struct and `LoadConfig` func:

```go
// Config is the top-level runtime configuration for the API gateway.
type Config struct {
	HTTP HTTPConfig
	// Token is the single-user bearer token required on `/api/v1/*`.
	Token string
	// AgentServiceURL is the base URL of the Python agent service (no
	// trailing slash). Used by the /api/v1/pipeline/run reverse proxy.
	// Sourced from AGENT_SERVICE_URL; defaults to http://127.0.0.1:8001.
	AgentServiceURL string
}
```

And in `LoadConfig`:

```go
	cfg.HTTP.Host = getenv("HTTP_HOST", cfg.HTTP.Host)
	cfg.HTTP.Port = getenvInt("HTTP_PORT", cfg.HTTP.Port)
	cfg.HTTP.CORSOrigins = getenv("CORS_ORIGINS", "*")
	cfg.Token = os.Getenv("QUANT_TOKEN")
	cfg.AgentServiceURL = getenv("AGENT_SERVICE_URL", "http://127.0.0.1:8001")
```

- [ ] **Step 4.5: Register the route in the router**

In `services/api-gateway-go/internal/router/router.go`, add the import:

```go
	"quantagent/services/api-gateway-go/internal/module/pipeline_run"
```

And inside `NewEngine`, register the route under `apiV1`. It does NOT depend on `Reader`, so register it unconditionally:

```go
	pipeline_run.Register(apiV1, d.Cfg.AgentServiceURL)
	if d.Reader != nil {
		decisions.Register(apiV1, d.Reader)
		data_status.Register(apiV1, d.Reader)
		portfolio.Register(apiV1, d.Reader)
	}
```

- [ ] **Step 4.6: Verify cmd/gateway/main.go doesn't need changes**

```bash
grep -n "Deps\|Cfg" /Users/justin/project/school/quantAgent/services/api-gateway-go/cmd/gateway/main.go | head
```

Expected: `Deps{Cfg: cfg, Reader: r}` already passes the full config — `AgentServiceURL` flows through. No edit needed. If main.go constructs `Deps` differently, edit it now to pass the config through.

- [ ] **Step 4.7: Run module test + full Go sweep**

```bash
cd services/api-gateway-go && CGO_ENABLED=1 go test ./internal/module/pipeline_run/... -v && \
  CGO_ENABLED=1 go test ./...
```

Expected: 2 new tests pass; full sweep stays green (58 total, was 56).

- [ ] **Step 4.8: Commit**

```bash
cd /Users/justin/project/school/quantAgent && \
git add services/api-gateway-go/internal/bootstrap/config.go \
        services/api-gateway-go/internal/module/pipeline_run/ \
        services/api-gateway-go/internal/router/router.go && \
GIT_COMMITTER_NAME='JustinMCA' GIT_COMMITTER_EMAIL='clearwe@gmail.com' \
  git commit --author='JustinMCA <clearwe@gmail.com>' \
  -m "feat(gateway): POST /api/v1/pipeline/run proxies to agent-py"
```

---

## Task 5: A2.4 — Frontend "运行一次" trigger button

**Files:**
- Modify: `apps/web/src/app/page.tsx`

Add a button to the dashboard that POSTs to `/api/v1/pipeline/run`, then polls `/api/v1/decisions?cycle_id=<id>` every 5 s until rows appear or 15 minutes pass.

- [ ] **Step 5.1: Add the trigger button + poll loop**

In `apps/web/src/app/page.tsx`, after the existing `useEffect` and before the `return (...)`, add the trigger handler:

```tsx
  const [running, setRunning] = useState(false);
  const [runErr, setRunErr] = useState("");

  async function triggerRun() {
    setRunning(true);
    setRunErr("");
    let cycleId = "";
    try {
      const res = await fetch(`${API_BASE}/api/v1/pipeline/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as { cycle_id: string; status: string };
      cycleId = j.cycle_id;
    } catch (e: unknown) {
      setRunErr(e instanceof Error ? e.message : String(e));
      setRunning(false);
      return;
    }

    // Poll the decisions endpoint for this cycle. Stop when rows appear or
    // 15 minutes elapse. No cleanup needed beyond the timeout.
    const deadline = Date.now() + 15 * 60 * 1000;
    const tick = async () => {
      try {
        const r = await fetch(
          `${API_BASE}/api/v1/decisions?cycle_id=${encodeURIComponent(cycleId)}&size=200`,
          { headers: authHeaders() }
        );
        if (r.ok) {
          const j = (await r.json()) as DecisionsResponse;
          if (j.total > 0) {
            setDecisions(j.items.slice(0, 5));
            setRunning(false);
            return;
          }
        }
      } catch {
        /* swallow — retry */
      }
      if (Date.now() > deadline) {
        setRunErr("未在 15 分钟内观察到新决策 — 检查 agent-py 日志");
        setRunning(false);
        return;
      }
      setTimeout(tick, 5000);
    };
    setTimeout(tick, 5000);
  }
```

Then add the button inside the hero section (the first `<section>` with `gradient-hero`). Put it just above the closing `</section>` of that block:

```tsx
        <div style={{ marginTop: 16, display: "flex", gap: 12, alignItems: "center" }}>
          <button
            type="button"
            onClick={triggerRun}
            disabled={running}
            style={{
              padding: "8px 18px",
              borderRadius: 6,
              border: "1px solid var(--accent-cyan)",
              background: running ? "transparent" : "var(--accent-cyan)",
              color: running ? "var(--accent-cyan)" : "var(--bg-primary)",
              fontWeight: 700,
              cursor: running ? "wait" : "pointer",
            }}
          >
            {running ? "运行中…" : "▶︎ 运行一次"}
          </button>
          {runErr && (
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{runErr}</span>
          )}
        </div>
```

- [ ] **Step 5.2: Verify lint + build pass**

```bash
cd /Users/justin/project/school/quantAgent/apps/web && npm run lint && npm run build
```

Expected: both green. If `npm install` was never run, run it first.

- [ ] **Step 5.3: Commit**

```bash
cd /Users/justin/project/school/quantAgent && \
git add apps/web/src/app/page.tsx && \
GIT_COMMITTER_NAME='JustinMCA' GIT_COMMITTER_EMAIL='clearwe@gmail.com' \
  git commit --author='JustinMCA <clearwe@gmail.com>' \
  -m "feat(web): 运行一次 trigger + poll loop on dashboard"
```

---

## Task 6: A3 — Delete legacy agent modules + orphaned routes

**Files:**
- Delete: `services/agent-py/app/agents/stock_analysis_agent.py`
- Delete: `services/agent-py/app/agents/strategy_agent.py`
- Delete: any tests under `services/agent-py/tests/agents/` that import either of those
- Delete (conditional): `apps/web/src/modules/agent/`, `apps/web/src/app/(agent)/`, `apps/web/src/app/(market_data)/` — only if they reference `/strategy`, `/analyze`, `/chat`

The legacy SaaS-era agents are 222 + 40 = 262 LOC, plus tests. They reference no Phase 1 code; the Phase 1 pipeline lives entirely in `app/agents/{fundamental,technical,news,industry,debate,risk,pm,memory,universe}.py` + `app/pipeline/orchestrator.py`.

- [ ] **Step 6.1: Identify dependent tests**

```bash
grep -l "stock_analysis_agent\|strategy_agent\|analyze_stock\|resolve_strategy" \
  /Users/justin/project/school/quantAgent/services/agent-py/tests/ -r
```

Save the list. Any file that ONLY tests those modules → delete. Any file that mentions them incidentally → grep its actual coverage; if all its tests would die without the legacy module, delete; otherwise edit out the imports.

- [ ] **Step 6.2: Delete the Python modules + dependent tests**

```bash
cd /Users/justin/project/school/quantAgent && \
  rm services/agent-py/app/agents/stock_analysis_agent.py \
     services/agent-py/app/agents/strategy_agent.py
# Plus any test files identified in Step 6.1 — use individual `rm` per file,
# don't glob blindly. List the test files explicitly in the commit message.
```

- [ ] **Step 6.3: Check the frontend for orphaned routes**

```bash
grep -rln "/strategy\|/analyze\|/chat" \
  /Users/justin/project/school/quantAgent/apps/web/src/
```

For each match:
- If the file's only purpose is to call one of those endpoints (e.g. an agent chat panel), delete the file (and its parent directory if it becomes empty).
- If the file is a layout / shared component that *references* but doesn't *depend on* those routes, edit out the references.

Do NOT delete `apps/web/src/app/page.tsx`, `decisions/`, or `portfolio/` — those are the live Phase 1 dashboard.

- [ ] **Step 6.4: Verify everything still builds**

```bash
cd /Users/justin/project/school/quantAgent/services/agent-py && uv run pytest -q
cd /Users/justin/project/school/quantAgent/services/api-gateway-go && CGO_ENABLED=1 go test ./...
cd /Users/justin/project/school/quantAgent/apps/web && npm run lint && npm run build
```

Expected: all green. Python count goes down by however many legacy tests were deleted.

- [ ] **Step 6.5: Commit**

```bash
cd /Users/justin/project/school/quantAgent && \
git add -A services/agent-py/app/agents/ services/agent-py/tests/agents/ apps/web/src/ && \
GIT_COMMITTER_NAME='JustinMCA' GIT_COMMITTER_EMAIL='clearwe@gmail.com' \
  git commit --author='JustinMCA <clearwe@gmail.com>' \
  -m "refactor: retire legacy 7-role agent + SaaS-era endpoints"
```

(Adjust the `git add` paths to only stage what was actually touched; don't blanket-stage the whole repo. Use `git status` first to confirm.)

---

## Task 7: Final sweep + acceptance update

**Files:**
- Modify: `docs/superpowers/phase1-acceptance.md` (note the close-out work)

- [ ] **Step 7.1: Full cross-service test sweep**

```bash
cd /Users/justin/project/school/quantAgent/services/agent-py && uv run pytest -q
cd /Users/justin/project/school/quantAgent/services/api-gateway-go && CGO_ENABLED=1 go test ./...
cd /Users/justin/project/school/quantAgent/apps/web && npm run lint && npm run build
```

Expected: all green.

- [ ] **Step 7.2: Annotate the acceptance sweep**

Append a short section to `docs/superpowers/phase1-acceptance.md` noting the close-out commits that flip §3 and unblock §6/§7/§8. Single paragraph; reference the close-out spec + this plan.

- [ ] **Step 7.3: Commit**

```bash
cd /Users/justin/project/school/quantAgent && \
git add docs/superpowers/phase1-acceptance.md && \
GIT_COMMITTER_NAME='JustinMCA' GIT_COMMITTER_EMAIL='clearwe@gmail.com' \
  git commit --author='JustinMCA <clearwe@gmail.com>' \
  -m "docs(phase1): note close-out commits unblocking §3/§6/§7/§8"
```

---

## Self-review notes

- **Spec coverage:** A1 (Tasks 1), A2 (Tasks 2–5), A3 (Task 6), final sweep + docs (Task 7). Risk-register items from the spec all map to either fail-soft branches (degenerate `资产负债率` → drop row; upstream unreachable → 502; cycle not landing in 15 min → user-visible banner) or accepted trade-offs (worker restart lost cycle).
- **Author identity:** every `git commit` block uses the JustinMCA/clearwe@gmail.com triple-set incantation. Documented up front in the header.
- **Type consistency:** `ListDecisions(offset, limit int, cycleID string)` is the new signature — used identically in `reader.go`, the controller, and the test seeding code. `PipelineRunReq`/`PipelineRunResp` are defined once in `main.py` and consumed by the test.
- **No placeholders:** every code block contains the actual code to write; every shell block has the exact command + expected output.

After Task 7 commits, the branch is ready for Phase B (LLM cost reconcile) — that's a separate spec/plan cycle. The full history-rewrite to `JustinMCA <clearwe@gmail.com>` is the final step after B is complete.
