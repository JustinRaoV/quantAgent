package strategy

import (
	"errors"
	"testing"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// noopStrategy is a test-only Strategy: it never trades. Used to drive
// RunBacktest happy-path tests without depending on real strategies.
type noopStrategy struct{}

func (noopStrategy) MinBars() int                                 { return 0 }
func (noopStrategy) OnCandle(int, []marketDTO.KLineData, *Engine) {}

func newNoopStrategy(_ map[string]any) (Strategy, error) { return noopStrategy{}, nil }

// makeMinimalCandles produces MinCandles candles at constant price.
// Just enough to clear the ErrInsufficientCandles guard in RunBacktest.
func makeMinimalCandles() []marketDTO.KLineData {
	out := make([]marketDTO.KLineData, MinCandles)
	for i := range out {
		out[i] = marketDTO.KLineData{Time: int64(i), Open: 100, High: 100, Low: 100, Close: 100, Volume: 1000}
	}
	return out
}

func TestRunBacktest_ErrInsufficientCandles(t *testing.T) {
	defer resetRegistry(t)()
	Register(Meta{ID: "noop"}, newNoopStrategy)

	short := []marketDTO.KLineData{{Close: 100}}
	_, err := RunBacktest("t", short, taskDTO.BacktestParams{InitialCash: 1000}, nil, "noop")
	if !errors.Is(err, ErrInsufficientCandles) {
		t.Errorf("got %v, want ErrInsufficientCandles", err)
	}
}

func TestRunBacktest_ErrUnknownStrategy(t *testing.T) {
	defer resetRegistry(t)()

	_, err := RunBacktest("t", makeMinimalCandles(), taskDTO.BacktestParams{InitialCash: 1000}, nil, "does_not_exist")
	if !errors.Is(err, ErrUnknownStrategy) {
		t.Errorf("got %v, want ErrUnknownStrategy", err)
	}
}

func TestRunBacktest_ErrInvalidParams(t *testing.T) {
	defer resetRegistry(t)()
	failingFactory := func(_ map[string]any) (Strategy, error) {
		return nil, errors.New("intentional factory failure")
	}
	Register(Meta{ID: "bad"}, failingFactory)

	_, err := RunBacktest("t", makeMinimalCandles(), taskDTO.BacktestParams{InitialCash: 1000}, nil, "bad")
	if err == nil {
		t.Fatal("expected error from failing factory")
	}
	// The factory's error is returned directly (not wrapped in ErrInvalidParams here);
	// individual strategy factories wrap with ErrInvalidParams themselves.
}

func TestRunBacktest_DefaultPresetIDApplied(t *testing.T) {
	defer resetRegistry(t)()
	Register(Meta{ID: DefaultPresetID, DisplayName: "default"}, newNoopStrategy)

	// Empty presetID should be coerced to DefaultPresetID.
	_, err := RunBacktest("t", makeMinimalCandles(), taskDTO.BacktestParams{InitialCash: 1000}, nil, "")
	if err != nil {
		t.Errorf("empty presetID should fall back to DefaultPresetID, got %v", err)
	}
}

func TestRunBacktest_HappyPath_NoopStrategy(t *testing.T) {
	defer resetRegistry(t)()
	Register(Meta{ID: "noop", DisplayName: "Noop"}, newNoopStrategy)

	res, err := RunBacktest("t-1", makeMinimalCandles(), taskDTO.BacktestParams{InitialCash: 1_000_000}, nil, "noop")
	if err != nil {
		t.Fatalf("got %v, want nil", err)
	}
	if res.TaskID != "t-1" {
		t.Errorf("TaskID: got %q, want t-1", res.TaskID)
	}
	if res.Status != "done" {
		t.Errorf("Status: got %q, want done", res.Status)
	}
	if res.StrategyName != "Noop" {
		t.Errorf("StrategyName: got %q, want Noop", res.StrategyName)
	}
	if len(res.EquityCurve) != MinCandles {
		t.Errorf("EquityCurve length: got %d, want %d", len(res.EquityCurve), MinCandles)
	}
	// Noop never trades → no trades, return ≈ 0.
	if len(res.Trades) != 0 {
		t.Errorf("Trades: got %d, want 0", len(res.Trades))
	}
}
