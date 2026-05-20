// Package data_status exposes the read-only /api/v1/data/status endpoint
// over the local DuckDB. Returns row counts for the principal tables and the
// timestamp of the most recent decision (the closest signal to "system was
// last alive" without a dedicated sync_runs table).
package data_status

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"quantagent/services/api-gateway-go/internal/data"
)

// Register wires GET /data/status onto the given router group, backed by a
// shared *data.Reader. The reader's lifecycle is owned by the caller.
func Register(rg *gin.RouterGroup, r *data.Reader) {
	rg.GET("/data/status", func(c *gin.Context) {
		st, err := r.GetDataStatus()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, st)
	})
}
