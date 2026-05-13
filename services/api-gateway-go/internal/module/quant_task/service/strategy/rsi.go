package strategy

import (
	"fmt"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "rsi_reversal",
		DisplayName: "RSI 超买超卖反转",
		Description: "RSI(14) 低于30时超卖买入，高于70时超买卖出。适合震荡行情，捕捉短期反转。",
		Category:    "震荡反转",
		Params: map[string]ParamSpec{
			"period":     {Default: 14, Label: "RSI 周期", Min: 2, Max: 60},
			"oversold":   {Default: 30, Label: "超卖阈值", Min: 1, Max: 50},
			"overbought": {Default: 70, Label: "超买阈值", Min: 50, Max: 99},
		},
	}, NewRSIReversal)
}

type RSIReversalParams struct {
	Period     int     `mapstructure:"period"`
	Oversold   float64 `mapstructure:"oversold"`
	Overbought float64 `mapstructure:"overbought"`
}

type RSIReversal struct {
	p   RSIReversalParams
	rsi []float64
}

func NewRSIReversal(raw map[string]any) (Strategy, error) {
	p := RSIReversalParams{Period: 14, Oversold: 30, Overbought: 70}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.Period < 2 || p.Period > 60 {
		return nil, fmt.Errorf("%w: period must be in [2,60], got %d", ErrInvalidParams, p.Period)
	}
	if p.Oversold < 1 || p.Oversold > 50 {
		return nil, fmt.Errorf("%w: oversold must be in [1,50], got %v", ErrInvalidParams, p.Oversold)
	}
	if p.Overbought <= p.Oversold || p.Overbought > 99 {
		return nil, fmt.Errorf("%w: overbought must be in (oversold,99], got %v", ErrInvalidParams, p.Overbought)
	}
	return &RSIReversal{p: p}, nil
}

func (s *RSIReversal) MinBars() int { return s.p.Period }

func (s *RSIReversal) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.rsi == nil {
		s.rsi = CalcRSI(candles, s.p.Period)
	}
	if s.rsi[i] < s.p.Oversold {
		e.Buy(i, "RSI<30 超卖")
	} else if s.rsi[i] > s.p.Overbought {
		e.Sell(i, "RSI>70 超买")
	}
}
