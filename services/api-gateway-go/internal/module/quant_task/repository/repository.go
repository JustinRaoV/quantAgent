package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"sync"
	"time"

	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
	"quantagent/services/api-gateway-go/internal/pkg/cache"
)

var ErrTaskNotFound = errors.New("task not found")
var ErrTaskResultNotReady = errors.New("task result not ready")

type Repository interface {
	CreateTask(ctx context.Context, message dto.TaskMessage) error
	GetTaskStatus(ctx context.Context, taskID string) (dto.TaskStatusResponse, error)
	UpdateTaskStatus(ctx context.Context, taskID string, status dto.TaskStatusResponse) error
	SaveTaskResult(ctx context.Context, taskID string, result dto.TaskResultResponse) error
	GetTaskResult(ctx context.Context, taskID string) (dto.TaskResultResponse, error)
	ListTasks(ctx context.Context, userID string, limit int) (dto.ListTasksResponse, error)
	DeleteTask(ctx context.Context, userID, taskID string) error
}

type memoryRepo struct {
	cache     cache.Client
	mu        sync.RWMutex
	status    map[string]dto.TaskStatusResponse
	results   map[string]dto.TaskResultResponse
	userIndex map[string][]dto.TaskSummary // userID → ordered list (newest first)
}

// maxUserIndexSize caps per-user history to avoid unbounded memory growth.
const maxUserIndexSize = 100

func NewRepository(redisCache cache.Client, db *sql.DB) Repository {
	if db != nil {
		repo := &mysqlRepo{db: db}
		if err := repo.initSchema(context.Background()); err == nil {
			return repo
		}
		// Fall through to memory repo if schema init fails
	}
	return &memoryRepo{
		cache:     redisCache,
		status:    make(map[string]dto.TaskStatusResponse),
		results:   make(map[string]dto.TaskResultResponse),
		userIndex: make(map[string][]dto.TaskSummary),
	}
}

func (r *memoryRepo) CreateTask(ctx context.Context, message dto.TaskMessage) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	now := time.Now().Unix()
	status := dto.TaskStatusResponse{
		TaskID:    message.TaskID,
		Status:    "queued",
		Progress:  0,
		Stage:     "queued",
		Message:   "task accepted",
		UpdatedAt: now,
	}
	r.status[message.TaskID] = status

	// Seed the user index with a lightweight summary.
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
	summary := dto.TaskSummary{
		TaskID:    message.TaskID,
		UserID:    message.UserID,
		Status:    "queued",
		Progress:  0,
		PresetID:  message.PresetID,
		Symbol:    symbol,
		Interval:  message.Timeframe.Interval,
		Mode:      mode,
		CreatedAt: now,
		UpdatedAt: now,
	}
	r.addToUserIndex(message.UserID, summary)
	_ = r.persistUserIndex(ctx, message.UserID)

	return r.persistStatus(ctx, message.TaskID, status)
}

func (r *memoryRepo) GetTaskStatus(ctx context.Context, taskID string) (dto.TaskStatusResponse, error) {
	r.mu.RLock()
	status, ok := r.status[taskID]
	r.mu.RUnlock()
	if ok {
		return status, nil
	}

	loaded, err := r.loadStatus(ctx, taskID)
	if err == nil {
		r.mu.Lock()
		r.status[taskID] = loaded
		r.mu.Unlock()
		return loaded, nil
	}

	return dto.TaskStatusResponse{}, ErrTaskNotFound
}

func (r *memoryRepo) UpdateTaskStatus(ctx context.Context, taskID string, status dto.TaskStatusResponse) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	if _, ok := r.status[taskID]; !ok {
		if _, err := r.loadStatus(ctx, taskID); err != nil {
			return ErrTaskNotFound
		}
	}

	status.TaskID = taskID
	status.UpdatedAt = time.Now().Unix()
	r.status[taskID] = status
	return r.persistStatus(ctx, taskID, status)
}

