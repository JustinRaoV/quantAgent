package strategy

import (
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// RunBollingerBacktest runs the Bollinger Band breakout strategy.
// Buy when price touches the lower band; sell when price touches the upper band.
func RunBollingerBacktest(taskID string, candles []marketDTO.KLineData, params taskDTO.BacktestParams, taskParams map[string]interface{}) (taskDTO.TaskResultResponse, error) {
	const period = 20
	const multiplier = 2.0

	e := NewEngine(candles, params)
	mid := SMA(candles, period)
	upper := make([]float64, len(candles))
	lower := make([]float64, len(candles))

	// Pre-compute bands.
	for i := range candles {
		if math.IsNaN(mid[i]) {
			upper[i] = math.NaN()
			lower[i] = math.NaN()
			continue
		}
		var sumSq float64
		for j := i - period + 1; j <= i; j++ {
			d := candles[j].Close - mid[i]
			sumSq += d * d
		}
		std := math.Sqrt(sumSq / float64(period))
		upper[i] = mid[i] + multiplier*std
		lower[i] = mid[i] - multiplier*std
	}

	for i := range candles {
		if e.CheckTPSL(i) {
			e.RecordEquity(i)
			continue
		}
		if i >= period && !math.IsNaN(lower[i]) && !math.IsNaN(upper[i]) {
			if candles[i].Close <= lower[i] {
				e.Buy(i, "触及布林下轨")
			} else if candles[i].Close >= upper[i] {
				e.Sell(i, "触及布林上轨")
			}
		}
		e.RecordEquity(i)
	}
	return e.Finalize(taskID, "布林带突破"), nil
}
