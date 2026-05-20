package decisions_test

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
	"quantagent/services/api-gateway-go/internal/module/decisions"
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

func seed(t *testing.T, n int) *data.Reader {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "ctrl.duckdb")
	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	if _, err := db.Exec(decisionsDDL); err != nil {
		t.Fatalf("ddl: %v", err)
	}
	for i := 0; i < n; i++ {
		_, err := db.Exec(
			`INSERT INTO decisions (decision_id, decision_ts, cycle_id, symbol, action, target_weight, confidence, rationale, prompt_version)
			 VALUES (?, ?, 'c-1', 's-1', 'buy', 0.05, 75, 'r', 'v1')`,
			"d-"+itoa(i), "2026-05-01 09:"+twoDigit(i)+":00",
		)
		if err != nil {
			t.Fatalf("insert: %v", err)
		}
	}
	db.Close()

	r, err := data.Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	t.Cleanup(func() { _ = r.Close() })
	return r
}

func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	var b []byte
	for i > 0 {
		b = append([]byte{byte('0' + i%10)}, b...)
		i /= 10
	}
	return string(b)
}

func twoDigit(i int) string {
	s := itoa(i % 60)
	if len(s) == 1 {
		return "0" + s
	}
	return s
}

func TestController_GET_Decisions_DefaultPage(t *testing.T) {
	r := seed(t, 12)
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	decisions.Register(engine.Group("/api/v1"), r)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/decisions", nil)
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
	if resp.Total != 12 {
		t.Errorf("total = %d, want 12", resp.Total)
	}
	// Default page size = 25, so a 12-row table fits on page 1.
	if len(resp.Items) != 12 {
		t.Errorf("len(items) = %d, want 12", len(resp.Items))
	}
	// Confidence column round-trips end-to-end (seed → reader → JSON).
	if resp.Items[0].Confidence != 75 {
		t.Errorf("Items[0].Confidence = %d, want 75", resp.Items[0].Confidence)
	}
}

func TestController_GET_Decisions_PaginationQuery(t *testing.T) {
	r := seed(t, 30)
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	decisions.Register(engine.Group("/api/v1"), r)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/decisions?page=2&size=10", nil)
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}

	var resp struct {
		Items []data.Decision `json:"items"`
		Total int             `json:"total"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Total != 30 {
		t.Errorf("total = %d, want 30", resp.Total)
	}
	if len(resp.Items) != 10 {
		t.Errorf("len(items) = %d, want 10", len(resp.Items))
	}
}

func TestController_GET_Decisions_BadQueryDefaults(t *testing.T) {
	r := seed(t, 3)
	gin.SetMode(gin.TestMode)
	engine := gin.New()
	decisions.Register(engine.Group("/api/v1"), r)

	// page=0 / size=0 / negatives must coerce to defaults, not 500.
	for _, q := range []string{"?page=0&size=0", "?page=-1&size=-5", "?page=abc&size=xyz"} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/decisions"+q, nil)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Errorf("query %q: status = %d, body = %s", q, rec.Code, rec.Body.String())
		}
	}
}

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
