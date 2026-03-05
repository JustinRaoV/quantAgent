package strategy

import (
	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// RunRSIBacktest runs the RSI oversold/overbought mean-reversion strategy.
// Buy when RSI(14) < 30 (oversold); sell when RSI(14) > 70 (overbought).
func RunRSIBacktest(taskID string, candles []marketDTO.KLineData, params taskDTO.BacktestParams, taskParams map[string]interface{}) (taskDTO.TaskResultResponse, error) {
	e := NewEngine(candles, params)
	rsi := CalcRSI(candles, 14)

	for i := range candles {
		if e.CheckTPSL(i) {
			e.RecordEquity(i)
			continue
		}
		if i >= 14 {
			if rsi[i] < 30 {
				e.Buy(i, "RSI<30 超卖")
			} else if rsi[i] > 70 {
				e.Sell(i, "RSI>70 超买")
			}
		}
		e.RecordEquity(i)
	}
	return e.Finalize(taskID, "RSI 超买超卖反转"), nil
}
