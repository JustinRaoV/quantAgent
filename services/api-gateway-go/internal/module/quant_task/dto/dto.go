package dto

import (
	"fmt"
	"time"
)

type Timeframe struct {
	Start    string `json:"start"`
	End      string `json:"end"`
	Interval string `json:"interval"`
}

type BacktestParams struct {
	InitialCash    float64 `json:"initial_cash"`
	CommissionRate float64 `json:"commission_rate"`
	SlippageBP     int     `json:"slippage_bp"`
	TakeProfitPct  float64 `json:"take_profit_pct"`
	StopLossPct    float64 `json:"stop_loss_pct"`
	MaxPositionPct float64 `json:"max_position_pct"`
}

type Notify struct {
	ProgressChannel string `json:"progress_channel"`
}

type CreateTaskRequest struct {
	UserID              string                 `json:"user_id"` // set by server from JWT
	StrategyText        string                 `json:"strategy_text" binding:"required"`
	PresetID            string                 `json:"preset_id"`
	Symbols             []string               `json:"symbols" binding:"required"`
	Timeframe           Timeframe              `json:"timeframe" binding:"required"`
	BacktestParam       BacktestParams         `json:"backtest_params" binding:"required"`
	ScreenerMode        bool                   `json:"screener_mode"`
	BatchMode           bool                   `json:"batch_mode"`
	NaturalLanguageRule string                 `json:"natural_language_rule"`
	Params              map[string]interface{} `json:"params,omitempty"`
}

// Validate performs production-grade input validation on CreateTaskRequest.
func (r *CreateTaskRequest) Validate() error {
	// Symbol limits
	if !r.ScreenerMode && len(r.Symbols) == 0 {
		return fmt.Errorf("symbols: at least 1 symbol required (or enable screener_mode)")
	}
	if len(r.Symbols) > 50 {
		return fmt.Errorf("symbols: max 50 symbols per task, got %d", len(r.Symbols))
	}
	for _, s := range r.Symbols {
		if len(s) < 3 || len(s) > 20 {
			return fmt.Errorf("symbols: invalid symbol '%s' (expected 3-20 chars)", s)
		}
	}

	// Timeframe validation
	validIntervals := map[string]bool{"1m": true, "5m": true, "15m": true, "30m": true, "1h": true, "1d": true, "1w": true}
	if r.Timeframe.Interval != "" && !validIntervals[r.Timeframe.Interval] {
		return fmt.Errorf("timeframe.interval: unsupported interval '%s'", r.Timeframe.Interval)
	}
	if r.Timeframe.Start != "" {
		if _, err := time.Parse("2006-01-02", r.Timeframe.Start); err != nil {
			return fmt.Errorf("timeframe.start: invalid date format, expected YYYY-MM-DD")
		}
	}
	if r.Timeframe.End != "" {
		if _, err := time.Parse("2006-01-02", r.Timeframe.End); err != nil {
			return fmt.Errorf("timeframe.end: invalid date format, expected YYYY-MM-DD")
		}
	}
	if r.Timeframe.Start != "" && r.Timeframe.End != "" {
		start, _ := time.Parse("2006-01-02", r.Timeframe.Start)
		end, _ := time.Parse("2006-01-02", r.Timeframe.End)
		if !end.After(start) {
			return fmt.Errorf("timeframe: end date must be after start date")
		}
	}

	// Backtest parameter bounds
	if r.BacktestParam.InitialCash < 1000 || r.BacktestParam.InitialCash > 100_000_000 {
		return fmt.Errorf("initial_cash: must be between 1,000 and 100,000,000")
	}
	if r.BacktestParam.CommissionRate < 0 || r.BacktestParam.CommissionRate > 0.01 {
		return fmt.Errorf("commission_rate: must be between 0 and 0.01 (1%%)")
	}
	if r.BacktestParam.SlippageBP < 0 || r.BacktestParam.SlippageBP > 100 {
		return fmt.Errorf("slippage_bp: must be between 0 and 100 basis points")
	}
	if r.BacktestParam.TakeProfitPct < 0 || r.BacktestParam.TakeProfitPct > 100 {
		return fmt.Errorf("take_profit_pct: must be between 0 and 100")
	}
	if r.BacktestParam.StopLossPct < 0 || r.BacktestParam.StopLossPct > 100 {
		return fmt.Errorf("stop_loss_pct: must be between 0 and 100")
	}
	if r.BacktestParam.MaxPositionPct < 0 || r.BacktestParam.MaxPositionPct > 100 {
		return fmt.Errorf("max_position_pct: must be between 0 and 100")
	}

	// Strategy text length
	if len(r.StrategyText) > 2000 {
		return fmt.Errorf("strategy_text: max 2000 characters, got %d", len(r.StrategyText))
	}

	return nil
}

