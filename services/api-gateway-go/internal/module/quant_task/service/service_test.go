package service

import (
	"context"
	"math"
	"sync"
	"testing"
	"time"

	"quantagent/services/api-gateway-go/internal/bootstrap"
	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
	"quantagent/services/api-gateway-go/internal/module/quant_task/repository"
	"quantagent/services/api-gateway-go/internal/pkg/mq"
)

type fakeMarketDataSource struct{}

func (f *fakeMarketDataSource) ListKLines(_ context.Context, _ marketDTO.GetKLinesRequest) ([]marketDTO.KLineData, error) {
	items := make([]marketDTO.KLineData, 0, 260)
	base := 100.0
	for i := 0; i < 260; i++ {
		wave := math.Sin(float64(i) / 9.0)
		trend := float64(i) * 0.15
		close := base + trend + wave
		items = append(items, marketDTO.KLineData{
			Time:   1700000000 + int64(i*86400),
			Open:   close - 0.8,
			High:   close + 1.2,
			Low:    close - 1.5,
			Close:  close,
			Volume: 100000 + float64(i*120),
		})
	}
	return items, nil
}

func (f *fakeMarketDataSource) ListSymbols(_ context.Context, _ marketDTO.ListSymbolsRequest) ([]marketDTO.StockSymbol, error) {
	return []marketDTO.StockSymbol{{Symbol: "600519.SH", Name: "贵州茅台"}}, nil
}

type fallbackMarketDataSource struct {
	mu    sync.Mutex
	calls []marketDTO.GetKLinesRequest
}

func (f *fallbackMarketDataSource) ListKLines(_ context.Context, req marketDTO.GetKLinesRequest) ([]marketDTO.KLineData, error) {
	f.mu.Lock()
	f.calls = append(f.calls, req)
	f.mu.Unlock()

	if req.Start != "" || req.End != "" {
		return buildCandles(20), nil
	}
	return buildCandles(180), nil
}

func (f *fallbackMarketDataSource) ListSymbols(_ context.Context, _ marketDTO.ListSymbolsRequest) ([]marketDTO.StockSymbol, error) {
	return []marketDTO.StockSymbol{{Symbol: "600519.SH", Name: "贵州茅台"}}, nil
}

func (f *fallbackMarketDataSource) callSnapshot() []marketDTO.GetKLinesRequest {
	f.mu.Lock()
	defer f.mu.Unlock()
	out := make([]marketDTO.GetKLinesRequest, len(f.calls))
	copy(out, f.calls)
	return out
}

func buildCandles(size int) []marketDTO.KLineData {
	items := make([]marketDTO.KLineData, 0, size)
	base := 100.0
	for i := 0; i < size; i++ {
		wave := math.Sin(float64(i) / 9.0)
		trend := float64(i) * 0.12
		close := base + trend + wave
		items = append(items, marketDTO.KLineData{
			Time:   1700000000 + int64(i*86400),
			Open:   close - 0.8,
			High:   close + 1.2,
			Low:    close - 1.5,
			Close:  close,
			Volume: 100000 + float64(i*120),
		})
	}
	return items
}

type batchMarketDataSource struct {
	symbols []marketDTO.StockSymbol
}

func (b *batchMarketDataSource) ListKLines(_ context.Context, req marketDTO.GetKLinesRequest) ([]marketDTO.KLineData, error) {
	items := buildCandles(180)
	// Add deterministic symbol-level drift so results are not identical.
	switch req.Symbol {
	case "600519.SH":
		for i := range items {
			items[i].Close *= 1.02
			items[i].Open *= 1.02
			items[i].High *= 1.02
			items[i].Low *= 1.02
		}
	case "000001.SZ":
		for i := range items {
			items[i].Close *= 0.98
			items[i].Open *= 0.98
			items[i].High *= 0.98
			items[i].Low *= 0.98
		}
	}
	return items, nil
}

func (b *batchMarketDataSource) ListSymbols(_ context.Context, _ marketDTO.ListSymbolsRequest) ([]marketDTO.StockSymbol, error) {
	if len(b.symbols) > 0 {
		return b.symbols, nil
	}
	return []marketDTO.StockSymbol{
		{Symbol: "600519.SH", Name: "贵州茅台"},
		{Symbol: "000001.SZ", Name: "平安银行"},
		{Symbol: "300750.SZ", Name: "宁德时代"},
	}, nil
}

