package portfolio_test

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"github.com/gin-gonic/gin"
	_ "github.com/marcboeker/go-duckdb/v2"

	"quantagent/services/api-gateway-go/internal/data"
	"quantagent/services/api-gateway-go/internal/module/portfolio"
)

const decisionsDDL = `
CREATE TABLE decisions (
  decision_id      TEXT PRIMARY KEY,
  decision_ts      TIMESTAMP NOT NULL,
  cycle_id         TEXT NOT NULL,
  symbol           TEXT NOT NULL,
  action           TEXT NOT NULL,
  target_weight    DOUBLE,
  confidence       INTEGER,
  agent_inputs     JSON,
  agent_outputs    JSON,
  rationale        TEXT,
  human_action     TEXT,
  executed_at      TIMESTAMP,
  realized_pnl_30d DOUBLE,
  realized_pnl_90d DOUBLE,
  benchmark_pnl_30d DOUBLE,
  benchmark_pnl_90d DOUBLE,
  prompt_version   TEXT NOT NULL,
  llm_models       JSON
);
`

func seedReader(t *testing.T, populate bool) *data.Reader {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "p.duckdb")
	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if _, err := db.Exec(decisionsDDL); err != nil {
		t.Fatalf("ddl: %v", err)
	}
	if populate {
		_, err := db.Exec(
			`INSERT INTO decisions (decision_id, decision_ts, cycle_id, symbol,
				action, target_weight, prompt_version)
			 VALUES
			   ('d1','2026-05-01 09:00:00','c-1','600519.SH','buy',0.07,'v1'),
			   ('d2','2026-05-01 09:00:00','c-1','000001.SZ','buy',0.04,'v1')`,
		)
		if err != nil {
			t.Fatalf("seed: %v", err)
		}
	}
	db.Close()

	r, err := data.Open(path)
	if err != nil {
		t.Fatalf("data.Open: %v", err)
	}
	t.Cleanup(func() { _ = r.Close() })
	return r
}

func TestController_GET_Portfolio_Populated(t *testing.T) {
	r := seedReader(t, true)
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	portfolio.Register(engine.Group("/api/v1"), r)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/portfolio", nil)
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	var resp data.Portfolio
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.CycleID == nil || *resp.CycleID != "c-1" {
		t.Errorf("CycleID = %v, want c-1", resp.CycleID)
	}
	if len(resp.Positions) != 2 {
		t.Errorf("len = %d, want 2", len(resp.Positions))
	}
}

func TestController_GET_Portfolio_Empty(t *testing.T) {
	r := seedReader(t, false)
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	portfolio.Register(engine.Group("/api/v1"), r)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/portfolio", nil)
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}

	// Body must be valid JSON with positions: [] and cycle_id: null —
	// the frontend distinguishes "empty state" from "API broken" on this.
	var resp struct {
		Positions []data.Position `json:"positions"`
		CycleID   *string         `json:"cycle_id"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.CycleID != nil {
		t.Errorf("CycleID = %v, want nil", resp.CycleID)
	}
	if resp.Positions == nil {
		t.Errorf("Positions = nil, want []")
	}
	if len(resp.Positions) != 0 {
		t.Errorf("len = %d, want 0", len(resp.Positions))
	}
}
