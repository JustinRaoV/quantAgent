package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"time"

	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// mysqlRepo implements Repository backed by MySQL for durable persistence.
type mysqlRepo struct {
	db *sql.DB
}

const createTasksTable = `
CREATE TABLE IF NOT EXISTS tasks (
    task_id       VARCHAR(100) PRIMARY KEY,
    user_id       VARCHAR(100) NOT NULL,
    status        VARCHAR(20)  NOT NULL DEFAULT 'queued',
    progress      INT          NOT NULL DEFAULT 0,
    stage         VARCHAR(50)  NOT NULL DEFAULT 'queued',
    message       TEXT,
    preset_id     VARCHAR(100),
    strategy_name VARCHAR(200),
    symbol        VARCHAR(50),
    interval_val  VARCHAR(20),
    mode          VARCHAR(20)  NOT NULL DEFAULT 'single',
    total_return  DOUBLE       NOT NULL DEFAULT 0,
    result_json   MEDIUMTEXT,
    created_at    BIGINT       NOT NULL,
    updated_at    BIGINT       NOT NULL,
    INDEX idx_user_created (user_id, created_at DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;`

func (r *mysqlRepo) initSchema(ctx context.Context) error {
	_, err := r.db.ExecContext(ctx, createTasksTable)
	return err
}

func (r *mysqlRepo) CreateTask(ctx context.Context, message dto.TaskMessage) error {
	mode := "single"
	if message.ScreenerMode {
		mode = "screener"
	} else if message.BatchMode || len(message.Symbols) > 1 {
		mode = "batch"
	}
	symbol := ""
	if len(message.Symbols) > 0 {
		symbol = message.Symbols[0]
	}
	now := time.Now().Unix()
	_, err := r.db.ExecContext(ctx,
		`INSERT INTO tasks (task_id, user_id, status, progress, stage, message, preset_id, symbol, interval_val, mode, created_at, updated_at)
		 VALUES (?, ?, 'queued', 0, 'queued', 'task accepted', ?, ?, ?, ?, ?, ?)`,
		message.TaskID, message.UserID, message.PresetID, symbol, message.Timeframe.Interval, mode, now, now,
	)
	return err
}

func (r *mysqlRepo) GetTaskStatus(ctx context.Context, taskID string) (dto.TaskStatusResponse, error) {
	var s dto.TaskStatusResponse
	err := r.db.QueryRowContext(ctx,
		`SELECT task_id, status, progress, stage, message, updated_at FROM tasks WHERE task_id = ?`, taskID,
	).Scan(&s.TaskID, &s.Status, &s.Progress, &s.Stage, &s.Message, &s.UpdatedAt)
	if err == sql.ErrNoRows {
		return s, ErrTaskNotFound
	}
	return s, err
}

func (r *mysqlRepo) UpdateTaskStatus(ctx context.Context, taskID string, status dto.TaskStatusResponse) error {
	now := time.Now().Unix()
	res, err := r.db.ExecContext(ctx,
		`UPDATE tasks SET status = ?, progress = ?, stage = ?, message = ?, updated_at = ? WHERE task_id = ?`,
		status.Status, status.Progress, status.Stage, status.Message, now, taskID,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrTaskNotFound
	}
	return nil
}

func (r *mysqlRepo) SaveTaskResult(ctx context.Context, taskID string, result dto.TaskResultResponse) error {
	result.TaskID = taskID
	result.Status = "done"

	resultJSON, err := json.Marshal(result)
	if err != nil {
		return fmt.Errorf("marshal result: %w", err)
	}

	now := time.Now().Unix()
	_, err = r.db.ExecContext(ctx,
		`UPDATE tasks SET status = 'done', progress = 100, stage = 'completed', message = 'task completed',
		 strategy_name = ?, symbol = ?, interval_val = ?, total_return = ?, result_json = ?, updated_at = ?
		 WHERE task_id = ?`,
		result.StrategyName, result.Symbol, result.Interval, result.Metrics.TotalReturnPct,
		string(resultJSON), now, taskID,
	)
	return err
}

func (r *mysqlRepo) GetTaskResult(ctx context.Context, taskID string) (dto.TaskResultResponse, error) {
	var resultJSON sql.NullString
	var status string
	err := r.db.QueryRowContext(ctx,
		`SELECT status, result_json FROM tasks WHERE task_id = ?`, taskID,
	).Scan(&status, &resultJSON)
	if err == sql.ErrNoRows {
		return dto.TaskResultResponse{}, ErrTaskNotFound
	}
	if err != nil {
		return dto.TaskResultResponse{}, err
	}
	if status != "done" {
		return dto.TaskResultResponse{}, ErrTaskResultNotReady
	}
	if !resultJSON.Valid || resultJSON.String == "" {
		return dto.TaskResultResponse{}, ErrTaskResultNotReady
	}

	var result dto.TaskResultResponse
	if err := json.Unmarshal([]byte(resultJSON.String), &result); err != nil {
		return dto.TaskResultResponse{}, fmt.Errorf("unmarshal result: %w", err)
	}
	return result, nil
}

func (r *mysqlRepo) ListTasks(ctx context.Context, userID string, limit int) (dto.ListTasksResponse, error) {
	if limit <= 0 || limit > maxUserIndexSize {
		limit = 20
	}

	// Count total
	var total int
	err := r.db.QueryRowContext(ctx, `SELECT COUNT(*) FROM tasks WHERE user_id = ?`, userID).Scan(&total)
	if err != nil {
		return dto.ListTasksResponse{}, err
	}

	rows, err := r.db.QueryContext(ctx,
		`SELECT task_id, user_id, status, progress, COALESCE(strategy_name,''), COALESCE(preset_id,''),
		        COALESCE(symbol,''), COALESCE(interval_val,''), mode, total_return, created_at, updated_at
		 FROM tasks WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`, userID, limit,
	)
	if err != nil {
		return dto.ListTasksResponse{}, err
	}
	defer rows.Close()

	items := make([]dto.TaskSummary, 0, limit)
	for rows.Next() {
		var s dto.TaskSummary
		if err := rows.Scan(
			&s.TaskID, &s.UserID, &s.Status, &s.Progress, &s.StrategyName, &s.PresetID,
			&s.Symbol, &s.Interval, &s.Mode, &s.TotalReturn, &s.CreatedAt, &s.UpdatedAt,
		); err != nil {
			return dto.ListTasksResponse{}, err
		}
		items = append(items, s)
	}

	return dto.ListTasksResponse{Items: items, Total: total}, rows.Err()
}

func (r *mysqlRepo) DeleteTask(ctx context.Context, userID, taskID string) error {
	res, err := r.db.ExecContext(ctx,
		`DELETE FROM tasks WHERE task_id = ? AND user_id = ?`, taskID, userID,
	)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrTaskNotFound
	}
	return nil
}