func TestCreateTaskSchedulesLifecycleProgressAndResult(t *testing.T) {
	repo := repository.NewRepository(bootstrap.NewRedisCachePlaceholder(), nil)
	svc := NewService(repo, mq.NewNoopProducer(), &fakeMarketDataSource{}, nil)

	resp, err := svc.CreateTask(context.Background(), dto.CreateTaskRequest{
		UserID:       "u_1",
		StrategyText: "ma crossover",
		Symbols:      []string{"600519.SH"},
		Timeframe: dto.Timeframe{
			Start:    "2020-01-01",
			End:      "2020-12-31",
			Interval: "1d",
		},
		BacktestParam: dto.BacktestParams{
			InitialCash:    1000000,
			CommissionRate: 0.0003,
			SlippageBP:     2,
		},
	})
	if err != nil {
		t.Fatalf("expected no error creating task, got %v", err)
	}

	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		status, statusErr := svc.GetTaskStatus(context.Background(), resp.TaskID)
		if statusErr != nil {
			t.Fatalf("expected status without error, got %v", statusErr)
		}
		if status.Status == "done" && status.Progress == 100 {
			result, resultErr := svc.GetTaskResult(context.Background(), resp.TaskID)
			if resultErr != nil {
				t.Fatalf("expected task result, got %v", resultErr)
			}
			if len(result.EquityCurve) < 100 {
				t.Fatalf("expected enough equity curve points, got %d", len(result.EquityCurve))
			}
			if len(result.BenchmarkCurve) != len(result.EquityCurve) {
				t.Fatalf("benchmark curve size mismatch, equity=%d benchmark=%d", len(result.EquityCurve), len(result.BenchmarkCurve))
			}
			if math.IsNaN(result.Metrics.TotalReturnPct) || math.IsInf(result.Metrics.TotalReturnPct, 0) {
				t.Fatalf("invalid total return metric: %.4f", result.Metrics.TotalReturnPct)
			}
			return
		}
		time.Sleep(250 * time.Millisecond)
	}

	t.Fatal("expected task to complete with result within 8s")
}

func TestCreateTaskFallsBackToUnboundedMarketDataWhenRangeTooShort(t *testing.T) {
	repo := repository.NewRepository(bootstrap.NewRedisCachePlaceholder(), nil)
	md := &fallbackMarketDataSource{}
	svc := NewService(repo, mq.NewNoopProducer(), md, nil)

	resp, err := svc.CreateTask(context.Background(), dto.CreateTaskRequest{
		UserID:       "u_1",
		StrategyText: "ma crossover",
		Symbols:      []string{"600519.SH"},
		Timeframe: dto.Timeframe{
			Start:    "2026-01-01",
			End:      "2026-02-01",
			Interval: "1d",
		},
		BacktestParam: dto.BacktestParams{
			InitialCash:    1000000,
			CommissionRate: 0.0003,
			SlippageBP:     2,
		},
	})
	if err != nil {
		t.Fatalf("expected no error creating task, got %v", err)
	}

	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		status, statusErr := svc.GetTaskStatus(context.Background(), resp.TaskID)
		if statusErr != nil {
			t.Fatalf("expected status without error, got %v", statusErr)
		}
		if status.Status == "done" {
			calls := md.callSnapshot()
			if len(calls) < 2 {
				t.Fatalf("expected fallback to trigger second market data request, calls=%d", len(calls))
			}
			if calls[0].Start == "" || calls[0].End == "" {
				t.Fatalf("expected first call to use bounded range, got %+v", calls[0])
			}
			if calls[1].Start != "" || calls[1].End != "" {
				t.Fatalf("expected second call to be unbounded fallback, got %+v", calls[1])
			}
			return
		}
		if status.Status == "failed" {
			t.Fatalf("expected task to succeed after fallback, got failed: %s", status.Message)
		}
		time.Sleep(250 * time.Millisecond)
	}

	t.Fatal("expected task to complete within 8s")
}

func TestCreateTaskBatchModeProducesBatchResults(t *testing.T) {
	repo := repository.NewRepository(bootstrap.NewRedisCachePlaceholder(), nil)
	md := &batchMarketDataSource{}
	svc := NewService(repo, mq.NewNoopProducer(), md, nil)

	resp, err := svc.CreateTask(context.Background(), dto.CreateTaskRequest{
		UserID:       "u_1",
		StrategyText: "ma crossover batch",
		PresetID:     "ma_crossover",
		Symbols:      []string{"600519.SH", "000001.SZ", "300750.SZ"},
		Timeframe: dto.Timeframe{
			Start:    "2024-01-01",
			End:      "2026-02-01",
			Interval: "1d",
		},
		BacktestParam: dto.BacktestParams{
			InitialCash:    1000000,
			CommissionRate: 0.0003,
			SlippageBP:     2,
		},
		BatchMode: true,
	})
	if err != nil {
		t.Fatalf("expected no error creating batch task, got %v", err)
	}

	deadline := time.Now().Add(8 * time.Second)
	for time.Now().Before(deadline) {
		status, statusErr := svc.GetTaskStatus(context.Background(), resp.TaskID)
		if statusErr != nil {
			t.Fatalf("expected status without error, got %v", statusErr)
		}
		if status.Status == "done" {
			result, resultErr := svc.GetTaskResult(context.Background(), resp.TaskID)
			if resultErr != nil {
				t.Fatalf("expected result without error, got %v", resultErr)
			}
			if len(result.BatchResults) != 3 {
				t.Fatalf("expected 3 batch results, got %d", len(result.BatchResults))
			}
			for _, item := range result.BatchResults {
				if item.Symbol == "" {
					t.Fatalf("batch result symbol should not be empty: %+v", item)
				}
			}
			return
		}
		if status.Status == "failed" {
			t.Fatalf("expected batch task success, got failed: %s", status.Message)
		}
		time.Sleep(250 * time.Millisecond)
	}

	t.Fatal("expected batch task to complete within 8s")
}
