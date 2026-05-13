package strategy

import (
	"errors"
	"testing"

	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

func TestNewTripleMA_BadParams(t *testing.T) {
	tests := []struct {
		name string
		raw  map[string]any
	}{
		{"short >= medium", map[string]any{"short_ma": 10, "medium_ma": 10, "long_ma": 30}},
		{"medium >= long", map[string]any{"short_ma": 5, "medium_ma": 30, "long_ma": 30}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NewTripleMA(tt.raw)
			if !errors.Is(err, ErrInvalidParams) {
				t.Errorf("got %v, want ErrInvalidParams", err)
			}
		})
	}
}

func TestNewTripleMA_Defaults(t *testing.T) {
	s, err := NewTripleMA(nil)
	if err != nil {
		t.Fatal(err)
	}
	tm := s.(*TripleMA)
	if tm.p.ShortMA != 5 || tm.p.MediumMA != 10 || tm.p.LongMA != 30 {
		t.Errorf("defaults: got %+v, want {5,10,30}", tm.p)
	}
	if s.MinBars() != 30 {
		t.Errorf("MinBars: got %d, want 30", s.MinBars())
	}
}

func TestTripleMAGolden(t *testing.T) {
	candles := loadFixtureCandles(t)
	want := loadGolden(t, "triple_ma")

	strat, err := NewTripleMA(nil)
	if err != nil {
		t.Fatal(err)
	}
	bp := taskDTO.BacktestParams{InitialCash: 1_000_000, CommissionRate: 0.0003, SlippageBP: 5}
	engine := NewEngine(candles, bp)
	got := engine.Run(strat).Finalize("golden", "三均线系统 (MA5/MA10/MA30)")

	assertResultMatchesGolden(t, got, want)
}
