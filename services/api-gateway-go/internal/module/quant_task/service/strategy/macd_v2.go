package strategy

import (
	"fmt"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "macd_signal",
		DisplayName: "MACD 金叉死叉",
		Description: "MACD DIF上穿DEA(金叉)买入，DIF下穿DEA(死叉)卖出。兼顾趋势与动量。",
		Category:    "趋势跟踪",
		Params: map[string]ParamSpec{
			"fast":   {Default: 12, Label: "快线周期", Min: 2, Max: 50},
			"slow":   {Default: 26, Label: "慢线周期", Min: 5, Max: 100},
			"signal": {Default: 9, Label: "信号周期", Min: 2, Max: 50},
		},
	}, NewMACDSignal)
}

type MACDSignalParams struct {
	Fast   int `mapstructure:"fast"`
	Slow   int `mapstructure:"slow"`
	Signal int `mapstructure:"signal"`
}

type MACDSignal struct {
	p        MACDSignalParams
	dif, dea []float64
}

func NewMACDSignal(raw map[string]any) (Strategy, error) {
	p := MACDSignalParams{Fast: 12, Slow: 26, Signal: 9}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.Fast < 2 || p.Fast > 50 {
		return nil, fmt.Errorf("%w: fast must be in [2,50], got %d", ErrInvalidParams, p.Fast)
	}
	if p.Slow <= p.Fast || p.Slow > 100 {
		return nil, fmt.Errorf("%w: slow must be in (fast,100], got %d", ErrInvalidParams, p.Slow)
	}
	if p.Signal < 2 || p.Signal > 50 {
		return nil, fmt.Errorf("%w: signal must be in [2,50], got %d", ErrInvalidParams, p.Signal)
	}
	return &MACDSignal{p: p}, nil
}

func (s *MACDSignal) MinBars() int { return s.p.Slow }

func (s *MACDSignal) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.dif == nil {
		closes := make([]float64, len(candles))
		for k, c := range candles {
			closes[k] = c.Close
		}
		s.dif, s.dea = CalcMACD(closes)
	}
	if i == 0 {
		return
	}
	goldenCross := s.dif[i-1] <= s.dea[i-1] && s.dif[i] > s.dea[i]
	deathCross := s.dif[i-1] >= s.dea[i-1] && s.dif[i] < s.dea[i]
	if goldenCross {
		e.Buy(i, "MACD金叉")
	} else if deathCross {
		e.Sell(i, "MACD死叉")
	}
}
