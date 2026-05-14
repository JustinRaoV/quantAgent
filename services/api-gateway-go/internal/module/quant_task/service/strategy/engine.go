package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// Engine simulates trading on a given candle series using a single-position model.
// It is NOT safe for concurrent use; create one Engine per back-test run.
type Engine struct {
	candles     []marketDTO.KLineData
	initialCash float64
	commission  float64 // e.g. 0.0003 = 0.03 %
	slippage    float64 // fraction of price, derived from slippageBP

	// Position state
	cash       float64
	shares     float64
	entryCost  float64 // total cash spent (including fees) on current position
	entryPrice float64 // weighted-average entry price

	// Trade records
	tradeCount int
	winCount   int
	trades     []taskDTO.TradeRecord

	// Equity tracking
	equityCurve    []taskDTO.EquityPoint
	benchmarkCurve []taskDTO.EquityPoint
	dailyReturns   []float64
	peak           float64
	maxDrawdown    float64
	prevEquity     float64
	benchmarkBase  float64 // opening price of first candle (buy-and-hold denominator)

	// Risk controls
	tpPct     float64 // take-profit threshold, e.g. 10 means +10 %
	slPct     float64 // stop-loss threshold,   e.g.  8 means -8 %
	maxPosPct float64 // max capital per trade as % of total equity, 0 = 100 %
}

// NewEngine creates an Engine from the provided candle slice and backtest parameters.
func NewEngine(candles []marketDTO.KLineData, params taskDTO.BacktestParams) *Engine {
	cash := params.InitialCash
	if cash <= 0 {
		cash = 1_000_000
	}
	benchmarkBase := candles[0].Close
	if benchmarkBase <= 0 {
		benchmarkBase = 1
	}
	return &Engine{
		candles:        candles,
		initialCash:    cash,
		commission:     params.CommissionRate,
		slippage:       float64(params.SlippageBP) / 10_000.0,
		cash:           cash,
		equityCurve:    make([]taskDTO.EquityPoint, 0, len(candles)),
		benchmarkCurve: make([]taskDTO.EquityPoint, 0, len(candles)),
		dailyReturns:   make([]float64, 0, len(candles)),
		trades:         make([]taskDTO.TradeRecord, 0),
		peak:           cash,
		prevEquity:     cash,
		benchmarkBase:  benchmarkBase,
		tpPct:          params.TakeProfitPct,
		slPct:          params.StopLossPct,
		maxPosPct:      params.MaxPositionPct,
	}
}

// Buy attempts to open a long position at candle[i].
// Blocked when a position is already open, on cash == 0, or on a limit-up bar.
func (e *Engine) Buy(i int, reason string) {
	if e.shares > 0 || e.cash <= 0 {
		return
	}
	candle := e.candles[i]

	// 一字涨停: price stuck at limit-up; cannot buy.
	if i > 0 {
		prev := e.candles[i-1].Close
		if candle.High == candle.Low && (candle.Close-prev)/prev*100 > 9.0 {
			return
		}
	}

	buyPrice := candle.Close * (1 + e.slippage)
	if buyPrice <= 0 {
		return
	}

	// Position sizing: honour maxPosPct when set.
	equity := e.cash + e.shares*candle.Close
	notional := e.cash
	if e.maxPosPct > 0 && e.maxPosPct <= 100 {
		target := equity * (e.maxPosPct / 100.0)
		if target < notional {
			notional = target
		}
	}

	fee := notional * e.commission
	newShares := (notional - fee) / buyPrice

	e.shares += newShares
	e.entryCost += notional
	e.entryPrice = (e.entryPrice*(e.shares-newShares) + buyPrice*newShares) / e.shares
	e.cash -= notional

	e.trades = append(e.trades, taskDTO.TradeRecord{
		Time:   candle.Time,
		Action: "buy",
		Price:  Round(buyPrice, 4),
		Shares: Round(e.shares, 4),
		Amount: Round(notional, 2),
		Reason: reason,
	})
}

// Sell closes the entire position at candle[i].
// Blocked when no position is open or on a limit-down bar (except end-of-data close).
func (e *Engine) Sell(i int, reason string) {
	if e.shares <= 0 {
		return
	}
	candle := e.candles[i]

	// 一字跌停: price stuck at limit-down; cannot sell.
	if i > 0 && reason != "end_of_data" {
		prev := e.candles[i-1].Close
		if candle.High == candle.Low && (candle.Close-prev)/prev*100 < -9.0 {
			return
		}
	}

	sellPrice := candle.Close * (1 - e.slippage)
	gross := e.shares * sellPrice
	fee := gross * e.commission
	proceeds := gross - fee

	pnl := proceeds - e.entryCost
	pnlPct := 0.0
	if e.entryCost > 0 {
		pnlPct = pnl / e.entryCost * 100
	}
	if pnl > 0 {
		e.winCount++
	}
	e.tradeCount++

	e.trades = append(e.trades, taskDTO.TradeRecord{
		Time:   candle.Time,
		Action: "sell",
		Price:  Round(sellPrice, 4),
		Shares: Round(e.shares, 4),
		Amount: Round(proceeds, 2),
		PnL:    Round(pnl, 2),
		PnLPct: Round(pnlPct, 2),
		Reason: reason,
	})

	e.cash += proceeds
	e.shares = 0
	e.entryCost = 0
	e.entryPrice = 0
}

