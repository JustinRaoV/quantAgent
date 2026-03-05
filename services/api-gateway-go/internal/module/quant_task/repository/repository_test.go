package repository

import (
	"context"
	"testing"

	"quantagent/services/api-gateway-go/internal/bootstrap"
	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

func TestCreateTaskThenGetStatus(t *testing.T) {
	repo := NewRepository(bootstrap.NewRedisCachePlaceholder(), nil)
	taskID := "qt_test_001"
	err := repo.CreateTask(context.Background(), dto.TaskMessage{TaskID: taskID})
	if err != nil {
		t.Fatalf("expected no error on create, got %v", err)
	}

	status, err := repo.GetTaskStatus(context.Background(), taskID)
	if err != nil {
		t.Fatalf("expected status after create, got error %v", err)
	}
	if status.Status != "queued" {
		t.Fatalf("expected queued status, got %s", status.Status)
	}
}

func TestGetTaskStatusMissingReturnsError(t *testing.T) {
	repo := NewRepository(bootstrap.NewRedisCachePlaceholder(), nil)
	_, err := repo.GetTaskStatus(context.Background(), "qt_missing")
	if err == nil {
		t.Fatal("expected error for missing task")
	}
}

func TestSaveAndGetTaskResult(t *testing.T) {
	repo := NewRepository(bootstrap.NewRedisCachePlaceholder(), nil)
	taskID := "qt_test_result_001"
	if err := repo.CreateTask(context.Background(), dto.TaskMessage{TaskID: taskID}); err != nil {
		t.Fatalf("create task failed: %v", err)
	}

	result := dto.TaskResultResponse{
		TaskID: taskID,
		Status: "done",
		Metrics: dto.PerformanceMetrics{
			TotalReturnPct: 12.34,
			TradeCount:     7,
		},
		EquityCurve: []dto.EquityPoint{{Time: 1739986500, Value: 1000000}},
	}
	if err := repo.SaveTaskResult(context.Background(), taskID, result); err != nil {
		t.Fatalf("save result failed: %v", err)
	}

	got, err := repo.GetTaskResult(context.Background(), taskID)
	if err != nil {
		t.Fatalf("get result failed: %v", err)
	}
	if got.Metrics.TradeCount != 7 {
		t.Fatalf("expected trade count 7, got %d", got.Metrics.TradeCount)
	}
	if len(got.EquityCurve) != 1 {
		t.Fatalf("expected equity points 1, got %d", len(got.EquityCurve))
	}
}
