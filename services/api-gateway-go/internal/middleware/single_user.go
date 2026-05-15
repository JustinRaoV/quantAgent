// Package middleware contains gin HTTP middlewares for the API gateway.
package middleware

import (
	"net/http"
	"strings"

	"github.com/gin-gonic/gin"
)

// SingleUser returns a middleware that requires
// `Authorization: Bearer <expectedToken>` on every request it handles.
//
// If expectedToken is the empty string, every request is rejected with 401.
// This is intentional: it forces the operator to set the token explicitly
// (via the QUANT_TOKEN environment variable) rather than silently running
// open in production if the env var is missing.
//
// On any auth failure the middleware aborts with 401 and a JSON body of the
// form {"error": "..."}.
func SingleUser(expectedToken string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if expectedToken == "" {
			c.AbortWithStatusJSON(http.StatusUnauthorized,
				gin.H{"error": "QUANT_TOKEN env not configured"})
			return
		}
		raw := c.GetHeader("Authorization")
		// Require the Bearer scheme explicitly so a bare token in the header
		// (e.g. `Authorization: <token>`) does not authenticate.
		if !strings.HasPrefix(raw, "Bearer ") {
			c.AbortWithStatusJSON(http.StatusUnauthorized,
				gin.H{"error": "invalid token"})
			return
		}
		got := strings.TrimPrefix(raw, "Bearer ")
		if got == "" || got != expectedToken {
			c.AbortWithStatusJSON(http.StatusUnauthorized,
				gin.H{"error": "invalid token"})
			return
		}
		c.Next()
	}
}