func (r *memoryRepo) SaveTaskResult(ctx context.Context, taskID string, result dto.TaskResultResponse) error {
	r.mu.Lock()
	defer r.mu.Unlock()

	if _, ok := r.status[taskID]; !ok {
		if _, err := r.loadStatus(ctx, taskID); err != nil {
			return ErrTaskNotFound
		}
	}

	result.TaskID = taskID
	result.Status = "done"
	r.results[taskID] = result

	if err := r.persistResult(ctx, taskID, result); err != nil {
		return err
	}

	now := time.Now().Unix()
	status := r.status[taskID]
	status.Status = "done"
	status.Progress = 100
	status.Stage = "completed"
	status.Message = "task completed"
	status.UpdatedAt = now
	r.status[taskID] = status

	// Update the user-index summary with final result data.
	userID := r.findUserForTask(taskID)
	if userID != "" {
		idx := r.userIndex[userID]
		for i, s := range idx {
			if s.TaskID == taskID {
				idx[i].Status = "done"
				idx[i].Progress = 100
				idx[i].StrategyName = result.StrategyName
				idx[i].Symbol = result.Symbol
				idx[i].Interval = result.Interval
				idx[i].TotalReturn = result.Metrics.TotalReturnPct
				idx[i].UpdatedAt = now
				break
			}
		}
		r.userIndex[userID] = idx
		_ = r.persistUserIndex(context.Background(), userID)
	}

	return r.persistStatus(ctx, taskID, status)
}

func (r *memoryRepo) GetTaskResult(ctx context.Context, taskID string) (dto.TaskResultResponse, error) {
	r.mu.RLock()
	result, ok := r.results[taskID]
	r.mu.RUnlock()
	if ok {
		return result, nil
	}

	loaded, err := r.loadResult(ctx, taskID)
	if err == nil {
		r.mu.Lock()
		r.results[taskID] = loaded
		r.mu.Unlock()
		return loaded, nil
	}

	status, statusErr := r.GetTaskStatus(ctx, taskID)
	if statusErr != nil {
		return dto.TaskResultResponse{}, statusErr
	}
	if status.Status != "done" {
		return dto.TaskResultResponse{}, ErrTaskResultNotReady
	}
	return dto.TaskResultResponse{}, ErrTaskResultNotReady
}

func statusKey(taskID string) string {
	return fmt.Sprintf("quant_task:status:%s", taskID)
}

func resultKey(taskID string) string {
	return fmt.Sprintf("quant_task:result:%s", taskID)
}

func userIndexKey(userID string) string {
	return fmt.Sprintf("quant_task:user_index:%s", userID)
}

func (r *memoryRepo) persistStatus(ctx context.Context, taskID string, status dto.TaskStatusResponse) error {
	payload, err := json.Marshal(status)
	if err != nil {
		return err
	}
	return r.cache.Set(ctx, statusKey(taskID), string(payload), 2*time.Hour)
}

func (r *memoryRepo) persistResult(ctx context.Context, taskID string, result dto.TaskResultResponse) error {
	payload, err := json.Marshal(result)
	if err != nil {
		return err
	}
	return r.cache.Set(ctx, resultKey(taskID), string(payload), 24*time.Hour)
}

func (r *memoryRepo) loadStatus(ctx context.Context, taskID string) (dto.TaskStatusResponse, error) {
	payload, err := r.cache.Get(ctx, statusKey(taskID))
	if err != nil {
		return dto.TaskStatusResponse{}, err
	}
	var status dto.TaskStatusResponse
	if err := json.Unmarshal([]byte(payload), &status); err != nil {
		return dto.TaskStatusResponse{}, err
	}
	return status, nil
}

func (r *memoryRepo) loadResult(ctx context.Context, taskID string) (dto.TaskResultResponse, error) {
	payload, err := r.cache.Get(ctx, resultKey(taskID))
	if err != nil {
		return dto.TaskResultResponse{}, err
	}
	var result dto.TaskResultResponse
	if err := json.Unmarshal([]byte(payload), &result); err != nil {
		return dto.TaskResultResponse{}, err
	}
	return result, nil
}

