package strategy

import (
	"math"
	"testing"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

// makeCandles builds a slice of KLineData from a slice of close prices.
// Used to construct test fixtures with known SMA/EMA outputs.
func makeCandles(closes []float64) []marketDTO.KLineData {
	out := make([]marketDTO.KLineData, len(closes))
	for i, c := range closes {
		out[i] = marketDTO.KLineData{Close: c, High: c, Low: c, Open: c, Volume: 1000, Time: int64(i * 86400)}
	}
	return out
}

func TestSMA(t *testing.T) {
	tests := []struct {
		name   string
		closes []float64
		window int
		want   []float64 // NaN positions use math.NaN()
	}{
		{
			name:   "window=3 over 5 values",
			closes: []float64{1, 2, 3, 4, 5},
			window: 3,
			want:   []float64{math.NaN(), math.NaN(), 2, 3, 4},
		},
		{
			name:   "window=1 = identity",
			closes: []float64{10, 20, 30},
			window: 1,
			want:   []float64{10, 20, 30},
		},
		{
			name:   "window=0 returns all NaN",
			closes: []float64{1, 2, 3},
			window: 0,
			want:   []float64{math.NaN(), math.NaN(), math.NaN()},
		},
		{
			name:   "window > len returns all NaN",
			closes: []float64{1, 2, 3},
			window: 5,
			want:   []float64{math.NaN(), math.NaN(), math.NaN()},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := SMA(makeCandles(tt.closes), tt.window)
			if len(got) != len(tt.want) {
				t.Fatalf("len mismatch: got %d, want %d", len(got), len(tt.want))
			}
			for i := range got {
				if math.IsNaN(tt.want[i]) {
					if !math.IsNaN(got[i]) {
						t.Errorf("[%d]: got %v, want NaN", i, got[i])
					}
					continue
				}
				if math.Abs(got[i]-tt.want[i]) > 1e-9 {
					t.Errorf("[%d]: got %v, want %v", i, got[i], tt.want[i])
				}
			}
		})
	}
}

func TestEMA(t *testing.T) {
	// EMA(period=3) of [1,2,3,4,5] with factor = 2/(3+1) = 0.5
	// out[0] = 1
	// out[1] = (2-1)*0.5 + 1 = 1.5
	// out[2] = (3-1.5)*0.5 + 1.5 = 2.25
	// out[3] = (4-2.25)*0.5 + 2.25 = 3.125
	// out[4] = (5-3.125)*0.5 + 3.125 = 4.0625
	got := EMA([]float64{1, 2, 3, 4, 5}, 3)
	want := []float64{1, 1.5, 2.25, 3.125, 4.0625}
	if len(got) != len(want) {
		t.Fatalf("len mismatch: got %d, want %d", len(got), len(want))
	}
	for i := range got {
		if math.Abs(got[i]-want[i]) > 1e-9 {
			t.Errorf("[%d]: got %v, want %v", i, got[i], want[i])
		}
	}

	// Edge: empty input
	if got := EMA([]float64{}, 3); got != nil {
		t.Errorf("empty input: want nil, got %v", got)
	}
}

func TestCalcRSI(t *testing.T) {
	// All-rising series: gains > 0, losses = 0 → RSI = 100
	closes := []float64{1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16}
	rsi := CalcRSI(makeCandles(closes), 14)
	for i := 14; i < len(rsi); i++ {
		if rsi[i] != 100 {
			t.Errorf("all-rising RSI[%d]: got %v, want 100", i, rsi[i])
		}
	}

	// Insufficient data: should not panic and return zeros for early indices.
	short := CalcRSI(makeCandles([]float64{1, 2, 3}), 14)
	if len(short) != 3 {
		t.Errorf("short series: len got %d, want 3", len(short))
	}
}

func TestCalcMACD(t *testing.T) {
	// Constant series → DIF = 0, DEA = 0
	closes := make([]float64, 50)
	for i := range closes {
		closes[i] = 100
	}
	dif, dea := CalcMACD(closes)
	for i := 30; i < len(dif); i++ {
		if math.Abs(dif[i]) > 1e-9 {
			t.Errorf("constant series DIF[%d]: got %v, want 0", i, dif[i])
		}
		if math.Abs(dea[i]) > 1e-9 {
			t.Errorf("constant series DEA[%d]: got %v, want 0", i, dea[i])
		}
	}
}

func TestCalcSharpe(t *testing.T) {
	// Empty input
	if got := CalcSharpe(nil); got != 0 {
		t.Errorf("nil: got %v, want 0", got)
	}
	// Zero-variance series
	if got := CalcSharpe([]float64{0.01, 0.01, 0.01}); got != 0 {
		t.Errorf("zero variance: got %v, want 0", got)
	}
	// Positive constant returns: mean > 0, std > 0 → positive Sharpe
	got := CalcSharpe([]float64{0.01, 0.02, 0.01, 0.02, 0.01})
	if got <= 0 {
		t.Errorf("positive returns: got %v, want > 0", got)
	}
}

func TestRound(t *testing.T) {
	tests := []struct {
		v     float64
		scale int
		want  float64
	}{
		{1.234567, 2, 1.23},
		{1.235, 2, 1.24}, // half-away-from-zero (note: 1.235 is not exact in float64)
		{0.0, 4, 0.0},
		{-1.235, 2, -1.24},
	}
	for _, tt := range tests {
		got := Round(tt.v, tt.scale)
		if math.Abs(got-tt.want) > 1e-9 {
			t.Errorf("Round(%v, %d): got %v, want %v", tt.v, tt.scale, got, tt.want)
		}
	}
}
