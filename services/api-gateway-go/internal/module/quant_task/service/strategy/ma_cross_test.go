package strategy

import (
	"encoding/json"
	"errors"
	"math"
	"os"
	"path/filepath"
	"testing"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// loadFixtureCandles reads testdata/fixture_candles.json shared by all golden tests.
func loadFixtureCandles(t *testing.T) []marketDTO.KLineData {
	t.Helper()
	bytes, err := os.ReadFile(filepath.Join("testdata", "fixture_candles.json"))
	if err != nil {
		t.Fatal(err)
	}
	var candles []marketDTO.KLineData
	if err := json.Unmarshal(bytes, &candles); err != nil {
		t.Fatal(err)
	}
	return candles
}

// loadGolden reads testdata/golden_<name>.json into a TaskResultResponse.
func loadGolden(t *testing.T, name string) taskDTO.TaskResultResponse {
	t.Helper()
	bytes, err := os.ReadFile(filepath.Join("testdata", "golden_"+name+".json"))
	if err != nil {
		t.Fatal(err)
	}
	var got taskDTO.TaskResultResponse
	if err := json.Unmarshal(bytes, &got); err != nil {
		t.Fatal(err)
	}
	return got
}

// assertResultMatchesGolden compares a v2 result against the captured v1 golden,
// applying the tolerances spelled out in the spec's Acceptance Criteria.
func assertResultMatchesGolden(t *testing.T, got, want taskDTO.TaskResultResponse) {
	t.Helper()

	if len(got.Trades) != len(want.Trades) {
		t.Fatalf("trade count: got %d, want %d", len(got.Trades), len(want.Trades))
	}
	for i := range got.Trades {
		gt, wt := got.Trades[i], want.Trades[i]
		if gt.Time != wt.Time {
			t.Errorf("trade[%d].Time: got %d, want %d", i, gt.Time, wt.Time)
		}
		if gt.Action != wt.Action {
			t.Errorf("trade[%d].Action: got %q, want %q", i, gt.Action, wt.Action)
		}
		if gt.Reason != wt.Reason {
			t.Errorf("trade[%d].Reason: got %q, want %q", i, gt.Reason, wt.Reason)
		}
		if math.Abs(gt.Price-wt.Price) > 0.01 {
			t.Errorf("trade[%d].Price: got %v, want %v (±0.01)", i, gt.Price, wt.Price)
		}
		if math.Abs(gt.Shares-wt.Shares) > 0.01 {
			t.Errorf("trade[%d].Shares: got %v, want %v (±0.01)", i, gt.Shares, wt.Shares)
		}
	}
	gm, wm := got.Metrics, want.Metrics
	if math.Abs(gm.TotalReturnPct-wm.TotalReturnPct) > 0.001 {
		t.Errorf("TotalReturnPct: got %v, want %v (±0.001)", gm.TotalReturnPct, wm.TotalReturnPct)
	}
	if math.Abs(gm.MaxDrawdownPct-wm.MaxDrawdownPct) > 0.001 {
		t.Errorf("MaxDrawdownPct: got %v, want %v (±0.001)", gm.MaxDrawdownPct, wm.MaxDrawdownPct)
	}
	if math.Abs(gm.SharpeRatio-wm.SharpeRatio) > 0.001 {
		t.Errorf("SharpeRatio: got %v, want %v (±0.001)", gm.SharpeRatio, wm.SharpeRatio)
	}
	if math.Abs(gm.WinRatePct-wm.WinRatePct) > 0.001 {
		t.Errorf("WinRatePct: got %v, want %v (±0.001)", gm.WinRatePct, wm.WinRatePct)
	}
	if gm.TradeCount != wm.TradeCount {
		t.Errorf("TradeCount: got %d, want %d", gm.TradeCount, wm.TradeCount)
	}
}

// --- Factory validation tests ---

func TestNewMACrossover_BadParams(t *testing.T) {
	tests := []struct {
		name string
		raw  map[string]any
	}{
		{"short_ma below min", map[string]any{"short_ma": 1, "long_ma": 10}},
		{"short_ma above max", map[string]any{"short_ma": 200, "long_ma": 250}},
		{"short_ma >= long_ma", map[string]any{"short_ma": 20, "long_ma": 20}},
		{"long_ma above max", map[string]any{"short_ma": 5, "long_ma": 300}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NewMACrossover(tt.raw)
			if !errors.Is(err, ErrInvalidParams) {
				t.Errorf("got %v, want ErrInvalidParams", err)
			}
		})
	}
}

func TestNewMACrossover_DefaultsApplied(t *testing.T) {
	s, err := NewMACrossover(nil)
	if err != nil {
		t.Fatalf("got error %v, want nil with defaults", err)
	}
	mc := s.(*MACrossover)
	if mc.p.ShortMA != 5 || mc.p.LongMA != 20 {
		t.Errorf("defaults: got short=%d long=%d, want short=5 long=20", mc.p.ShortMA, mc.p.LongMA)
	}
	if s.MinBars() != 20 {
		t.Errorf("MinBars: got %d, want 20", s.MinBars())
	}
}

// --- Golden test: v2 must produce the same result as v1 captured by Task 4 ---

func TestMACrossoverGolden(t *testing.T) {
	candles := loadFixtureCandles(t)
	want := loadGolden(t, "ma_crossover")

	strat, err := NewMACrossover(nil)
	if err != nil {
		t.Fatal(err)
	}
	bp := taskDTO.BacktestParams{InitialCash: 1_000_000, CommissionRate: 0.0003, SlippageBP: 5}
	engine := NewEngine(candles, bp)
	got := engine.Run(strat).Finalize("golden", "双均线交叉 (MA5/MA20)")

	assertResultMatchesGolden(t, got, want)
}
