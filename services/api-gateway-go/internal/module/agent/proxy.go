package agent

// proxy.go — HTTP reverse proxy to the Python agent microservice.
//
// All /api/v1/agent/* requests are forwarded to the Python service,
// keeping the Go gateway as the single entry-point for the frontend.

import (
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// ProxyController forwards agent requests to the Python service.
type ProxyController struct {
	baseURL    string
	httpClient *http.Client
}

// NewProxyController creates a proxy to the given agent service URL.
func NewProxyController(agentBaseURL string) *ProxyController {
	if agentBaseURL == "" {
		agentBaseURL = "http://127.0.0.1:8001"
	}
	return &ProxyController{
		baseURL: strings.TrimRight(agentBaseURL, "/"),
		httpClient: &http.Client{
			Timeout: 120 * time.Second, // LLM calls can be slow
		},
	}
}

// Proxy forwards the Gin request to the Python agent service.
func (p *ProxyController) Proxy(c *gin.Context) {
	// Extract the sub-path: /api/v1/agent/strategy → /strategy
	subPath := strings.TrimPrefix(c.Request.URL.Path, "/api/v1/agent")
	if subPath == "" {
		subPath = "/"
	}

	targetURL := p.baseURL + subPath

	// Create proxy request
	proxyReq, err := http.NewRequestWithContext(
		c.Request.Context(),
		c.Request.Method,
		targetURL,
		c.Request.Body,
	)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "proxy request creation failed"})
		return
	}

	// Copy relevant headers
	proxyReq.Header.Set("Content-Type", c.GetHeader("Content-Type"))
	if auth := c.GetHeader("Authorization"); auth != "" {
		proxyReq.Header.Set("Authorization", auth)
	}

	// Execute
	resp, err := p.httpClient.Do(proxyReq)
	if err != nil {
		c.JSON(http.StatusBadGateway, gin.H{"error": "agent service unavailable: " + err.Error()})
		return
	}
	defer resp.Body.Close()

	// Copy response headers
	for k, vals := range resp.Header {
		for _, v := range vals {
			c.Writer.Header().Add(k, v)
		}
	}

	c.Writer.WriteHeader(resp.StatusCode)
	io.Copy(c.Writer, resp.Body)
}
