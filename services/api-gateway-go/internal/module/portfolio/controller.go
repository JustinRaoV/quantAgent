// Package portfolio exposes the read-only /api/v1/portfolio endpoint over
// the local DuckDB. The response is derived from the latest cycle in the
// decisions table; current_weight is a Phase-3 placeholder pinned to zero
// until broker reconciliation lands.
package portfolio

import (
	"net/http"

	"github.com/gin-gonic/gin"

	"quantagent/services/api-gateway-go/internal/data"
)

// Register wires GET /portfolio onto the given router group, backed by a
// shared *data.Reader. The reader's lifecycle is owned by the caller.
func Register(rg *gin.RouterGroup, r *data.Reader) {
	rg.GET("/portfolio", func(c *gin.Context) {
		p, err := r.GetPortfolio()
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		c.JSON(http.StatusOK, p)
	})
}
