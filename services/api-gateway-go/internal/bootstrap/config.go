package bootstrap

import (
	"fmt"
	"os"
	"strconv"
	"time"
)

// Config is the top-level runtime configuration for the API gateway.
type Config struct {
	HTTP HTTPConfig
	// Token is the single-user bearer token required on `/api/v1/*`.
	// Sourced from QUANT_TOKEN. Empty string means "reject all" — the
	// SingleUser middleware refuses to authenticate anything when the
	// operator has not explicitly configured a token.
	Token string
	// AgentServiceURL is the base URL of the Python agent service (no
	// trailing slash). Used by the /api/v1/pipeline/run reverse proxy.
	// Sourced from AGENT_SERVICE_URL; defaults to http://127.0.0.1:8001.
	AgentServiceURL string
}

type HTTPConfig struct {
	Host            string
	Port            int
	ReadTimeout     time.Duration
	WriteTimeout    time.Duration
	IdleTimeout     time.Duration
	ShutdownTimeout time.Duration
	CORSOrigins     string // comma-separated allowed origins, "*" for dev
}

// DefaultConfig returns sane defaults for local development and service bootstrap.
func DefaultConfig() Config {
	return Config{
		HTTP: HTTPConfig{
			Host:            "0.0.0.0",
			Port:            8080,
			ReadTimeout:     15 * time.Second,
			WriteTimeout:    15 * time.Second,
			IdleTimeout:     60 * time.Second,
			ShutdownTimeout: 10 * time.Second,
		},
	}
}

func (h HTTPConfig) Addr() string {
	return fmt.Sprintf("%s:%d", h.Host, h.Port)
}

// LoadConfig reads environment variables and overlays defaults.
func LoadConfig() Config {
	cfg := DefaultConfig()

	cfg.HTTP.Host = getenv("HTTP_HOST", cfg.HTTP.Host)
	cfg.HTTP.Port = getenvInt("HTTP_PORT", cfg.HTTP.Port)
	cfg.HTTP.CORSOrigins = getenv("CORS_ORIGINS", "*")
	cfg.Token = os.Getenv("QUANT_TOKEN")
	cfg.AgentServiceURL = getenv("AGENT_SERVICE_URL", "http://127.0.0.1:8001")

	return cfg
}

func getenv(key, fallback string) string {
	if v, ok := os.LookupEnv(key); ok {
		return v
	}
	return fallback
}

func getenvInt(key string, fallback int) int {
	v, ok := os.LookupEnv(key)
	if !ok {
		return fallback
	}
	parsed, err := strconv.Atoi(v)
	if err != nil {
		return fallback
	}
	return parsed
}
