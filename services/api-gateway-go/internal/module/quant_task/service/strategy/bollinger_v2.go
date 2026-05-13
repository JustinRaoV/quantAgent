package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "bollinger_band",
		DisplayName: "布林带突破",
		Description: "价格触及布林带下轨买入，触及上轨卖出。利用统计回归特性，适合区间震荡。",
		Category:    "震荡反转",
		Params: map[string]ParamSpec{
			"period":     {Default: 20, Label: "周期", Min: 5, Max: 100},
			"multiplier": {Default: 2.0, Label: "标准差倍数", Min: 1.0, Max: 4.0},
		},
	}, NewBollingerBand)
}

type BollingerBandParams struct {
	Period     int     `mapstructure:"period"`
	Multiplier float64 `mapstructure:"multiplier"`
}

type BollingerBand struct {
	p                 BollingerBandParams
	mid, upper, lower []float64
}

func NewBollingerBand(raw map[string]any) (Strategy, error) {
	p := BollingerBandParams{Period: 20, Multiplier: 2.0}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.Period < 5 || p.Period > 100 {
		return nil, fmt.Errorf("%w: period must be in [5,100], got %d", ErrInvalidParams, p.Period)
	}
	if p.Multiplier < 1.0 || p.Multiplier > 4.0 {
		return nil, fmt.Errorf("%w: multiplier must be in [1.0,4.0], got %v", ErrInvalidParams, p.Multiplier)
	}
	return &BollingerBand{p: p}, nil
}

func (s *BollingerBand) MinBars() int { return s.p.Period }

func (s *BollingerBand) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.mid == nil {
		s.computeBands(candles)
	}
	if math.IsNaN(s.lower[i]) || math.IsNaN(s.upper[i]) {
		return
	}
	if candles[i].Close <= s.lower[i] {
		e.Buy(i, "触及布林下轨")
	} else if candles[i].Close >= s.upper[i] {
		e.Sell(i, "触及布林上轨")
	}
}

// computeBands pre-computes the entire band series in one pass.
// Mirrors the pre-compute loop in v1 bollinger.go for byte-identical output.
func (s *BollingerBand) computeBands(candles []marketDTO.KLineData) {
	s.mid = SMA(candles, s.p.Period)
	s.upper = make([]float64, len(candles))
	s.lower = make([]float64, len(candles))
	for i := range candles {
		if math.IsNaN(s.mid[i]) {
			s.upper[i] = math.NaN()
			s.lower[i] = math.NaN()
			continue
		}
		var sumSq float64
		for j := i - s.p.Period + 1; j <= i; j++ {
			d := candles[j].Close - s.mid[i]
			sumSq += d * d
		}
		std := math.Sqrt(sumSq / float64(s.p.Period))
		s.upper[i] = s.mid[i] + s.p.Multiplier*std
		s.lower[i] = s.mid[i] - s.p.Multiplier*std
	}
}
