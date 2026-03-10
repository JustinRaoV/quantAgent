package bootstrap

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"os"
	"strconv"
	"time"
)

// Config is the top-level runtime configuration for the API gateway.
type Config struct {
	HTTP  HTTPConfig
	Auth  AuthConfig
	Redis RedisConfig
	MySQL MySQLConfig
	Kafka KafkaConfig
	WS    WSConfig
	LLM   LLMConfig
}

type AuthConfig struct {
	JWTSecret     string
	AdminPassword string
}

type LLMConfig struct {
	Token   string
	BaseURL string
	Model   string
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

type RedisConfig struct {
	Enabled  bool
	Addr     string
	Password string
	DB       int
}

type MySQLConfig struct {
	Enabled      bool
	DSN          string
	MaxOpenConns int
	MaxIdleConns int
}

type KafkaConfig struct {
	Enabled bool
	Brokers []string
	Topic   string
	GroupID string
}

type WSConfig struct {
	BroadcastBuffer int
	SendBuffer      int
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
		Auth: AuthConfig{
			JWTSecret:     "",
			AdminPassword: "admin",
		},
		Redis: RedisConfig{
			Enabled:  true,
			Addr:     "127.0.0.1:6379",
			Password: "",
			DB:       0,
		},
		MySQL: MySQLConfig{
			Enabled:      true,
			DSN:          "quant:quant@tcp(127.0.0.1:3306)/quantagent?charset=utf8mb4&parseTime=True&loc=Local",
			MaxOpenConns: 20,
			MaxIdleConns: 5,
		},
		Kafka: KafkaConfig{
			Enabled: true,
			Brokers: []string{"127.0.0.1:9092"},
			Topic:   "quant_task.submit",
			GroupID: "quantagent-gateway",
		},
		WS: WSConfig{
			BroadcastBuffer: 1024,
			SendBuffer:      256,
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
	cfg.Auth.JWTSecret = getenv("JWT_SECRET", cfg.Auth.JWTSecret)
	cfg.Auth.AdminPassword = getenv("ADMIN_PASSWORD", cfg.Auth.AdminPassword)
	cfg.Redis.Enabled = getenvBool("REDIS_ENABLED", cfg.Redis.Enabled)
	cfg.Redis.Addr = getenv("REDIS_ADDR", cfg.Redis.Addr)
	cfg.Redis.Password = getenv("REDIS_PASSWORD", cfg.Redis.Password)
	cfg.Redis.DB = getenvInt("REDIS_DB", cfg.Redis.DB)
	cfg.MySQL.Enabled = getenvBool("MYSQL_ENABLED", cfg.MySQL.Enabled)
	cfg.MySQL.DSN = getenv("MYSQL_DSN", cfg.MySQL.DSN)
	cfg.MySQL.MaxOpenConns = getenvInt("MYSQL_MAX_OPEN_CONNS", cfg.MySQL.MaxOpenConns)
	cfg.MySQL.MaxIdleConns = getenvInt("MYSQL_MAX_IDLE_CONNS", cfg.MySQL.MaxIdleConns)
	cfg.Kafka.Enabled = getenvBool("KAFKA_ENABLED", cfg.Kafka.Enabled)
	cfg.Kafka.Topic = getenv("KAFKA_TOPIC", cfg.Kafka.Topic)
	cfg.Kafka.GroupID = getenv("KAFKA_GROUP_ID", cfg.Kafka.GroupID)
	if brokersEnv := getenv("KAFKA_BROKERS", ""); brokersEnv != "" {
		cfg.Kafka.Brokers = []string{brokersEnv}
	}
	cfg.WS.BroadcastBuffer = getenvInt("WS_BROADCAST_BUFFER", cfg.WS.BroadcastBuffer)
	cfg.WS.SendBuffer = getenvInt("WS_SEND_BUFFER", cfg.WS.SendBuffer)

	// LLM / Agent config
	cfg.LLM.Token = getenv("TOKEN", "")
	cfg.LLM.BaseURL = getenv("URL", "")
	cfg.LLM.Model = getenv("MODEL", "qwen-plus")

	// Auto-generate JWT secret if not set (for security — never use a hardcoded default)
	if cfg.Auth.JWTSecret == "" {
		b := make([]byte, 32)
		if _, err := rand.Read(b); err == nil {
			cfg.Auth.JWTSecret = hex.EncodeToString(b)
		} else {
			cfg.Auth.JWTSecret = fmt.Sprintf("fallback_%d", time.Now().UnixNano())
		}
		fmt.Printf("[SECURITY] JWT_SECRET not set — auto-generated. Set JWT_SECRET env to persist across restarts.\n")
	}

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

func getenvBool(key string, fallback bool) bool {
	v, ok := os.LookupEnv(key)
	if !ok {
		return fallback
	}
	parsed, err := strconv.ParseBool(v)
	if err != nil {
		return fallback
	}
	return parsed
}
