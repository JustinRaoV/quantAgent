package strategy

import (
	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// RunMACDBacktest runs the MACD golden-cross / death-cross strategy.
// Buy on DIF crossing above DEA (golden cross); sell on DIF crossing below DEA (death cross).
func RunMACDBacktest(taskID string, candles []marketDTO.KLineData, params taskDTO.BacktestParams, taskParams map[string]interface{}) (taskDTO.TaskResultResponse, error) {
	e := NewEngine(candles, params)

	closes := make([]float64, len(candles))
	for i, c := range candles {
		closes[i] = c.Close
	}
	dif, dea := CalcMACD(closes)

	for i := range candles {
		if e.CheckTPSL(i) {
			e.RecordEquity(i)
			continue
		}
		if i > 26 {
			goldenCross := dif[i-1] <= dea[i-1] && dif[i] > dea[i]
			deathCross := dif[i-1] >= dea[i-1] && dif[i] < dea[i]
			if goldenCross {
				e.Buy(i, "MACD金叉")
			} else if deathCross {
				e.Sell(i, "MACD死叉")
			}
		}
		e.RecordEquity(i)
	}
	return e.Finalize(taskID, "MACD 金叉死叉"), nil
}
