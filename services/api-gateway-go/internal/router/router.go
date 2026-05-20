package router

import (
	"fmt"
	"net/http"
	"time"

	"quantagent/services/api-gateway-go/internal/bootstrap"
	"quantagent/services/api-gateway-go/internal/data"
	"quantagent/services/api-gateway-go/internal/middleware"
	"quantagent/services/api-gateway-go/internal/module/data_status"
	"quantagent/services/api-gateway-go/internal/module/decisions"
	"quantagent/services/api-gateway-go/internal/module/pipeline_run"
	"quantagent/services/api-gateway-go/internal/module/portfolio"

	"github.com/gin-gonic/gin"
)

// Deps groups all dependencies needed by the router.
// This avoids long parameter lists and makes the router easy to extend.
//
// Reader is the shared DuckDB connection used by read-only endpoints
// (/api/v1/decisions, /api/v1/data/status). It may be nil for tests that
// don't exercise those endpoints — registration is skipped when so.
type Deps struct {
	Cfg    bootstrap.Config
	Reader *data.Reader
}

func NewEngine(d Deps) *gin.Engine {
	gin.SetMode(gin.ReleaseMode)
	engine := gin.New()
	engine.Use(
		gin.Recovery(),
		requestIDMiddleware(),
		corsMiddleware(d.Cfg.HTTP.CORSOrigins),
		requestLoggerMiddleware(),
	)

	// --------------- Health probes (open) ---------------
	engine.GET("/healthz", d.healthzHandler)
	engine.GET("/readyz", d.readyzHandler)

	// --------------- Authenticated API group ---------------
	// Every `/api/v1/*` route is gated by the single-user bearer token
	// configured via QUANT_TOKEN.
	apiV1 := engine.Group("/api/v1")
	apiV1.Use(middleware.SingleUser(d.Cfg.Token))

	// Pipeline-run is a pure reverse proxy onto the Python agent service —
	// no DuckDB dependency, so it registers unconditionally.
	pipeline_run.Register(apiV1, d.Cfg.AgentServiceURL)

	// Read-only DuckDB-backed endpoints. Both modules accept a nil-tolerant
	// callsite: when Reader is unset (tests, or a gateway started without
	// the DuckDB file) we skip registration and the routes simply 404 —
	// the frontend already handles that as an empty state.
	if d.Reader != nil {
		decisions.Register(apiV1, d.Reader)
		data_status.Register(apiV1, d.Reader)
		portfolio.Register(apiV1, d.Reader)
	}

	return engine
}

// --------------- Health probes ---------------

// healthzHandler returns a minimal liveness response.
func (d *Deps) healthzHandler(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{
		"status":    "ok",
		"timestamp": time.Now().Unix(),
	})
}

// readyzHandler always returns 200 — the gateway has no external dependencies
// to probe at this stage. Future stages may re-add dependency checks.
func (d *Deps) readyzHandler(c *gin.Context) {
	c.JSON(http.StatusOK, gin.H{"status": "ready"})
}

// --------------- Middleware ---------------

func requestIDMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		requestID := c.GetHeader("X-Request-ID")
		if requestID == "" {
			requestID = time.Now().Format("20060102150405.000000000")
		}
		c.Set("request_id", requestID)
		c.Writer.Header().Set("X-Request-ID", requestID)
		c.Next()
	}
}

func corsMiddleware(allowedOrigins string) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Writer.Header().Set("Access-Control-Allow-Origin", allowedOrigins)
		c.Writer.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Request-ID")
		c.Writer.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		if c.Request.Method == http.MethodOptions {
			c.AbortWithStatus(http.StatusNoContent)
			return
		}
		c.Next()
	}
}

// requestLoggerMiddleware logs every request with structured fields.
// Skips health-check endpoints to reduce log noise.
func requestLoggerMiddleware() gin.HandlerFunc {
	return func(c *gin.Context) {
		// Skip health probes
		path := c.Request.URL.Path
		if path == "/healthz" || path == "/readyz" {
			c.Next()
			return
		}

		start := time.Now()
		c.Next()
		latency := time.Since(start)

		status := c.Writer.Status()
		reqID := c.GetHeader("X-Request-ID")
		if reqID == "" {
			reqID = c.Writer.Header().Get("X-Request-ID")
		}

		// Structured log line
		fmt.Printf(`{"ts":"%s","level":"%s","method":"%s","path":"%s","status":%d,"latency_ms":%d,"ip":"%s","request_id":"%s","user_agent":"%s"}`+"\n",
			time.Now().Format(time.RFC3339),
			logLevel(status),
			c.Request.Method,
			path,
			status,
			latency.Milliseconds(),
			c.ClientIP(),
			reqID,
			c.Request.UserAgent(),
		)
	}
}

func logLevel(status int) string {
	switch {
	case status >= 500:
		return "ERROR"
	case status >= 400:
		return "WARN"
	default:
		return "INFO"
	}
}
