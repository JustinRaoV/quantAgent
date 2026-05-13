package strategy

import (
	"errors"
	"testing"

	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

func TestNewBollingerBand_BadParams(t *testing.T) {
	tests := []struct {
		name string
		raw  map[string]any
	}{
		{"period zero", map[string]any{"period": 0}},
		{"multiplier negative", map[string]any{"multiplier": -1.0}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NewBollingerBand(tt.raw)
			if !errors.Is(err, ErrInvalidParams) {
				t.Errorf("got %v, want ErrInvalidParams", err)
			}
		})
	}
}

func TestNewBollingerBand_Defaults(t *testing.T) {
	s, err := NewBollingerBand(nil)
	if err != nil {
		t.Fatal(err)
	}
	b := s.(*BollingerBand)
	if b.p.Period != 20 || b.p.Multiplier != 2.0 {
		t.Errorf("defaults: got %+v, want {20,2.0}", b.p)
	}
	if s.MinBars() != 20 {
		t.Errorf("MinBars: got %d, want 20", s.MinBars())
	}
}

func TestBollingerBandGolden(t *testing.T) {
	candles := loadFixtureCandles(t)
	want := loadGolden(t, "bollinger_band")

	strat, err := NewBollingerBand(nil)
	if err != nil {
		t.Fatal(err)
	}
	bp := taskDTO.BacktestParams{InitialCash: 1_000_000, CommissionRate: 0.0003, SlippageBP: 5}
	engine := NewEngine(candles, bp)
	got := engine.Run(strat).Finalize("golden", "布林带突破")

	assertResultMatchesGolden(t, got, want)
}
