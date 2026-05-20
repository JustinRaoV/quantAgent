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
