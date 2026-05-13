// dispatcher.go — legacy switch-based strategy router.
// Will be deleted in Task 11 of the refactor (see docs/superpowers/plans/2026-05-12-strategy-package-refactor.md).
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
