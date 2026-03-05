package strategy

import (
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// RunVolumeBreakoutBacktest runs a volume-confirmed 20-day high breakout strategy.
// Buy when price closes above the 20-day high on at least 2× average volume.
// Sell when price falls below MA10.
func RunVolumeBreakoutBacktest(taskID string, candles []marketDTO.KLineData, params taskDTO.BacktestParams, taskParams map[string]interface{}) (taskDTO.TaskResultResponse, error) {
	e := NewEngine(candles, params)
	ma10 := SMA(candles, 10)

	for i := range candles {
		if e.CheckTPSL(i) {
			e.RecordEquity(i)
			continue
		}
		if i < 20 {
			e.RecordEquity(i)
			continue
		}

		// Compute 20-day highest high and average volume.
		highest := candles[i-20].High
		volSum := 0.0
		for j := i - 20; j < i; j++ {
			if candles[j].High > highest {
				highest = candles[j].High
			}
			volSum += candles[j].Volume
		}
		avgVol := volSum / 20.0

		if candles[i].Close > highest && candles[i].Volume > avgVol*2 {
			e.Buy(i, "放量突破20日新高")
		}
		if e.shares > 0 && !math.IsNaN(ma10[i]) && candles[i].Close < ma10[i] {
			e.Sell(i, "跌破MA10")
		}
		e.RecordEquity(i)
	}
	return e.Finalize(taskID, "放量突破"), nil
}
