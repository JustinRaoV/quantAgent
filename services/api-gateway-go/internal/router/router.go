package router

import (
	"context"
	"database/sql"
	"fmt"
	"net/http"
	"sync"
	"time"

	"quantagent/services/api-gateway-go/internal/bootstrap"
	mdController "quantagent/services/api-gateway-go/internal/module/market_data/controller"
	qtController "quantagent/services/api-gateway-go/internal/module/quant_task/controller"
	"quantagent/services/api-gateway-go/internal/pkg/cache"
	"quantagent/services/api-gateway-go/internal/pkg/ws"

	"github.com/gin-gonic/gin"
)

// Deps groups all dependencies needed by the router.
// This avoids long parameter lists and makes the router easy to extend.
type Deps struct {
	Cfg        bootstrap.Config
	MarketCtl  *mdController.HTTPController
	QuantCtl   *qtController.HTTPController
	Hub        *ws.Hub
	RedisCache cache.Client
	MySQLDB    *sql.DB // may be nil when MySQL is disabled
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

	// --------------- Health probes ---------------
	engine.GET("/healthz", d.healthzHandler)
	engine.GET("/readyz", d.readyzHandler)

	// --------------- API routes ---------------
	// NOTE: routes are currently UNAUTHENTICATED — single-user bearer-token
	// middleware is reintroduced in Task 1.6.
	apiV1 := engine.Group("/api/v1")
	{
		market := apiV1.Group("/market_data")
		{
			market.GET("/overview", d.MarketCtl.GetOverview)
			market.GET("/klines", d.MarketCtl.GetKLines)
			market.GET("/symbols", d.MarketCtl.GetSymbols)
			market.GET("/sectors", d.MarketCtl.GetSectors)
		}

		quant := apiV1.Group("/quant_task")
		{
			quant.GET("/preset_strategies", d.QuantCtl.ListPresets)
			quant.POST("/tasks", d.QuantCtl.CreateTask)
			quant.GET("/tasks", d.QuantCtl.ListTasks)
			quant.GET("/tasks/compare", d.QuantCtl.CompareTasks) // before :task_id
			quant.GET("/tasks/:task_id", d.QuantCtl.GetTaskStatus)
			quant.DELETE("/tasks/:task_id", d.QuantCtl.DeleteTask)
			quant.GET("/tasks/:task_id/result", d.QuantCtl.GetTaskResult)
		}
	}

	// --------------- WebSocket routes ---------------
	engine.GET("/ws/market_data", d.MarketCtl.MarketDataWS)
	engine.GET("/ws/quant_task", d.QuantCtl.QuantTaskWS)

	return engine
}

// --------------- Health probes ---------------

type componentHealth struct {
	Enabled bool   `json:"enabled"`
	Ready   bool   `json:"ready"`
	Error   string `json:"error,omitempty"`
}

// healthzHandler returns detailed health info for each dependency.
func (d *Deps) healthzHandler(c *gin.Context) {
	pingCtx, cancel := context.WithTimeout(c.Request.Context(), 500*time.Millisecond)
	defer cancel()

	redis := componentHealth{Enabled: d.Cfg.Redis.Enabled}
	if d.Cfg.Redis.Enabled {
		if err := d.RedisCache.Ping(pingCtx); err != nil {
			redis.Error = err.Error()
		} else {
			redis.Ready = true
		}
	}

	mysql := componentHealth{Enabled: d.Cfg.MySQL.Enabled}
	if d.Cfg.MySQL.Enabled && d.MySQLDB != nil {
		if err := d.MySQLDB.PingContext(pingCtx); err != nil {
			mysql.Error = err.Error()
		} else {
			mysql.Ready = true
		}
	}

	kafka := componentHealth{Enabled: d.Cfg.Kafka.Enabled}
	// Kafka connectivity is checked by broker presence; actual dial check
	// would require a full producer, which is too heavy for health probes.
	if d.Cfg.Kafka.Enabled && len(d.Cfg.Kafka.Brokers) > 0 {
		kafka.Ready = true
	}

	c.JSON(http.StatusOK, gin.H{
		"status":    "ok",
		"timestamp": time.Now().Unix(),
		"redis":     redis,
		"mysql":     mysql,
		"kafka":     kafka,
	})
}

// readyzHandler returns 200 only when all enabled dependencies are reachable.
func (d *Deps) readyzHandler(c *gin.Context) {
	pingCtx, cancel := context.WithTimeout(c.Request.Context(), 500*time.Millisecond)
	defer cancel()

	ready := true
	if d.Cfg.Redis.Enabled {
		if err := d.RedisCache.Ping(pingCtx); err != nil {
			ready = false
		}
	}
	if d.Cfg.MySQL.Enabled && d.MySQLDB != nil {
		if err := d.MySQLDB.PingContext(pingCtx); err != nil {
			ready = false
		}
	}

	if ready {
		c.JSON(http.StatusOK, gin.H{"status": "ready"})
	} else {
		c.JSON(http.StatusServiceUnavailable, gin.H{"status": "not ready"})
	}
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

// rateLimitMiddleware returns a per-IP token-bucket rate limiter.
// Each IP gets `burst` tokens that refill at `rate` per second.
//
// Currently unused after the auth route group was removed in Task 1.2;
// kept for the single-user middleware reintroduced in Task 1.6.
func rateLimitMiddleware(ratePerSec float64, burst int) gin.HandlerFunc {
	type bucket struct {
		tokens    float64
		lastCheck time.Time
	}
	var mu sync.Mutex
	clients := make(map[string]*bucket)

	return func(c *gin.Context) {
		ip := c.ClientIP()

		mu.Lock()
		b, ok := clients[ip]
		if !ok {
			b = &bucket{tokens: float64(burst), lastCheck: time.Now()}
			clients[ip] = b
		}

		// Refill tokens
		elapsed := time.Since(b.lastCheck).Seconds()
		b.tokens += elapsed * ratePerSec
		if b.tokens > float64(burst) {
			b.tokens = float64(burst)
		}
		b.lastCheck = time.Now()

		if b.tokens < 1 {
			mu.Unlock()
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{"error": "rate limit exceeded, try again later"})
			return
		}
		b.tokens--
		mu.Unlock()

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
