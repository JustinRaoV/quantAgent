package strategy

import (
	"errors"
	"testing"

	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

func TestNewMACDSignal_BadParams(t *testing.T) {
	tests := []struct {
		name string
		raw  map[string]any
	}{
		{"fast >= slow", map[string]any{"fast": 26, "slow": 12}},
		{"signal zero", map[string]any{"signal": 0}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NewMACDSignal(tt.raw)
			if !errors.Is(err, ErrInvalidParams) {
				t.Errorf("got %v, want ErrInvalidParams", err)
			}
		})
	}
}

func TestNewMACDSignal_Defaults(t *testing.T) {
	s, err := NewMACDSignal(nil)
	if err != nil {
		t.Fatal(err)
	}
	m := s.(*MACDSignal)
	if m.p.Fast != 12 || m.p.Slow != 26 || m.p.Signal != 9 {
		t.Errorf("defaults: got %+v, want {12,26,9}", m.p)
	}
	if s.MinBars() != 26 {
		t.Errorf("MinBars: got %d, want 26", s.MinBars())
	}
}

func TestMACDSignalGolden(t *testing.T) {
	candles := loadFixtureCandles(t)
	want := loadGolden(t, "macd_signal")

	strat, err := NewMACDSignal(nil)
	if err != nil {
		t.Fatal(err)
	}
	bp := taskDTO.BacktestParams{InitialCash: 1_000_000, CommissionRate: 0.0003, SlippageBP: 5}
	engine := NewEngine(candles, bp)
	got := engine.Run(strat).Finalize("golden", "MACD 金叉死叉")

	assertResultMatchesGolden(t, got, want)
}