// CheckTPSL checks the current position against take-profit and stop-loss
// thresholds; triggers Sell and returns true when either fires.
func (e *Engine) CheckTPSL(i int) bool {
	if e.shares <= 0 || e.entryPrice <= 0 {
		return false
	}
	currentPrice := e.candles[i].Close
	changePct := (currentPrice - e.entryPrice) / e.entryPrice * 100.0

	if e.slPct > 0 && changePct <= -e.slPct {
		e.Sell(i, "SLTrigger")
		return true
	}
	if e.tpPct > 0 && changePct >= e.tpPct {
		e.Sell(i, "TPTrigger")
		return true
	}
	return false
}

// RecordEquity appends an equity-curve data point for candle[i].
func (e *Engine) RecordEquity(i int) {
	candle := e.candles[i]
	equity := e.cash + e.shares*candle.Close
	if equity <= 0 {
		equity = 1
	}
	e.equityCurve = append(e.equityCurve, taskDTO.EquityPoint{Time: candle.Time, Value: Round(equity, 2)})
	e.benchmarkCurve = append(e.benchmarkCurve, taskDTO.EquityPoint{
		Time:  candle.Time,
		Value: Round(e.initialCash*(candle.Close/e.benchmarkBase), 2),
	})
	if i > 0 && e.prevEquity > 0 {
		e.dailyReturns = append(e.dailyReturns, (equity-e.prevEquity)/e.prevEquity)
	}
	e.prevEquity = equity
	if equity > e.peak {
		e.peak = equity
	}
	if dd := (equity - e.peak) / e.peak; dd < e.maxDrawdown {
		e.maxDrawdown = dd
	}
}

// Finalize closes any open position, computes performance metrics, and returns
// the complete back-test result.
func (e *Engine) Finalize(taskID, strategyName string) taskDTO.TaskResultResponse {
	if e.shares > 0 {
		e.Sell(len(e.candles)-1, "end_of_data")
		if len(e.equityCurve) > 0 {
			e.equityCurve[len(e.equityCurve)-1].Value = Round(e.cash, 2)
		}
	}

	finalEquity := 0.0
	if len(e.equityCurve) > 0 {
		finalEquity = e.equityCurve[len(e.equityCurve)-1].Value
	}
	totalReturnPct := (finalEquity/e.initialCash - 1) * 100

	annualized := 0.0
	if len(e.dailyReturns) > 0 && finalEquity > 0 && e.initialCash > 0 {
		years := float64(len(e.dailyReturns)) / 252.0
		if years > 0 {
			annualized = (math.Pow(finalEquity/e.initialCash, 1/years) - 1) * 100
		}
	}

	winRate := 0.0
	if e.tradeCount > 0 {
		winRate = float64(e.winCount) / float64(e.tradeCount) * 100
	}

	return taskDTO.TaskResultResponse{
		TaskID:       taskID,
		Status:       "done",
		Summary:      fmt.Sprintf("%s 回测完成", strategyName),
		StrategyName: strategyName,
		Metrics: taskDTO.PerformanceMetrics{
			TotalReturnPct:      Round(totalReturnPct, 3),
			AnnualizedReturnPct: Round(annualized, 3),
			MaxDrawdownPct:      Round(-e.maxDrawdown*100, 3),
			SharpeRatio:         Round(CalcSharpe(e.dailyReturns), 3),
			WinRatePct:          Round(winRate, 3),
			TradeCount:          e.tradeCount,
		},
		EquityCurve:    e.equityCurve,
		BenchmarkCurve: e.benchmarkCurve,
		Trades:         e.trades,
	}
}

// runState is the chained-call return type of Engine.Run.
type runState struct {
	engine *Engine
}

// Run executes the strategy over all candles. It owns the main loop, the TPSL
// guard, the MinBars warm-up skip, and the per-candle equity recording. The
// strategy's only responsibility is to call e.Buy / e.Sell from OnCandle.
func (e *Engine) Run(s Strategy) *runState {
	minBars := s.MinBars()
	for i := range e.candles {
		if e.CheckTPSL(i) {
			e.RecordEquity(i)
			continue
		}
		if i >= minBars {
			s.OnCandle(i, e.candles, e)
		}
		e.RecordEquity(i)
	}
	return &runState{engine: e}
}

// Finalize wraps Engine.Finalize so callers can chain engine.Run(s).Finalize(...).
func (rs *runState) Finalize(taskID, displayName string) taskDTO.TaskResultResponse {
	return rs.engine.Finalize(taskID, displayName)
}
