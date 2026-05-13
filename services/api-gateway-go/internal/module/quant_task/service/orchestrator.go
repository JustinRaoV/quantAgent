package service

// orchestrator.go contains all async task lifecycle methods.
// It is called from service.go via goroutines launched in CreateTask.

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
	"quantagent/services/api-gateway-go/internal/module/quant_task/service/strategy"
	"quantagent/services/api-gateway-go/internal/pkg/ws"
)

// -----------------------------------------------------------------------
// Single-symbol backtest lifecycle
// -----------------------------------------------------------------------

func (s *service) runLifecycle(taskID string, req dto.CreateTaskRequest) {
	ctx := context.Background()

	// Phase 1: Resolve natural-language rule to a concrete preset ID via LLM.
	resolvedPreset := req.PresetID
	if strings.TrimSpace(req.NaturalLanguageRule) != "" {
		s.updateStatus(ctx, taskID, 15, "translate_strategy", "正在通过AI解析策略规则...")
		resolver := newAIStrategyResolver(s.configStore)
		presetID, msg := resolver.ResolvePreset(ctx, req.NaturalLanguageRule)
		if resolvedPreset == "" {
			resolvedPreset = presetID
		}
		s.updateStatus(ctx, taskID, 25, "translate_strategy", msg)
	} else {
		s.updateStatus(ctx, taskID, 15, "translate_strategy", "使用预设策略，跳过AI解析")
	}

	// Inject the resolved preset back so all downstream paths use it.
	req.PresetID = resolvedPreset

	switch {
	case req.ScreenerMode:
		s.runScreener(ctx, taskID, req)
	case req.BatchMode || len(req.Symbols) > 1:
		s.runBatchBacktest(ctx, taskID, req)
	default:
		s.runSingleBacktest(ctx, taskID, req)
	}
}

func (s *service) runSingleBacktest(ctx context.Context, taskID string, req dto.CreateTaskRequest) {
	if len(req.Symbols) == 0 {
		s.markFailed(ctx, taskID, "no symbol provided")
		return
	}

	s.updateStatus(ctx, taskID, 45, "load_market_data", "loading market data")

	candles, fallbackMsg, err := s.loadCandlesForBacktest(ctx, req.Symbols[0], req.Timeframe)
	if err != nil {
		s.markFailed(ctx, taskID, err.Error())
		return
	}
	if fallbackMsg != "" {
		s.updateStatus(ctx, taskID, 60, "load_market_data", fallbackMsg)
	}

	s.updateStatus(ctx, taskID, 75, "backtesting", "running strategy simulation")
	if s.stageSleep > 0 {
		time.Sleep(s.stageSleep)
	}

	presetID := coalescePreset(req.PresetID)
	result, err := strategy.RunBacktest(taskID, candles, req.BacktestParam, req.Params, presetID)
	if err != nil {
		s.markFailed(ctx, taskID, fmt.Sprintf("backtest failed: %v", err))
		return
	}
	result.Symbol = req.Symbols[0]
	result.Interval = req.Timeframe.Interval

	if err := s.repo.SaveTaskResult(ctx, taskID, result); err != nil {
		s.markFailed(ctx, taskID, fmt.Sprintf("save result failed: %v", err))
		return
	}
	s.updateStatus(ctx, taskID, 100, "completed", "backtest completed")
	_ = s.repo.UpdateTaskStatus(ctx, taskID, dto.TaskStatusResponse{Status: "done", Progress: 100, Stage: "completed", Message: "backtest completed"})
}

// -----------------------------------------------------------------------
// Screener (concurrent full-market scan)
// -----------------------------------------------------------------------

