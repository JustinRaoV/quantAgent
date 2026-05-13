// Package service provides the quant_task business layer.
//
// File layout:
//
//	service.go      — Service interface, struct, constructor, and public API methods
//	orchestrator.go — Async lifecycle methods (runLifecycle, runSingleBacktest, runScreener, …)
//	backtest.go     — Thin shim that delegates to the strategy/ sub-package
//	strategy/       — Back-testing engine and individual strategy implementations
package service

import (
	"context"
	"encoding/json"
	"fmt"
	"sync"
	"time"

	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
	"quantagent/services/api-gateway-go/internal/module/quant_task/repository"
	"quantagent/services/api-gateway-go/internal/module/quant_task/service/strategy"
	"quantagent/services/api-gateway-go/internal/pkg/mq"
	"quantagent/services/api-gateway-go/internal/pkg/ws"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"

	"github.com/google/uuid"
)

// MarketDataSource is the data-access interface expected by this service.
type MarketDataSource interface {
	ListKLines(ctx context.Context, req marketDTO.GetKLinesRequest) ([]marketDTO.KLineData, error)
	ListSymbols(ctx context.Context, req marketDTO.ListSymbolsRequest) ([]marketDTO.StockSymbol, error)
}

// Service exposes the public API of the quant_task domain.
type Service interface {
	CreateTask(ctx context.Context, req dto.CreateTaskRequest) (dto.CreateTaskResponse, error)
	GetTaskStatus(ctx context.Context, taskID string) (dto.TaskStatusResponse, error)
	GetTaskResult(ctx context.Context, taskID string) (dto.TaskResultResponse, error)
	CompareTasks(ctx context.Context, taskIDs []string) (dto.CompareTasksResponse, error)
	ListPresetStrategies() dto.ListPresetsResponse
	ListTasks(ctx context.Context, userID string, limit int) (dto.ListTasksResponse, error)
	DeleteTask(ctx context.Context, userID, taskID string) error
}

type service struct {
	repo             repository.Repository
	producer         mq.Producer
	marketData       MarketDataSource
	hub              *ws.Hub // nil-safe; broadcasts progress when non-nil
	configStore      configReader
	topic            string
	stageSleep       time.Duration
	locationShanghai *time.Location
}

// minBacktestCandles is the minimum candle count needed for any back-test run.
const minBacktestCandles = 40

// NewService constructs a ready-to-use Service.
// cfgStore may be nil; if so, the AI strategy resolver falls back to the default preset.
// hub may be nil; if non-nil, task progress is broadcast via WebSocket.
func NewService(repo repository.Repository, producer mq.Producer, marketData MarketDataSource, hub *ws.Hub, cfgStore ...configReader) Service {
	loc, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		loc = time.FixedZone("CST", 8*3600)
	}
	var cfg configReader
	if len(cfgStore) > 0 {
		cfg = cfgStore[0]
	}
	return &service{
		repo:             repo,
		producer:         producer,
		marketData:       marketData,
		hub:              hub,
		configStore:      cfg,
		topic:            "quant_task.submit",
		stageSleep:       1200 * time.Millisecond,
		locationShanghai: loc,
	}
}

// CreateTask persists a new task and launches its lifecycle in the background.
func (s *service) CreateTask(ctx context.Context, req dto.CreateTaskRequest) (dto.CreateTaskResponse, error) {
	taskID := fmt.Sprintf("qt_%s_%s", time.Now().Format("20060102_150405"), uuid.NewString()[:8])
	message := dto.TaskMessage{
		TaskID:              taskID,
		UserID:              req.UserID,
		StrategyText:        req.StrategyText,
		PresetID:            req.PresetID,
		Symbols:             req.Symbols,
		Timeframe:           req.Timeframe,
		BacktestParam:       req.BacktestParam,
		Notify:              dto.Notify{ProgressChannel: fmt.Sprintf("quant_task.progress.%s", taskID)},
		TraceID:             uuid.NewString(),
		CreatedAt:           time.Now().In(s.locationShanghai).Format(time.RFC3339),
		ScreenerMode:        req.ScreenerMode,
		BatchMode:           req.BatchMode,
		NaturalLanguageRule: req.NaturalLanguageRule,
		Params:              req.Params,
	}

	payload, err := json.Marshal(message)
	if err != nil {
		return dto.CreateTaskResponse{}, err
	}
	if err := s.producer.PublishTask(ctx, s.topic, payload); err != nil {
		return dto.CreateTaskResponse{}, err
	}
	if err := s.repo.CreateTask(ctx, message); err != nil {
		return dto.CreateTaskResponse{}, err
	}

	go s.runLifecycle(taskID, req)

	return dto.CreateTaskResponse{TaskID: taskID, Status: "queued"}, nil
}

