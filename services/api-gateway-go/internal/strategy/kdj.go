package strategy

import (
	"fmt"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "kdj",
		DisplayName: "KDJ 随机指标",
		Description: "K线下穿D线时卖出（高位死叉），K上穿D时买入（低位金叉）。震荡指标，捕捉短期反转。",
		Category:    "震荡反转",
		Params: map[string]ParamSpec{
			"n":        {Default: 9, Label: "回看窗口", Min: 3, Max: 60},
			"k_period": {Default: 3, Label: "K平滑周期", Min: 1, Max: 20},
			"d_period": {Default: 3, Label: "D平滑周期", Min: 1, Max: 20},
		},
	}, NewKDJ)
}

type KDJParams struct {
	N       int `mapstructure:"n"`
	KPeriod int `mapstructure:"k_period"`
	DPeriod int `mapstructure:"d_period"`
}

type KDJ struct {
	p       KDJParams
	k, d, j []float64
}

func NewKDJ(raw map[string]any) (Strategy, error) {
	p := KDJParams{N: 9, KPeriod: 3, DPeriod: 3}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.N < 3 || p.N > 60 {
		return nil, fmt.Errorf("%w: n must be in [3,60], got %d", ErrInvalidParams, p.N)
	}
	if p.KPeriod < 1 || p.KPeriod > 20 {
		return nil, fmt.Errorf("%w: k_period must be in [1,20], got %d", ErrInvalidParams, p.KPeriod)
	}
	if p.DPeriod < 1 || p.DPeriod > 20 {
		return nil, fmt.Errorf("%w: d_period must be in [1,20], got %d", ErrInvalidParams, p.DPeriod)
	}
	return &KDJ{p: p}, nil
}

func (s *KDJ) MinBars() int { return s.p.N }

func (s *KDJ) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.k == nil {
		s.k, s.d, s.j = CalcKDJ(candles, s.p.N, s.p.KPeriod, s.p.DPeriod)
	}
	if i == 0 {
		return
	}
	// Golden cross at low levels: K crosses above D and J < 50.
	if s.k[i-1] <= s.d[i-1] && s.k[i] > s.d[i] && s.j[i] < 50 {
		e.Buy(i, "KDJ低位金叉")
	}
	// Death cross at high levels: K crosses below D and J > 50.
	if s.k[i-1] >= s.d[i-1] && s.k[i] < s.d[i] && s.j[i] > 50 {
		e.Sell(i, "KDJ高位死叉")
	}
}
