package cache

import (
	"context"
	"errors"
	"time"

	"github.com/go-redis/redis/v8"
)

var ErrCacheMiss = errors.New("cache miss")

// Client abstracts Redis access for repositories.
type Client interface {
	Ping(ctx context.Context) error
	Get(ctx context.Context, key string) (string, error)
	Set(ctx context.Context, key string, value string, ttl time.Duration) error
	Close() error
}

type RedisClient struct {
	raw *redis.Client
}

func NewRedisClient(options *redis.Options) *RedisClient {
	return &RedisClient{raw: redis.NewClient(options)}
}

func (c *RedisClient) Ping(ctx context.Context) error {
	return c.raw.Ping(ctx).Err()
}

func (c *RedisClient) Get(ctx context.Context, key string) (string, error) {
	value, err := c.raw.Get(ctx, key).Result()
	if errors.Is(err, redis.Nil) {
		return "", ErrCacheMiss
	}
	if err != nil {
		return "", err
	}
	return value, nil
}

func (c *RedisClient) Set(ctx context.Context, key string, value string, ttl time.Duration) error {
	return c.raw.Set(ctx, key, value, ttl).Err()
}

func (c *RedisClient) Close() error {
	return c.raw.Close()
}

type NoopClient struct{}

func NewNoopClient() *NoopClient {
	return &NoopClient{}
}

func (c *NoopClient) Ping(context.Context) error {
	return nil
}

func (c *NoopClient) Get(context.Context, string) (string, error) {
	return "", ErrCacheMiss
}

func (c *NoopClient) Set(context.Context, string, string, time.Duration) error {
	return nil
}

func (c *NoopClient) Close() error {
	return nil
}
