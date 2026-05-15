package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "triple_ma",
		DisplayName: "三均线系统 (MA5/MA10/MA30)",
		Description: "MA5 > MA10 > MA30时买入(多头排列)，MA5 < MA10时卖出。多重确认降低假信号。",
		Category:    "趋势跟踪",
		Params: map[string]ParamSpec{
			"short_ma":  {Default: 5, Label: "短周期均线", Min: 2, Max: 50},
			"medium_ma": {Default: 10, Label: "中周期均线", Min: 3, Max: 100},
			"long_ma":   {Default: 30, Label: "长周期均线", Min: 5, Max: 200},
		},
	}, NewTripleMA)
}

type TripleMAParams struct {
	ShortMA  int `mapstructure:"short_ma"`
	MediumMA int `mapstructure:"medium_ma"`
	LongMA   int `mapstructure:"long_ma"`
}

type TripleMA struct {
	p               TripleMAParams
	ma5, ma10, ma30 []float64
}

func NewTripleMA(raw map[string]any) (Strategy, error) {
	p := TripleMAParams{ShortMA: 5, MediumMA: 10, LongMA: 30}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.ShortMA < 2 || p.ShortMA > 50 {
		return nil, fmt.Errorf("%w: short_ma must be in [2,50], got %d", ErrInvalidParams, p.ShortMA)
	}
	if p.MediumMA <= p.ShortMA || p.MediumMA > 100 {
		return nil, fmt.Errorf("%w: medium_ma must be in (short_ma,100], got %d", ErrInvalidParams, p.MediumMA)
	}
	if p.LongMA <= p.MediumMA || p.LongMA > 200 {
		return nil, fmt.Errorf("%w: long_ma must be in (medium_ma,200], got %d", ErrInvalidParams, p.LongMA)
	}
	return &TripleMA{p: p}, nil
}

func (s *TripleMA) MinBars() int { return s.p.LongMA }

func (s *TripleMA) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.ma5 == nil {
		s.ma5 = SMA(candles, s.p.ShortMA)
		s.ma10 = SMA(candles, s.p.MediumMA)
		s.ma30 = SMA(candles, s.p.LongMA)
	}
	if math.IsNaN(s.ma5[i]) || math.IsNaN(s.ma10[i]) || math.IsNaN(s.ma30[i]) {
		return
	}
	bullish := s.ma5[i] > s.ma10[i] && s.ma10[i] > s.ma30[i]
	if bullish {
		e.Buy(i, "三线多头排列")
	}
	// v2 drops v1's `e.shares > 0` guard — Engine.Sell is idempotent.
	if s.ma5[i] < s.ma10[i] {
		e.Sell(i, "MA5下穿MA10")
	}
}
