package strategy

// This file contains the data structures used by the strategy/back-test engine.
// They were previously defined under module/quant_task/dto and inlined here when
// the surrounding quant_task HTTP/CRUD layer was removed in the Phase 1 pivot.
// The set is intentionally minimal: only what Engine + Strategy + tests need.
// The strategy package will be promoted to internal/strategy in Task 2.1; these
// types come along with it.

// BacktestParams configures a single back-test run.
type BacktestParams struct {
	InitialCash    float64 `json:"initial_cash"`
	CommissionRate float64 `json:"commission_rate"`
	SlippageBP     int     `json:"slippage_bp"`
	TakeProfitPct  float64 `json:"take_profit_pct"`
	StopLossPct    float64 `json:"stop_loss_pct"`
	MaxPositionPct float64 `json:"max_position_pct"`
}

// EquityPoint is a single (time, value) sample on the equity / benchmark curve.
type EquityPoint struct {
	Time  int64   `json:"time"`
	Value float64 `json:"value"`
}

// TradeRecord is one buy or sell action emitted by the engine.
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

// PerformanceMetrics is the aggregate statistics for a finished back-test.
type PerformanceMetrics struct {
	TotalReturnPct      float64 `json:"total_return_pct"`
	AnnualizedReturnPct float64 `json:"annualized_return_pct"`
	MaxDrawdownPct      float64 `json:"max_drawdown_pct"`
	SharpeRatio         float64 `json:"sharpe_ratio"`
	WinRatePct          float64 `json:"win_rate_pct"`
	TradeCount          int     `json:"trade_count"`
}

// TaskResultResponse is the back-test output. The "task" naming and the
// optional screener / batch fields are retained for compatibility with the
// existing golden JSON fixtures under testdata/.
type TaskResultResponse struct {
	TaskID         string             `json:"task_id"`
	Status         string             `json:"status"`
	Summary        string             `json:"summary"`
	StrategyName   string             `json:"strategy_name"`
	Symbol         string             `json:"symbol"`
	Interval       string             `json:"interval"`
	Metrics        PerformanceMetrics `json:"metrics"`
	EquityCurve    []EquityPoint      `json:"equity_curve"`
	BenchmarkCurve []EquityPoint      `json:"benchmark_curve"`
	Trades         []TradeRecord      `json:"trades"`
}
