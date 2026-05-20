package data_status_test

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
	"quantagent/services/api-gateway-go/internal/module/data_status"
)

const (
	dailyQuotesDDL = `
CREATE TABLE daily_quotes (
  symbol TEXT NOT NULL, date DATE NOT NULL,
  open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE,
  volume BIGINT, amount DOUBLE, adj_factor DOUBLE,
  PRIMARY KEY (symbol, date)
);`
	decisionsDDL = `
CREATE TABLE decisions (
  decision_id TEXT PRIMARY KEY, decision_ts TIMESTAMP NOT NULL,
  cycle_id TEXT NOT NULL, symbol TEXT NOT NULL, action TEXT NOT NULL,
  target_weight DOUBLE, agent_inputs JSON, agent_outputs JSON,
  rationale TEXT, human_action TEXT, executed_at TIMESTAMP,
  realized_pnl_30d DOUBLE, realized_pnl_90d DOUBLE,
  benchmark_pnl_30d DOUBLE, benchmark_pnl_90d DOUBLE,
  prompt_version TEXT NOT NULL, llm_models JSON
);`
	universeDDL = `
CREATE TABLE universe (
  symbol TEXT PRIMARY KEY, name TEXT, market TEXT, industry TEXT,
  list_date DATE, delist_date DATE
);`
)

func seed(t *testing.T) *data.Reader {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "ds.duckdb")
	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	for _, ddl := range []string{dailyQuotesDDL, decisionsDDL, universeDDL} {
		if _, err := db.Exec(ddl); err != nil {
			t.Fatalf("ddl: %v", err)
		}
	}
	if _, err := db.Exec(`INSERT INTO universe (symbol) VALUES ('600519.SH'),('000001.SZ')`); err != nil {
		t.Fatalf("seed universe: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO daily_quotes (symbol, date, open, high, low, close, volume, amount, adj_factor)
		VALUES ('600519.SH','2024-01-02',1,2,0.5,1.5,100,100,1.0)`); err != nil {
		t.Fatalf("seed quotes: %v", err)
	}
	if _, err := db.Exec(`INSERT INTO decisions (decision_id, decision_ts, cycle_id, symbol, action, prompt_version)
		VALUES ('d-1','2026-05-01 09:00:00','c1','600519.SH','buy','v1')`); err != nil {
		t.Fatalf("seed decisions: %v", err)
	}
	db.Close()

	r, err := data.Open(path)
	if err != nil {
		t.Fatalf("data.Open: %v", err)
	}
	t.Cleanup(func() { _ = r.Close() })
	return r
}

func TestController_GET_DataStatus_PopulatedTables(t *testing.T) {
	r := seed(t)
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	data_status.Register(engine.Group("/api/v1"), r)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/data/status", nil)
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, body = %s", rec.Code, rec.Body.String())
	}

	var st data.DataStatus
	if err := json.Unmarshal(rec.Body.Bytes(), &st); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if st.UniverseRows != 2 {
		t.Errorf("UniverseRows = %d, want 2", st.UniverseRows)
	}
	if st.QuotesRows != 1 {
		t.Errorf("QuotesRows = %d, want 1", st.QuotesRows)
	}
	if st.DecisionsRows != 1 {
		t.Errorf("DecisionsRows = %d, want 1", st.DecisionsRows)
	}
	if st.LastSyncTS == nil || *st.LastSyncTS == "" {
		t.Errorf("LastSyncTS = %v, want a timestamp string", st.LastSyncTS)
	}
}
