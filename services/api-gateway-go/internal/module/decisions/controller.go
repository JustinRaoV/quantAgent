// Package decisions exposes the read-only /api/v1/decisions endpoint over
// the local DuckDB. The frontend (apps/web/src/app/decisions/page.tsx) consumes
// the (items, total) pagination shape this module returns.
package decisions

import (
	"net/http"
	"strconv"

	"github.com/gin-gonic/gin"

	"quantagent/services/api-gateway-go/internal/data"
)

const (
	defaultPageSize = 25
	maxPageSize     = 200
)

// Register wires GET /decisions onto the given router group, backed by a
// shared *data.Reader. The reader's lifecycle is owned by the caller — this
// module does not open or close the database.
func Register(rg *gin.RouterGroup, r *data.Reader) {
	rg.GET("/decisions", func(c *gin.Context) {
		page := parsePositiveInt(c.Query("page"), 1)
		size := parsePositiveInt(c.Query("size"), defaultPageSize)
		if size > maxPageSize {
			size = maxPageSize
		}
		offset := (page - 1) * size
		cycleID := c.Query("cycle_id")

		items, total, err := r.ListDecisions(offset, size, cycleID)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
			return
		}
		// Prefer an empty array over null in the JSON body so the frontend
		// can rely on `items.map(...)` without a null guard.
		if items == nil {
			items = []data.Decision{}
		}
		c.JSON(http.StatusOK, gin.H{"items": items, "total": total})
	})
}

// parsePositiveInt parses s as a positive int, falling back to fallback for
// invalid / zero / negative input. Used to coerce ?page= / ?size= query
// params without 400-ing on garbage.
func parsePositiveInt(s string, fallback int) int {
	if s == "" {
		return fallback
	}
	n, err := strconv.Atoi(s)
	if err != nil || n <= 0 {
		return fallback
	}
	return n
}
