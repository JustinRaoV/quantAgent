package strategy

import (
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

// SMA computes the Simple Moving Average over a sliding window.
// Values at indices where fewer than window bars have accumulated are NaN.
func SMA(candles []marketDTO.KLineData, window int) []float64 {
	out := make([]float64, len(candles))
	if window <= 0 {
		for i := range out {
			out[i] = math.NaN()
		}
		return out
	}
	sum := 0.0
	for i := range candles {
		sum += candles[i].Close
		if i >= window {
			sum -= candles[i-window].Close
		}
		if i < window-1 {
			out[i] = math.NaN()
			continue
		}
		out[i] = sum / float64(window)
	}
	return out
}

// EMA computes the Exponential Moving Average for a slice of float values.
func EMA(values []float64, period int) []float64 {
	if len(values) == 0 {
		return nil
	}
	factor := 2.0 / float64(period+1)
	out := make([]float64, len(values))
	out[0] = values[0]
	for i := 1; i < len(values); i++ {
		out[i] = (values[i]-out[i-1])*factor + out[i-1]
	}
	return out
}

// CalcRSI computes the Relative Strength Index using a Wilder smoothing approach.
func CalcRSI(candles []marketDTO.KLineData, period int) []float64 {
	out := make([]float64, len(candles))
	if len(candles) < period+1 {
		return out
	}

	gains := make([]float64, len(candles))
	losses := make([]float64, len(candles))
	for i := 1; i < len(candles); i++ {
		diff := candles[i].Close - candles[i-1].Close
		if diff > 0 {
			gains[i] = diff
		} else {
			losses[i] = -diff
		}
	}

	avgGain, avgLoss := 0.0, 0.0
	for i := 1; i <= period; i++ {
		avgGain += gains[i]
		avgLoss += losses[i]
	}
	avgGain /= float64(period)
	avgLoss /= float64(period)

	rsiAt := func(ag, al float64) float64 {
		if al == 0 {
			return 100
		}
		return 100 - 100/(1+ag/al)
	}
	out[period] = rsiAt(avgGain, avgLoss)

	for i := period + 1; i < len(candles); i++ {
		avgGain = (avgGain*float64(period-1) + gains[i]) / float64(period)
		avgLoss = (avgLoss*float64(period-1) + losses[i]) / float64(period)
		out[i] = rsiAt(avgGain, avgLoss)
	}
	return out
}

// CalcMACD computes DIF, DEA, and MACD histogram arrays.
func CalcMACD(closes []float64) (dif, dea []float64) {
	ema12 := EMA(closes, 12)
	ema26 := EMA(closes, 26)
	dif = make([]float64, len(closes))
	for i := range closes {
		dif[i] = ema12[i] - ema26[i]
	}
	dea = EMA(dif, 9)
	return dif, dea
}

// CalcSharpe returns the annualised Sharpe ratio from a slice of daily returns.
func CalcSharpe(returns []float64) float64 {
	if len(returns) == 0 {
		return 0
	}
	mean := 0.0
	for _, v := range returns {
		mean += v
	}
	mean /= float64(len(returns))

	variance := 0.0
	for _, v := range returns {
		d := v - mean
		variance += d * d
	}
	variance /= float64(len(returns))
	std := math.Sqrt(variance)
	if std == 0 {
		return 0
	}
	return mean / std * math.Sqrt(252)
}

// Round rounds v to the given number of decimal places.
func Round(v float64, scale int) float64 {
	factor := math.Pow(10, float64(scale))
	return math.Round(v*factor) / factor
}
