package strategy

// This file generates golden fixtures by running each v1 strategy against a
// deterministic candle series. Run with:
//   go test -run TestGenerateGoldenFixtures -update
// Set the -update flag to write the JSONs; otherwise the test is a no-op.
//
// DELETE THIS FILE in Task 11 after v1 strategies are removed.

import (
	"encoding/json"
	"flag"
	"math"
	"os"
	"path/filepath"
	"testing"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

var updateGolden = flag.Bool("update", false, "write golden fixture JSONs")

// makeFixtureCandles produces 200 candles with a deterministic price/volume
// pattern that exercises buy/sell triggers across all 6 strategies.
//
//   - First 50: gentle uptrend (triggers MA crossover golden cross, RSI>70)
//   - Next 50: pullback then sideways (triggers RSI<30, bollinger touch)
//   - Next 50: sharp rally with rising volume (triggers volume_breakout)
//   - Last 50: oscillation (triggers MACD signals, triple_ma alignment changes)
func makeFixtureCandles() []marketDTO.KLineData {
	out := make([]marketDTO.KLineData, 200)
	base := 100.0
	for i := 0; i < 200; i++ {
		var close float64
		switch {
		case i < 50:
			close = base + float64(i)*0.5 // uptrend
		case i < 100:
			close = base + 25 - float64(i-50)*0.3 // pullback
		case i < 150:
			close = base + 10 + math.Pow(float64(i-100), 1.3) // rally
		default:
			close = base + 60 + 5*math.Sin(float64(i-150)*0.4) // oscillation
		}
		// Volume spikes during the rally phase to trigger volume_breakout.
		// Must clear 2× the trailing 20-day average; the running average
		// rises as the spike ages, so the spike level must exceed 2× the
		// pre-rally 100k baseline by a comfortable margin.
		vol := 100000.0
		if i >= 100 && i < 150 {
			vol = 500000.0
		}
		out[i] = marketDTO.KLineData{
			Time:   int64(i * 86400),
			Open:   close,
			High:   close * 1.01,
			Low:    close * 0.99,
			Close:  close,
			Volume: vol,
		}
	}
	return out
}

func writeGoldenFixture(t *testing.T, name string, data any) {
	t.Helper()
	if !*updateGolden {
		return
	}
	dir := "testdata"
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, name)
	bytes, err := json.MarshalIndent(data, "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, bytes, 0o644); err != nil {
		t.Fatal(err)
	}
	t.Logf("wrote %s (%d bytes)", path, len(bytes))
}

func TestGenerateGoldenFixtures(t *testing.T) {
	if !*updateGolden {
		t.Skip("pass -update to regenerate golden fixtures")
	}

	candles := makeFixtureCandles()
	writeGoldenFixture(t, "fixture_candles.json", candles)

	bp := taskDTO.BacktestParams{
		InitialCash:    1_000_000,
		CommissionRate: 0.0003,
		SlippageBP:     5,
	}

	// Each strategy is invoked through the v1 functions directly. After Task 11
	// removes the v1 functions, this file is deleted.
	cases := []struct {
		preset, file string
		taskParams   map[string]interface{}
	}{
		{"ma_crossover", "golden_ma_crossover.json", nil},
		{"rsi_reversal", "golden_rsi_reversal.json", nil},
		{"macd_signal", "golden_macd_signal.json", nil},
		{"bollinger_band", "golden_bollinger_band.json", nil},
		{"volume_breakout", "golden_volume_breakout.json", nil},
		{"triple_ma", "golden_triple_ma.json", nil},
	}
	for _, c := range cases {
		result, err := dispatchV1ForGolden(c.preset, candles, bp, c.taskParams)
		if err != nil {
			t.Fatalf("%s: %v", c.preset, err)
		}
		writeGoldenFixture(t, c.file, result)
	}
}

// dispatchV1ForGolden routes to the v1 strategy functions by preset ID.
// Mirrors the dispatcher.go switch but lives here so we can delete it
// independently when the migration completes.
func dispatchV1ForGolden(presetID string, candles []marketDTO.KLineData, bp taskDTO.BacktestParams, taskParams map[string]interface{}) (taskDTO.TaskResultResponse, error) {
	switch presetID {
	case "rsi_reversal":
		return RunRSIBacktest("golden", candles, bp, taskParams)
	case "macd_signal":
		return RunMACDBacktest("golden", candles, bp, taskParams)
	case "bollinger_band":
		return RunBollingerBacktest("golden", candles, bp, taskParams)
	case "volume_breakout":
		return RunVolumeBreakoutBacktest("golden", candles, bp, taskParams)
	case "triple_ma":
		return RunTripleMABacktest("golden", candles, bp, taskParams)
	default:
		return RunMABacktest("golden", candles, bp, taskParams)
	}
}