type TaskMessage struct {
	TaskID              string                 `json:"task_id"`
	UserID              string                 `json:"user_id"`
	StrategyText        string                 `json:"strategy_text"`
	PresetID            string                 `json:"preset_id"`
	Symbols             []string               `json:"symbols"`
	Timeframe           Timeframe              `json:"timeframe"`
	BacktestParam       BacktestParams         `json:"backtest_params"`
	Notify              Notify                 `json:"notify"`
	TraceID             string                 `json:"trace_id"`
	CreatedAt           string                 `json:"created_at"`
	ScreenerMode        bool                   `json:"screener_mode"`
	BatchMode           bool                   `json:"batch_mode"`
	NaturalLanguageRule string                 `json:"natural_language_rule"`
	Params              map[string]interface{} `json:"params,omitempty"`
}

type CreateTaskResponse struct {
	TaskID string `json:"task_id"`
	Status string `json:"status"`
}

type TaskStatusResponse struct {
	TaskID    string `json:"task_id"`
	Status    string `json:"status"`
	Progress  int    `json:"progress"`
	Stage     string `json:"stage"`
	Message   string `json:"message"`
	UpdatedAt int64  `json:"updated_at"`
}

type EquityPoint struct {
	Time  int64   `json:"time"`
	Value float64 `json:"value"`
}

type TradeRecord struct {
	Time   int64   `json:"time"`
	Action string  `json:"action"`
	Price  float64 `json:"price"`
	Shares float64 `json:"shares"`
	Amount float64 `json:"amount"`
	PnL    float64 `json:"pnl"`
	PnLPct float64 `json:"pnl_pct"`
	Reason string  `json:"reason"`
}

type PerformanceMetrics struct {
	TotalReturnPct      float64 `json:"total_return_pct"`
	AnnualizedReturnPct float64 `json:"annualized_return_pct"`
	MaxDrawdownPct      float64 `json:"max_drawdown_pct"`
	SharpeRatio         float64 `json:"sharpe_ratio"`
	WinRatePct          float64 `json:"win_rate_pct"`
	TradeCount          int     `json:"trade_count"`
}

type ScreenerMatch struct {
	Symbol   string `json:"symbol"`
	Name     string `json:"name"`
	MatchDay string `json:"match_day"`
	Detail   string `json:"detail"`
}

type BatchResult struct {
	Symbol         string  `json:"symbol"`
	Name           string  `json:"name"`
	TotalReturnPct float64 `json:"total_return_pct"`
	MaxDrawdownPct float64 `json:"max_drawdown_pct"`
	SharpeRatio    float64 `json:"sharpe_ratio"`
	WinRatePct     float64 `json:"win_rate_pct"`
	TradeCount     int     `json:"trade_count"`
}

type TaskResultResponse struct {
	TaskID          string             `json:"task_id"`
	Status          string             `json:"status"`
	Summary         string             `json:"summary"`
	StrategyName    string             `json:"strategy_name"`
	Symbol          string             `json:"symbol"`
	Interval        string             `json:"interval"`
	Metrics         PerformanceMetrics `json:"metrics"`
	EquityCurve     []EquityPoint      `json:"equity_curve"`
	BenchmarkCurve  []EquityPoint      `json:"benchmark_curve"`
	Trades          []TradeRecord      `json:"trades"`
	ScreenerMatches []ScreenerMatch    `json:"screener_matches,omitempty"`
	BatchResults    []BatchResult      `json:"batch_results,omitempty"`
}

type PresetStrategy struct {
	ID          string                 `json:"id"`
	Name        string                 `json:"name"`
	Description string                 `json:"description"`
	Category    string                 `json:"category"`
	Parameters  map[string]interface{} `json:"parameters,omitempty"`
}

type ListPresetsResponse struct {
	Items []PresetStrategy `json:"items"`
}

// TaskSummary is a lightweight row used in the task history list.
type TaskSummary struct {
	TaskID       string  `json:"task_id"`
	UserID       string  `json:"user_id"`
	Status       string  `json:"status"`
	Progress     int     `json:"progress"`
	StrategyName string  `json:"strategy_name"`
	PresetID     string  `json:"preset_id"`
	Symbol       string  `json:"symbol"` // primary symbol (first in list)
	Interval     string  `json:"interval"`
	Mode         string  `json:"mode"`         // "single" | "batch" | "screener"
	TotalReturn  float64 `json:"total_return"` // 0 until done
	CreatedAt    int64   `json:"created_at"`   // unix seconds
	UpdatedAt    int64   `json:"updated_at"`
}

type ListTasksResponse struct {
	Items []TaskSummary `json:"items"`
	Total int           `json:"total"`
}

// CompareTasksResponse holds multiple task results for side-by-side comparison.
type CompareTasksResponse struct {
	Results []TaskResultResponse `json:"results"`
}