func (s *service) runScreener(ctx context.Context, taskID string, req dto.CreateTaskRequest) {
	s.updateStatus(ctx, taskID, 25, "load_symbols", "fetching market universe")

	targets, err := s.resolveTargets(ctx, req.Symbols, 5500)
	if err != nil {
		s.markFailed(ctx, taskID, fmt.Sprintf("failed to fetch universe: %v", err))
		return
	}

	s.updateStatus(ctx, taskID, 40, "screening", fmt.Sprintf("concurrently scanning %d symbols...", len(targets)))
	if s.stageSleep > 0 {
		time.Sleep(s.stageSleep)
	}

	presetID := coalescePreset(req.PresetID)
	matchesCh := make(chan dto.ScreenerMatch, len(targets))
	sem := make(chan struct{}, 50)

	for _, target := range targets {
		sem <- struct{}{}
		go func(sym marketDTO.StockSymbol) {
			defer func() { <-sem }()
			candles, err := s.marketData.ListKLines(ctx, marketDTO.GetKLinesRequest{
				Symbol:   sym.Symbol,
				Interval: req.Timeframe.Interval,
				Start:    req.Timeframe.Start,
				End:      req.Timeframe.End,
			})
			if err != nil || len(candles) < minBacktestCandles {
				return
			}
			result, err := strategy.RunBacktest(taskID, candles, req.BacktestParam, req.Params, presetID)
			if err != nil {
				return
			}
			if len(result.Trades) > 0 {
				last := result.Trades[len(result.Trades)-1]
				if last.Action == "buy" {
					matchesCh <- dto.ScreenerMatch{
						Symbol:   sym.Symbol,
						Name:     sym.Name,
						MatchDay: time.Unix(last.Time, 0).Format("2006-01-02"),
						Detail:   fmt.Sprintf("策略信号: %s", last.Reason),
					}
				}
			}
		}(target)
	}

	// Drain semaphore (wait for all goroutines).
	for i := 0; i < cap(sem); i++ {
		sem <- struct{}{}
	}
	close(matchesCh)

	var matchResults []dto.ScreenerMatch
	for m := range matchesCh {
		matchResults = append(matchResults, m)
	}

	finalResult := dto.TaskResultResponse{
		TaskID:          taskID,
		Status:          "done",
		Summary:         fmt.Sprintf("AI策略扫描完成，扫描: %d 只，命中: %d 只", len(targets), len(matchResults)),
		StrategyName:    req.NaturalLanguageRule,
		ScreenerMatches: matchResults,
	}
	if err := s.repo.SaveTaskResult(ctx, taskID, finalResult); err != nil {
		s.markFailed(ctx, taskID, fmt.Sprintf("save screener result failed: %v", err))
		return
	}
	_ = s.repo.UpdateTaskStatus(ctx, taskID, dto.TaskStatusResponse{Status: "done", Progress: 100, Stage: "completed", Message: "screener completed"})
}

// -----------------------------------------------------------------------
// Batch back-test (multiple symbols, single strategy)
// -----------------------------------------------------------------------

func (s *service) runBatchBacktest(ctx context.Context, taskID string, req dto.CreateTaskRequest) {
	const maxBatch = 120

	targets, err := s.resolveBatchTargets(ctx, req.Symbols)
	if err != nil {
		s.markFailed(ctx, taskID, fmt.Sprintf("load batch symbols failed: %v", err))
		return
	}
	if len(targets) == 0 {
		s.markFailed(ctx, taskID, "no symbols selected for batch backtest")
		return
	}
	if len(targets) > maxBatch {
		targets = targets[:maxBatch]
	}

	s.updateStatus(ctx, taskID, 30, "prepare_batch", fmt.Sprintf("batch backtest targets=%d", len(targets)))

	presetID := coalescePreset(req.PresetID)
	sem := make(chan struct{}, 8)
	resultsCh := make(chan dto.BatchResult, len(targets))
	var wg sync.WaitGroup

	for _, target := range targets {
		wg.Add(1)
		sem <- struct{}{}
		go func(sym marketDTO.StockSymbol) {
			defer wg.Done()
			defer func() { <-sem }()

			candles, _, loadErr := s.loadCandlesForBacktest(ctx, sym.Symbol, req.Timeframe)
			if loadErr != nil {
				return
			}
			res, backtestErr := strategy.RunBacktest(taskID, candles, req.BacktestParam, req.Params, presetID)
			if backtestErr != nil {
				return
			}
			resultsCh <- dto.BatchResult{
				Symbol:         sym.Symbol,
				Name:           sym.Name,
				TotalReturnPct: res.Metrics.TotalReturnPct,
				MaxDrawdownPct: res.Metrics.MaxDrawdownPct,
				SharpeRatio:    res.Metrics.SharpeRatio,
				WinRatePct:     res.Metrics.WinRatePct,
				TradeCount:     res.Metrics.TradeCount,
			}
		}(target)
	}

	wg.Wait()
	close(resultsCh)

	batchResults := make([]dto.BatchResult, 0, len(targets))
	for item := range resultsCh {
		batchResults = append(batchResults, item)
	}
	if len(batchResults) == 0 {
		s.markFailed(ctx, taskID, "batch backtest failed: no valid result generated")
		return
	}
	sort.Slice(batchResults, func(i, j int) bool {
		return batchResults[i].TotalReturnPct > batchResults[j].TotalReturnPct
	})

	finalResult := dto.TaskResultResponse{
		TaskID:       taskID,
		Status:       "done",
		Summary:      fmt.Sprintf("批量回测完成，总标的=%d，成功=%d", len(targets), len(batchResults)),
		StrategyName: req.StrategyText,
		BatchResults: batchResults,
	}
	if err := s.repo.SaveTaskResult(ctx, taskID, finalResult); err != nil {
		s.markFailed(ctx, taskID, fmt.Sprintf("save batch result failed: %v", err))
		return
	}
	_ = s.repo.UpdateTaskStatus(ctx, taskID, dto.TaskStatusResponse{Status: "done", Progress: 100, Stage: "completed", Message: "batch backtest completed"})
}

// -----------------------------------------------------------------------
// Helpers
// -----------------------------------------------------------------------

