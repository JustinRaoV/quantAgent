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

// CalcKDJ computes the KDJ stochastic oscillator.
//
//	K[i] is the smoothed %K line.
//	D[i] is the smoothed %D line.
//	J[i] = 3*K[i] - 2*D[i]
//
// Standard parameters: n=9 (lookback), kPeriod=3, dPeriod=3.
// Values at indices < n-1 are NaN.
func CalcKDJ(candles []marketDTO.KLineData, n, kPeriod, dPeriod int) (k, d, j []float64) {
	k = make([]float64, len(candles))
	d = make([]float64, len(candles))
	j = make([]float64, len(candles))
	if n <= 0 || kPeriod <= 0 || dPeriod <= 0 {
		for i := range candles {
			k[i], d[i], j[i] = math.NaN(), math.NaN(), math.NaN()
		}
		return
	}

	rsv := make([]float64, len(candles))
	for i := range candles {
		if i < n-1 {
			rsv[i] = math.NaN()
			k[i], d[i], j[i] = math.NaN(), math.NaN(), math.NaN()
			continue
		}
		hi, lo := candles[i-n+1].High, candles[i-n+1].Low
		for ofs := i - n + 2; ofs <= i; ofs++ {
			if candles[ofs].High > hi {
				hi = candles[ofs].High
			}
			if candles[ofs].Low < lo {
				lo = candles[ofs].Low
			}
		}
		if hi == lo {
			rsv[i] = 50
		} else {
			rsv[i] = (candles[i].Close - lo) / (hi - lo) * 100
		}
		// EMA-style smoothing for K and D.
		if i == n-1 {
			k[i] = rsv[i]
			d[i] = rsv[i]
		} else {
			k[i] = (float64(kPeriod-1)*k[i-1] + rsv[i]) / float64(kPeriod)
			d[i] = (float64(dPeriod-1)*d[i-1] + k[i]) / float64(dPeriod)
		}
		j[i] = 3*k[i] - 2*d[i]
	}
	return
}