// GetTaskStatus retrieves the current execution status of a task.
func (s *service) GetTaskStatus(ctx context.Context, taskID string) (dto.TaskStatusResponse, error) {
	status, err := s.repo.GetTaskStatus(ctx, taskID)
	if err != nil {
		return dto.TaskStatusResponse{}, err
	}
	status.TaskID = taskID
	return status, nil
}

// GetTaskResult retrieves the final result of a completed task.
func (s *service) GetTaskResult(ctx context.Context, taskID string) (dto.TaskResultResponse, error) {
	return s.repo.GetTaskResult(ctx, taskID)
}

// ListPresetStrategies returns the static catalogue of built-in strategies.
func (s *service) ListPresetStrategies() dto.ListPresetsResponse {
	metas := strategy.List()
	items := make([]dto.PresetStrategy, len(metas))
	for i, m := range metas {
		items[i] = dto.PresetStrategy{
			ID:          m.ID,
			Name:        m.DisplayName,
			Description: m.Description,
			Category:    m.Category,
			Parameters:  paramSpecsToWire(m.Params),
		}
	}
	return dto.ListPresetsResponse{Items: items}
}

// paramSpecsToWire converts the registry's typed param specs into the loose
// map shape the existing dto.PresetStrategy.Parameters field expects.
// ParamSpec's json tags (value/label/min/max) are designed to round-trip
// to identical wire format.
func paramSpecsToWire(specs map[string]strategy.ParamSpec) map[string]interface{} {
	if len(specs) == 0 {
		return nil
	}
	out := make(map[string]interface{}, len(specs))
	for name, spec := range specs {
		entry := map[string]interface{}{
			"value": spec.Default,
			"label": spec.Label,
		}
		if spec.Min != nil {
			entry["min"] = spec.Min
		}
		if spec.Max != nil {
			entry["max"] = spec.Max
		}
		out[name] = entry
	}
	return out
}

// ListTasks returns recent tasks for the given user, newest first.
func (s *service) ListTasks(ctx context.Context, userID string, limit int) (dto.ListTasksResponse, error) {
	return s.repo.ListTasks(ctx, userID, limit)
}

// DeleteTask removes a task from the user's history index.
func (s *service) DeleteTask(ctx context.Context, userID, taskID string) error {
	return s.repo.DeleteTask(ctx, userID, taskID)
}

// CompareTasks fetches results for multiple tasks concurrently for side-by-side comparison.
func (s *service) CompareTasks(ctx context.Context, taskIDs []string) (dto.CompareTasksResponse, error) {
	if len(taskIDs) == 0 {
		return dto.CompareTasksResponse{}, fmt.Errorf("no task IDs provided")
	}
	if len(taskIDs) > 10 {
		taskIDs = taskIDs[:10] // cap at 10
	}

	type resultItem struct {
		idx    int
		result dto.TaskResultResponse
		err    error
	}

	ch := make(chan resultItem, len(taskIDs))
	var wg sync.WaitGroup
	for i, id := range taskIDs {
		wg.Add(1)
		go func(idx int, taskID string) {
			defer wg.Done()
			r, err := s.repo.GetTaskResult(ctx, taskID)
			ch <- resultItem{idx: idx, result: r, err: err}
		}(i, id)
	}
	wg.Wait()
	close(ch)

	results := make([]dto.TaskResultResponse, 0, len(taskIDs))
	for item := range ch {
		if item.err == nil {
			results = append(results, item.result)
		}
	}

	return dto.CompareTasksResponse{Results: results}, nil
}
