package bootstrap

import (
	"context"
	"log"
	"time"

	"quantagent/services/api-gateway-go/internal/pkg/cache"

	"github.com/go-redis/redis/v8"
)

func NewRedisCachePlaceholder() cache.Client {
	return cache.NewNoopClient()
}

// InitRedisCache initializes Redis client and performs a lightweight health check.
func InitRedisCache(ctx context.Context, cfg RedisConfig, logger *log.Logger) (cache.Client, error) {
	if !cfg.Enabled {
		logger.Println("redis disabled, using noop cache client")
		return NewRedisCachePlaceholder(), nil
	}

	client := cache.NewRedisClient(&redis.Options{
		Addr:            cfg.Addr,
		Password:        cfg.Password,
		DB:              cfg.DB,
		MaxRetries:      3,
		MinRetryBackoff: 8 * time.Millisecond,
		MaxRetryBackoff: 512 * time.Millisecond,
		PoolSize:        100,
	})

	if err := client.Ping(ctx); err != nil {
		_ = client.Close()
		return nil, err
	}

	logger.Println("redis initialized")
	return client, nil
}
