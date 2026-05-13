package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "volume_breakout",
		DisplayName: "放量突破",
		Description: "价格突破20日最高价且成交量达到20日均量的2倍时买入，跌破10日均线时卖出。",
		Category:    "突破策略",
		Params: map[string]ParamSpec{
			"period":         {Default: 20, Label: "突破窗口", Min: 5, Max: 60},
			"vol_multiplier": {Default: 2.0, Label: "量比阈值", Min: 1.0, Max: 10.0},
			"exit_ma_period": {Default: 10, Label: "退出MA周期", Min: 3, Max: 60},
		},
	}, NewVolumeBreakout)
}

type VolumeBreakoutParams struct {
	Period        int     `mapstructure:"period"`
	VolMultiplier float64 `mapstructure:"vol_multiplier"`
	ExitMAPeriod  int     `mapstructure:"exit_ma_period"`
}

type VolumeBreakout struct {
	p      VolumeBreakoutParams
	exitMA []float64
}

func NewVolumeBreakout(raw map[string]any) (Strategy, error) {
	p := VolumeBreakoutParams{Period: 20, VolMultiplier: 2.0, ExitMAPeriod: 10}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.Period < 5 || p.Period > 60 {
		return nil, fmt.Errorf("%w: period must be in [5,60], got %d", ErrInvalidParams, p.Period)
	}
	if p.VolMultiplier < 1.0 || p.VolMultiplier > 10.0 {
		return nil, fmt.Errorf("%w: vol_multiplier must be in [1.0,10.0], got %v", ErrInvalidParams, p.VolMultiplier)
	}
	if p.ExitMAPeriod < 3 || p.ExitMAPeriod > 60 {
		return nil, fmt.Errorf("%w: exit_ma_period must be in [3,60], got %d", ErrInvalidParams, p.ExitMAPeriod)
	}
	return &VolumeBreakout{p: p}, nil
}

func (s *VolumeBreakout) MinBars() int {
	if s.p.Period > s.p.ExitMAPeriod {
		return s.p.Period
	}
	return s.p.ExitMAPeriod
}

func (s *VolumeBreakout) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.exitMA == nil {
		s.exitMA = SMA(candles, s.p.ExitMAPeriod)
	}

	// Compute period-window highest high and average volume (excluding the
	// current candle, matching v1 semantics: j ranges [i-period, i)).
	highest := candles[i-s.p.Period].High
	volSum := 0.0
	for j := i - s.p.Period; j < i; j++ {
		if candles[j].High > highest {
			highest = candles[j].High
		}
		volSum += candles[j].Volume
	}
	avgVol := volSum / float64(s.p.Period)

	if candles[i].Close > highest && candles[i].Volume > avgVol*s.p.VolMultiplier {
		e.Buy(i, "放量突破20日新高")
	}
	// v2 drops the v1 `e.shares > 0` guard — Engine.Sell is idempotent.
	if !math.IsNaN(s.exitMA[i]) && candles[i].Close < s.exitMA[i] {
		e.Sell(i, "跌破MA10")
	}
}
