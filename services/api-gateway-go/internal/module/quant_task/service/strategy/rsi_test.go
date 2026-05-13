package strategy

import (
	"errors"
	"testing"

	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

func TestNewRSIReversal_BadParams(t *testing.T) {
	tests := []struct {
		name string
		raw  map[string]any
	}{
		{"period zero", map[string]any{"period": 0}},
		{"oversold > 100", map[string]any{"oversold": 110}},
		{"overbought < oversold", map[string]any{"oversold": 80, "overbought": 20}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NewRSIReversal(tt.raw)
			if !errors.Is(err, ErrInvalidParams) {
				t.Errorf("got %v, want ErrInvalidParams", err)
			}
		})
	}
}

func TestNewRSIReversal_Defaults(t *testing.T) {
	s, err := NewRSIReversal(nil)
	if err != nil {
		t.Fatal(err)
	}
	r := s.(*RSIReversal)
	if r.p.Period != 14 || r.p.Oversold != 30 || r.p.Overbought != 70 {
		t.Errorf("defaults: got %+v, want {14,30,70}", r.p)
	}
	if s.MinBars() != 14 {
		t.Errorf("MinBars: got %d, want 14", s.MinBars())
	}
}

func TestRSIReversalGolden(t *testing.T) {
	candles := loadFixtureCandles(t)
	want := loadGolden(t, "rsi_reversal")

	strat, err := NewRSIReversal(nil)
	if err != nil {
		t.Fatal(err)
	}
	bp := taskDTO.BacktestParams{InitialCash: 1_000_000, CommissionRate: 0.0003, SlippageBP: 5}
	engine := NewEngine(candles, bp)
	got := engine.Run(strat).Finalize("golden", "RSI 超买超卖反转")

	assertResultMatchesGolden(t, got, want)
}