// updateStatus is a convenience wrapper over repo.UpdateTaskStatus.
// It also broadcasts the status update via WebSocket if hub is available.
func (s *service) updateStatus(ctx context.Context, taskID string, progress int, stage, message string) {
	statusUpdate := dto.TaskStatusResponse{
		Status:   "running",
		Progress: progress,
		Stage:    stage,
		Message:  message,
	}
	_ = s.repo.UpdateTaskStatus(ctx, taskID, statusUpdate)

	// Broadcast via WebSocket for real-time frontend updates
	if s.hub != nil {
		s.hub.Broadcast(ws.Message{
			Type:   ws.MessageTypeQuantProgress,
			Topic:  "task." + taskID,
			TaskID: taskID,
			TS:     time.Now().Unix(),
			Data:   statusUpdate,
		})
	}
}

// markFailed persists a terminal failure status and broadcasts it.
func (s *service) markFailed(ctx context.Context, taskID string, message string) {
	statusUpdate := dto.TaskStatusResponse{
		Status:   "failed",
		Progress: 100,
		Stage:    "failed",
		Message:  message,
	}
	_ = s.repo.UpdateTaskStatus(ctx, taskID, statusUpdate)

	if s.hub != nil {
		s.hub.Broadcast(ws.Message{
			Type:   ws.MessageTypeQuantProgress,
			Topic:  "task." + taskID,
			TaskID: taskID,
			TS:     time.Now().Unix(),
			Data:   statusUpdate,
		})
	}
}

// loadCandlesForBacktest fetches K-lines and falls back to an unbounded
// request when the date-bounded result has too few candles.
func (s *service) loadCandlesForBacktest(ctx context.Context, symbol string, timeframe dto.Timeframe) ([]marketDTO.KLineData, string, error) {
	candles, err := s.marketData.ListKLines(ctx, marketDTO.GetKLinesRequest{
		Symbol:   symbol,
		Interval: timeframe.Interval,
		Start:    timeframe.Start,
		End:      timeframe.End,
	})
	if err != nil {
		return nil, "", fmt.Errorf("market data load failed: %w", err)
	}
	if len(candles) >= minBacktestCandles {
		return candles, "", nil
	}

	hasBounds := strings.TrimSpace(timeframe.Start) != "" || strings.TrimSpace(timeframe.End) != ""
	if !hasBounds {
		return nil, "", fmt.Errorf("insufficient market data: got %d candles, need >=%d", len(candles), minBacktestCandles)
	}

	fallback, fallbackErr := s.marketData.ListKLines(ctx, marketDTO.GetKLinesRequest{
		Symbol:   symbol,
		Interval: timeframe.Interval,
	})
	if fallbackErr != nil {
		return nil, "", fmt.Errorf("market data fallback load failed: %w", fallbackErr)
	}
	if len(fallback) < minBacktestCandles {
		return nil, "", fmt.Errorf("insufficient market data: range=%d, fallback=%d, need >=%d",
			len(candles), len(fallback), minBacktestCandles)
	}
	return fallback, "selected range too short — using latest available window", nil
}

// resolveTargets expands "ALL" into the full symbol universe.
func (s *service) resolveTargets(ctx context.Context, symbols []string, limit int) ([]marketDTO.StockSymbol, error) {
	if len(symbols) == 1 && strings.EqualFold(strings.TrimSpace(symbols[0]), "ALL") {
		return s.marketData.ListSymbols(ctx, marketDTO.ListSymbolsRequest{Limit: limit})
	}
	out := make([]marketDTO.StockSymbol, 0, len(symbols))
	for _, sym := range symbols {
		n := strings.ToUpper(strings.TrimSpace(sym))
		if n != "" {
			out = append(out, marketDTO.StockSymbol{Symbol: n, Name: n})
		}
	}
	return out, nil
}

// resolveBatchTargets is like resolveTargets but deduplicates.
func (s *service) resolveBatchTargets(ctx context.Context, symbols []string) ([]marketDTO.StockSymbol, error) {
	if len(symbols) == 1 && strings.EqualFold(strings.TrimSpace(symbols[0]), "ALL") {
		return s.marketData.ListSymbols(ctx, marketDTO.ListSymbolsRequest{Limit: 120})
	}
	seen := make(map[string]struct{}, len(symbols))
	out := make([]marketDTO.StockSymbol, 0, len(symbols))
	for _, sym := range symbols {
		n := strings.ToUpper(strings.TrimSpace(sym))
		if n == "" {
			continue
		}
		if _, dup := seen[n]; dup {
			continue
		}
		seen[n] = struct{}{}
		out = append(out, marketDTO.StockSymbol{Symbol: n, Name: n})
	}
	return out, nil
}

// coalescePreset returns a sensible default when presetID is empty.
func coalescePreset(id string) string {
	if id == "" {
		return "ma_crossover"
	}
	return id
}
