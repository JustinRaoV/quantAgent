// Package pipeline_run exposes POST /api/v1/pipeline/run — a thin reverse
// proxy onto the Python agent service's /pipeline/run endpoint.
//
// Why not a full reverse-proxy library: there is exactly one route, one
// method, and a small JSON body. The bytes.NewReader + http.Client shape
// is easier to test (a single httptest.Server stub) and contains the proxy
// behavior in ~25 LOC.
package pipeline_run

import (
	"bytes"
	"io"
	"net/http"
	"time"

	"github.com/gin-gonic/gin"
)

// httpClient is a package-level shared client so connections pool across
// requests. 30s ceiling: the upstream returns ~immediately (it spawns a
// background task), so 30s is generous; if upstream hangs we want to fail
// the request rather than block the user's browser indefinitely.
var httpClient = &http.Client{Timeout: 30 * time.Second}

// Register wires POST /pipeline/run onto rg. agentServiceURL is the base
// URL of the Python service (e.g. "http://127.0.0.1:8001"), no trailing
// slash. The route forwards the request body verbatim and surfaces the
// upstream response body and Content-Type to the caller.
func Register(rg *gin.RouterGroup, agentServiceURL string) {
	rg.POST("/pipeline/run", func(c *gin.Context) {
		body, err := io.ReadAll(c.Request.Body)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "read request body: " + err.Error()})
			return
		}
		req, err := http.NewRequestWithContext(c.Request.Context(),
			http.MethodPost, agentServiceURL+"/pipeline/run", bytes.NewReader(body))
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "build upstream request: " + err.Error()})
			return
		}
		req.Header.Set("Content-Type", "application/json")

		resp, err := httpClient.Do(req)
		if err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": "agent service unreachable: " + err.Error()})
			return
		}
		defer resp.Body.Close()

		respBody, err := io.ReadAll(resp.Body)
		if err != nil {
			c.JSON(http.StatusBadGateway, gin.H{"error": "read upstream response: " + err.Error()})
			return
		}
		ct := resp.Header.Get("Content-Type")
		if ct == "" {
			ct = "application/json"
		}
		c.Data(resp.StatusCode, ct, respBody)
	})
}
