package repository

import (
	"context"
	"database/sql"
	"errors"
	"time"

	"quantagent/services/api-gateway-go/internal/module/config/dto"
)

var ErrConfigNotFound = errors.New("config not found")

type Repository interface {
	GetConfig(ctx context.Context, key string) (string, error)
	GetAllConfigs(ctx context.Context) ([]dto.ConfigItem, error)
	SetConfig(ctx context.Context, key string, value string) error
	InitSchema(ctx context.Context) error
}

type mysqlRepo struct {
	db *sql.DB
}

type memoryRepo struct {
	configs map[string]string
}

func NewRepository(db *sql.DB) Repository {
	if db == nil {
		return &memoryRepo{
			configs: make(map[string]string),
		}
	}
	return &mysqlRepo{db: db}
}

// Memory Repo Implementation

func (m *memoryRepo) GetConfig(ctx context.Context, key string) (string, error) {
	val, ok := m.configs[key]
	if !ok {
		return "", ErrConfigNotFound
	}
	return val, nil
}

func (m *memoryRepo) GetAllConfigs(ctx context.Context) ([]dto.ConfigItem, error) {
	var items []dto.ConfigItem
	for k, v := range m.configs {
		items = append(items, dto.ConfigItem{Key: k, Value: v})
	}
	return items, nil
}

func (m *memoryRepo) SetConfig(ctx context.Context, key string, value string) error {
	m.configs[key] = value
	return nil
}

func (m *memoryRepo) InitSchema(ctx context.Context) error {
	return nil
}

// MySQL Repo Implementation

func (m *mysqlRepo) InitSchema(ctx context.Context) error {
	query := `
CREATE TABLE IF NOT EXISTS sys_configs (
    config_key VARCHAR(100) PRIMARY KEY,
    config_value TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
`
	_, err := m.db.ExecContext(ctx, query)
	return err
}

func (m *mysqlRepo) GetConfig(ctx context.Context, key string) (string, error) {
	query := `SELECT config_value FROM sys_configs WHERE config_key = ?`
	row := m.db.QueryRowContext(ctx, query, key)

	var val string
	err := row.Scan(&val)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return "", ErrConfigNotFound
		}
		return "", err
	}
	return val, nil
}

func (m *mysqlRepo) GetAllConfigs(ctx context.Context) ([]dto.ConfigItem, error) {
	query := `SELECT config_key, config_value FROM sys_configs`
	rows, err := m.db.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var items []dto.ConfigItem
	for rows.Next() {
		var item dto.ConfigItem
		if err := rows.Scan(&item.Key, &item.Value); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, nil
}

func (m *mysqlRepo) SetConfig(ctx context.Context, key string, value string) error {
	query := `
		INSERT INTO sys_configs (config_key, config_value, created_at)
		VALUES (?, ?, ?)
		ON DUPLICATE KEY UPDATE config_value = ?, updated_at = ?
	`
	now := time.Now()
	_, err := m.db.ExecContext(ctx, query, key, value, now, value, now)
	return err
}
