package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "ma_crossover",
		DisplayName: "双均线交叉 (MA5/MA20)",
		Description: "5日均线上穿20日均线时买入，下穿时卖出。经典趋势跟随策略，适合中期趋势行情。",
		Category:    "趋势跟踪",
		Params: map[string]ParamSpec{
			"short_ma": {Default: 5, Label: "短周期均线", Min: 2, Max: 120},
			"long_ma":  {Default: 20, Label: "长周期均线", Min: 5, Max: 250},
		},
	}, NewMACrossover)
}

type MACrossoverParams struct {
	ShortMA int `mapstructure:"short_ma"`
	LongMA  int `mapstructure:"long_ma"`
}

type MACrossover struct {
	p               MACrossoverParams
	shortMA, longMA []float64
}

func NewMACrossover(raw map[string]any) (Strategy, error) {
	p := MACrossoverParams{ShortMA: 5, LongMA: 20}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.ShortMA < 2 || p.ShortMA > 120 {
		return nil, fmt.Errorf("%w: short_ma must be in [2,120], got %d", ErrInvalidParams, p.ShortMA)
	}
	if p.LongMA <= p.ShortMA || p.LongMA > 250 {
		return nil, fmt.Errorf("%w: long_ma must be in (short_ma, 250], got %d", ErrInvalidParams, p.LongMA)
	}
	return &MACrossover{p: p}, nil
}

// MinBars returns the bound LongMA — only that many warmup bars are needed.
func (s *MACrossover) MinBars() int { return s.p.LongMA }

func (s *MACrossover) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.shortMA == nil {
		s.shortMA = SMA(candles, s.p.ShortMA)
		s.longMA = SMA(candles, s.p.LongMA)
	}
	if i == 0 || math.IsNaN(s.shortMA[i]) || math.IsNaN(s.longMA[i]) ||
		math.IsNaN(s.shortMA[i-1]) || math.IsNaN(s.longMA[i-1]) {
		return
	}
	if s.shortMA[i-1] <= s.longMA[i-1] && s.shortMA[i] > s.longMA[i] {
		e.Buy(i, fmt.Sprintf("MA%d上穿MA%d", s.p.ShortMA, s.p.LongMA))
	} else if s.shortMA[i-1] >= s.longMA[i-1] && s.shortMA[i] < s.longMA[i] {
		e.Sell(i, fmt.Sprintf("MA%d下穿MA%d", s.p.ShortMA, s.p.LongMA))
	}
}
