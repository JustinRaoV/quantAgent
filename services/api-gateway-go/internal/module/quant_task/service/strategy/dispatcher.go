// Package strategy provides the back-testing engine and individual strategy
// implementations for the QuantAgent quant_task module.
//
// Directory layout:
//
//	engine.go          — Engine struct, Buy/Sell/CheckTPSL/RecordEquity/Finalize
//	indicators.go      — Pure functions: SMA, EMA, CalcRSI, CalcMACD, CalcSharpe, Round
//	dispatcher.go      — RunBacktest: routes presetID to the right strategy
//	ma_cross.go        — Dual moving-average crossover (MA5/MA20)
//	rsi.go             — RSI oversold/overbought reversal
//	macd.go            — MACD golden-cross / death-cross
//	bollinger.go       — Bollinger Band mean-reversion
//	volume_breakout.go — Volume-confirmed 20-day high breakout
//	triple_ma.go       — Three-MA bullish alignment (MA5/MA10/MA30)
package strategy

import (
	"fmt"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// MinCandles is the minimum number of candles required for any back-test.
const MinCandles = 40

// RunBacktestLegacy dispatches to the appropriate strategy based on presetID.
// Returns an error when candles are too few or the strategy panics.
func RunBacktestLegacy(taskID string, candles []marketDTO.KLineData, params taskDTO.BacktestParams, taskParams map[string]interface{}, presetID string) (taskDTO.TaskResultResponse, error) {
	if len(candles) < MinCandles {
		return taskDTO.TaskResultResponse{}, fmt.Errorf("insufficient candles: got %d, need >= %d", len(candles), MinCandles)
	}

	switch presetID {
	case "rsi_reversal":
		return RunRSIBacktest(taskID, candles, params, taskParams)
	case "macd_signal":
		return RunMACDBacktest(taskID, candles, params, taskParams)
	case "bollinger_band":
		return RunBollingerBacktest(taskID, candles, params, taskParams)
	case "volume_breakout":
		return RunVolumeBreakoutBacktest(taskID, candles, params, taskParams)
	case "triple_ma":
		return RunTripleMABacktest(taskID, candles, params, taskParams)
	default:
		return RunMABacktest(taskID, candles, params, taskParams)
	}
}
