package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"quantagent/services/api-gateway-go/internal/module/strategy_template/dto"
)

var ErrTemplateNotFound = errors.New("strategy template not found")

// Repository provides CRUD access for strategy templates.
type Repository interface {
	Save(ctx context.Context, t dto.StrategyTemplate) error
	List(ctx context.Context, userID string, limit int) (dto.ListTemplatesResponse, error)
	Delete(ctx context.Context, userID, templateID string) error
}

// NewRepository returns a MySQL-backed repository, or a no-op when db is nil.
func NewRepository(db *sql.DB) Repository {
	if db != nil {
		r := &mysqlRepo{db: db}
		_ = r.initSchema(context.Background())
		return r
	}
	return &noopRepo{}
}

// --------------- MySQL Implementation ---------------

type mysqlRepo struct {
	db *sql.DB
}

const createTemplatesTable = `
CREATE TABLE IF NOT EXISTS strategy_templates (
    id          VARCHAR(100) PRIMARY KEY,
    user_id     VARCHAR(100) NOT NULL,
    name        VARCHAR(200) NOT NULL,
    preset_id   VARCHAR(100),
    strategy_text TEXT,
    symbols_json TEXT,
    interval_val VARCHAR(20),
    params_json  TEXT,
    created_at  BIGINT NOT NULL,
    updated_at  BIGINT NOT NULL,
    INDEX idx_user_templates (user_id, updated_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`

func (r *mysqlRepo) initSchema(ctx context.Context) error {
	_, err := r.db.ExecContext(ctx, createTemplatesTable)
	return err
}

func (r *mysqlRepo) Save(ctx context.Context, t dto.StrategyTemplate) error {
	symbolsJSON, _ := json.Marshal(t.Symbols)
	paramsJSON, _ := json.Marshal(t.Params)
	now := time.Now().Unix()

	_, err := r.db.ExecContext(ctx,
		`INSERT INTO strategy_templates (id, user_id, name, preset_id, strategy_text, symbols_json, interval_val, params_json, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		 ON DUPLICATE KEY UPDATE name = VALUES(name), preset_id = VALUES(preset_id), strategy_text = VALUES(strategy_text),
		 symbols_json = VALUES(symbols_json), interval_val = VALUES(interval_val), params_json = VALUES(params_json), updated_at = VALUES(updated_at)`,
		t.ID, t.UserID, t.Name, t.PresetID, t.StrategyText,
		string(symbolsJSON), t.Interval, string(paramsJSON), now, now,
	)
	return err
}

func (r *mysqlRepo) List(ctx context.Context, userID string, limit int) (dto.ListTemplatesResponse, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}

	var total int
	if err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM strategy_templates WHERE user_id = ?`, userID).Scan(&total); err != nil {
		return dto.ListTemplatesResponse{}, err
	}

	rows, err := r.db.QueryContext(ctx,
		`SELECT id, user_id, name, COALESCE(preset_id,''), COALESCE(strategy_text,''),
		        COALESCE(symbols_json,'[]'), COALESCE(interval_val,''), COALESCE(params_json,'{}'),
		        created_at, updated_at
		 FROM strategy_templates WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?`, userID, limit,
	)
	if err != nil {
		return dto.ListTemplatesResponse{}, err
	}
	defer rows.Close()

	items := make([]dto.StrategyTemplate, 0, limit)
	for rows.Next() {
		var t dto.StrategyTemplate
		var symbolsJSON, paramsJSON string
		if err := rows.Scan(&t.ID, &t.UserID, &t.Name, &t.PresetID, &t.StrategyText,
			&symbolsJSON, &t.Interval, &paramsJSON, &t.CreatedAt, &t.UpdatedAt); err != nil {
			return dto.ListTemplatesResponse{}, err
		}
		_ = json.Unmarshal([]byte(symbolsJSON), &t.Symbols)
		_ = json.Unmarshal([]byte(paramsJSON), &t.Params)
		items = append(items, t)
	}

	return dto.ListTemplatesResponse{Items: items, Total: total}, rows.Err()
}

func (r *mysqlRepo) Delete(ctx context.Context, userID, templateID string) error {
	res, err := r.db.ExecContext(ctx,
		`DELETE FROM strategy_templates WHERE id = ? AND user_id = ?`, templateID, userID,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrTemplateNotFound
	}
	return nil
}

// --------------- No-op fallback (when MySQL disabled) ---------------

type noopRepo struct{}

func (r *noopRepo) Save(context.Context, dto.StrategyTemplate) error {
	return fmt.Errorf("strategy templates require MySQL to be enabled")
}

func (r *noopRepo) List(context.Context, string, int) (dto.ListTemplatesResponse, error) {
	return dto.ListTemplatesResponse{}, nil
}

func (r *noopRepo) Delete(context.Context, string, string) error {
	return fmt.Errorf("strategy templates require MySQL to be enabled")
}
