package middleware

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

func init() {
	gin.SetMode(gin.TestMode)
}

// newTestEngine builds a gin engine wired with SingleUser(token) gating
// `/api/v1/*` routes, while leaving `/healthz` open. This mirrors how the
// real router is expected to apply the middleware.
func newTestEngine(token string) *gin.Engine {
	engine := gin.New()
	engine.GET("/healthz", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"status": "ok"})
	})
	api := engine.Group("/api/v1")
	api.Use(SingleUser(token))
	api.GET("/test", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})
	return engine
}

// TestSingleUser_NoToken_Reject — middleware constructed with empty
// expectedToken must reject every request, regardless of headers, with 401
// and an explanatory JSON body.
func TestSingleUser_NoToken_Reject(t *testing.T) {
	engine := gin.New()
	engine.Use(SingleUser(""))
	engine.GET("/x", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	for _, header := range []string{"", "Bearer anything", "Bearer "} {
		req := httptest.NewRequest(http.MethodGet, "/x", nil)
		if header != "" {
			req.Header.Set("Authorization", header)
		}
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)

		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("header=%q: want 401, got %d", header, rec.Code)
		}
		var body map[string]string
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatalf("header=%q: invalid JSON body: %v (raw=%q)", header, err, rec.Body.String())
		}
		if !strings.Contains(body["error"], "QUANT_TOKEN") {
			t.Fatalf("header=%q: error message should mention QUANT_TOKEN, got %q", header, body["error"])
		}
	}
}

// TestSingleUser_RightToken_Pass — middleware with a configured token
// accepts requests carrying matching `Authorization: Bearer <token>`.
func TestSingleUser_RightToken_Pass(t *testing.T) {
	const tok = "s3cret-token"
	engine := gin.New()
	engine.Use(SingleUser(tok))
	engine.GET("/x", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	req := httptest.NewRequest(http.MethodGet, "/x", nil)
	req.Header.Set("Authorization", "Bearer "+tok)
	rec := httptest.NewRecorder()
	engine.ServeHTTP(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d (body=%q)", rec.Code, rec.Body.String())
	}
}

// TestSingleUser_WrongToken_Reject — middleware with a configured token
// rejects requests bearing the wrong token (or no token) with 401.
func TestSingleUser_WrongToken_Reject(t *testing.T) {
	const tok = "s3cret-token"
	engine := gin.New()
	engine.Use(SingleUser(tok))
	engine.GET("/x", func(c *gin.Context) {
		c.JSON(http.StatusOK, gin.H{"ok": true})
	})

	cases := []struct {
		name   string
		header string
	}{
		{"missing", ""},
		{"wrong-bearer", "Bearer not-the-right-token"},
		{"empty-bearer", "Bearer "},
		{"no-bearer-prefix", tok},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			req := httptest.NewRequest(http.MethodGet, "/x", nil)
			if tc.header != "" {
				req.Header.Set("Authorization", tc.header)
			}
			rec := httptest.NewRecorder()
			engine.ServeHTTP(rec, req)

			if rec.Code != http.StatusUnauthorized {
				t.Fatalf("want 401, got %d (body=%q)", rec.Code, rec.Body.String())
			}
			var body map[string]string
			if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
				t.Fatalf("invalid JSON body: %v (raw=%q)", err, rec.Body.String())
			}
			if body["error"] == "" {
				t.Fatalf("error message should be non-empty, got %q", body["error"])
			}
		})
	}
}

// TestSingleUser_RouterIntegration — full router with the api group:
// GET on `/api/v1/test` requires auth; GET on `/healthz` does NOT.
func TestSingleUser_RouterIntegration(t *testing.T) {
	const tok = "router-token"
	engine := newTestEngine(tok)

	t.Run("healthz-open", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("healthz: want 200, got %d", rec.Code)
		}
	})

	t.Run("api-no-token-rejected", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/test", nil)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("api no-token: want 401, got %d", rec.Code)
		}
	})

	t.Run("api-right-token-passes", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/test", nil)
		req.Header.Set("Authorization", "Bearer "+tok)
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("api right-token: want 200, got %d (body=%q)", rec.Code, rec.Body.String())
		}
	})

	t.Run("api-wrong-token-rejected", func(t *testing.T) {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/test", nil)
		req.Header.Set("Authorization", "Bearer wrong")
		rec := httptest.NewRecorder()
		engine.ServeHTTP(rec, req)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("api wrong-token: want 401, got %d", rec.Code)
		}
	})
}
