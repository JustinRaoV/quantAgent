package strategy

import (
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// RunTripleMABacktest runs a three-moving-average bullish alignment strategy.
// Buy when MA5 > MA10 > MA30 (full bull alignment); sell when MA5 dips below MA10.
func RunTripleMABacktest(taskID string, candles []marketDTO.KLineData, params taskDTO.BacktestParams, taskParams map[string]interface{}) (taskDTO.TaskResultResponse, error) {
	e := NewEngine(candles, params)
	ma5 := SMA(candles, 5)
	ma10 := SMA(candles, 10)
	ma30 := SMA(candles, 30)

	for i := range candles {
		if e.CheckTPSL(i) {
			e.RecordEquity(i)
			continue
		}
		if i >= 30 && !math.IsNaN(ma5[i]) && !math.IsNaN(ma10[i]) && !math.IsNaN(ma30[i]) {
			bullish := ma5[i] > ma10[i] && ma10[i] > ma30[i]
			if bullish && e.shares == 0 {
				e.Buy(i, "三线多头排列")
			}
			if ma5[i] < ma10[i] && e.shares > 0 {
				e.Sell(i, "MA5下穿MA10")
			}
		}
		e.RecordEquity(i)
	}
	return e.Finalize(taskID, "三均线系统 (MA5/MA10/MA30)"), nil
}