// -----------------------------------------------------------------------
// Task list / user index
// -----------------------------------------------------------------------

// ListTasks returns up to limit tasks for userID, newest first.
func (r *memoryRepo) ListTasks(ctx context.Context, userID string, limit int) (dto.ListTasksResponse, error) {
	if limit <= 0 || limit > maxUserIndexSize {
		limit = 20
	}

	r.mu.Lock()
	if _, loaded := r.userIndex[userID]; !loaded {
		// try to warm from Redis
		_ = r.loadUserIndex(ctx, userID)
	}
	idx := r.userIndex[userID]
	r.mu.Unlock()

	// Enrich with live status so the list reflects in-progress tasks.
	r.mu.RLock()
	enriched := make([]dto.TaskSummary, 0, len(idx))
	for _, s := range idx {
		if live, ok := r.status[s.TaskID]; ok && s.Status != "done" && s.Status != "failed" {
			s.Status = live.Status
			s.Progress = live.Progress
		}
		enriched = append(enriched, s)
	}
	r.mu.RUnlock()

	total := len(enriched)
	if total > limit {
		enriched = enriched[:limit]
	}
	return dto.ListTasksResponse{Items: enriched, Total: total}, nil
}

// DeleteTask removes a task from the user's history index.
func (r *memoryRepo) DeleteTask(ctx context.Context, userID, taskID string) error {
	r.mu.Lock()
	idx, ok := r.userIndex[userID]
	if !ok {
		// Nothing in memory, try loading from Redis first
		_ = r.loadUserIndex(ctx, userID)
		idx = r.userIndex[userID]
	}

	newIdx := make([]dto.TaskSummary, 0, len(idx))
	removed := false
	for _, s := range idx {
		if s.TaskID == taskID {
			removed = true
			continue
		}
		newIdx = append(newIdx, s)
	}

	if removed {
		r.userIndex[userID] = newIdx
	}
	r.mu.Unlock()

	if !removed {
		return ErrTaskNotFound
	}

	return r.persistUserIndex(ctx, userID)
}

// addToUserIndex inserts a summary at the front of the user's task list.
// Must be called with r.mu held.
func (r *memoryRepo) addToUserIndex(userID string, s dto.TaskSummary) {
	idx := r.userIndex[userID]
	idx = append([]dto.TaskSummary{s}, idx...)
	if len(idx) > maxUserIndexSize {
		idx = idx[:maxUserIndexSize]
	}
	r.userIndex[userID] = idx
}

// findUserForTask scans the index for the owning userID (O(users * tasks) but
// bounded by maxUserIndexSize so acceptable).
func (r *memoryRepo) findUserForTask(taskID string) string {
	for uid, idx := range r.userIndex {
		for _, s := range idx {
			if s.TaskID == taskID {
				return uid
			}
		}
	}
	return ""
}

func (r *memoryRepo) persistUserIndex(ctx context.Context, userID string) error {
	idx := r.userIndex[userID]
	payload, err := json.Marshal(idx)
	if err != nil {
		return err
	}
	return r.cache.Set(ctx, userIndexKey(userID), string(payload), 48*time.Hour)
}

func (r *memoryRepo) loadUserIndex(ctx context.Context, userID string) error {
	payload, err := r.cache.Get(ctx, userIndexKey(userID))
	if err != nil {
		return err
	}
	var idx []dto.TaskSummary
	if err := json.Unmarshal([]byte(payload), &idx); err != nil {
		return err
	}
	// Sort newest-first in case the persisted order drifted.
	sort.Slice(idx, func(i, j int) bool { return idx[i].CreatedAt > idx[j].CreatedAt })
	r.userIndex[userID] = idx
	return nil
}
