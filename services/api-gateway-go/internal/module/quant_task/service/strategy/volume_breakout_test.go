package strategy

import (
	"errors"
	"testing"

	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

func TestNewVolumeBreakout_BadParams(t *testing.T) {
	tests := []struct {
		name string
		raw  map[string]any
	}{
		{"period zero", map[string]any{"period": 0}},
		{"vol_multiplier zero", map[string]any{"vol_multiplier": 0.0}},
		{"exit_ma_period zero", map[string]any{"exit_ma_period": 0}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NewVolumeBreakout(tt.raw)
			if !errors.Is(err, ErrInvalidParams) {
				t.Errorf("got %v, want ErrInvalidParams", err)
			}
		})
	}
}

func TestNewVolumeBreakout_Defaults(t *testing.T) {
	s, err := NewVolumeBreakout(nil)
	if err != nil {
		t.Fatal(err)
	}
	v := s.(*VolumeBreakout)
	if v.p.Period != 20 || v.p.VolMultiplier != 2.0 || v.p.ExitMAPeriod != 10 {
		t.Errorf("defaults: got %+v, want {20,2.0,10}", v.p)
	}
	// MinBars = max(Period, ExitMAPeriod) = 20
	if s.MinBars() != 20 {
		t.Errorf("MinBars: got %d, want 20", s.MinBars())
	}
}

func TestVolumeBreakoutGolden(t *testing.T) {
	candles := loadFixtureCandles(t)
	want := loadGolden(t, "volume_breakout")

	strat, err := NewVolumeBreakout(nil)
	if err != nil {
		t.Fatal(err)
	}
	bp := taskDTO.BacktestParams{InitialCash: 1_000_000, CommissionRate: 0.0003, SlippageBP: 5}
	engine := NewEngine(candles, bp)
	got := engine.Run(strat).Finalize("golden", "放量突破")

	assertResultMatchesGolden(t, got, want)
}
