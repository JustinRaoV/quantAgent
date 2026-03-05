package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// RunMABacktest runs the dual moving-average crossover strategy (MA5 / MA20).
// Buy when MA5 crosses above MA20; sell when MA5 crosses below MA20.
func RunMABacktest(taskID string, candles []marketDTO.KLineData, params taskDTO.BacktestParams, taskParams map[string]interface{}) (taskDTO.TaskResultResponse, error) {
	e := NewEngine(candles, params)

	shortPeriod := 5
	longPeriod := 20
	if val, ok := taskParams["short_ma"].(float64); ok {
		shortPeriod = int(val)
	}
	if val, ok := taskParams["long_ma"].(float64); ok {
		longPeriod = int(val)
	}

	shortMA := SMA(candles, shortPeriod)
	longMA := SMA(candles, longPeriod)

	for i := range candles {
		if e.CheckTPSL(i) {
			e.RecordEquity(i)
			continue
		}
		if i > 0 && !math.IsNaN(shortMA[i]) && !math.IsNaN(longMA[i]) &&
			!math.IsNaN(shortMA[i-1]) && !math.IsNaN(longMA[i-1]) {

			if shortMA[i-1] <= longMA[i-1] && shortMA[i] > longMA[i] {
				e.Buy(i, fmt.Sprintf("MA%d上穿MA%d", shortPeriod, longPeriod))
			} else if shortMA[i-1] >= longMA[i-1] && shortMA[i] < longMA[i] {
				e.Sell(i, fmt.Sprintf("MA%d下穿MA%d", shortPeriod, longPeriod))
			}
		}
		e.RecordEquity(i)
	}
	return e.Finalize(taskID, fmt.Sprintf("双均线交叉 (MA%d/MA%d)", shortPeriod, longPeriod)), nil
}
