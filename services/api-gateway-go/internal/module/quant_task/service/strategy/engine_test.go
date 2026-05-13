package strategy

import (
	"testing"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// makeEngineTestCandles builds a 50-candle series with a known shape:
// flat at 100 for 25 bars, then ramp +1 per bar to 125.
func makeEngineTestCandles() []marketDTO.KLineData {
	out := make([]marketDTO.KLineData, 50)
	for i := 0; i < 25; i++ {
		out[i] = marketDTO.KLineData{Time: int64(i * 86400), Open: 100, High: 100, Low: 100, Close: 100, Volume: 1000}
	}
	for i := 25; i < 50; i++ {
		p := 100.0 + float64(i-24)
		out[i] = marketDTO.KLineData{Time: int64(i * 86400), Open: p, High: p, Low: p, Close: p, Volume: 1000}
	}
	return out
}

func TestEngineBuy_RefusedWhenAlreadyHoldingPosition(t *testing.T) {
	e := NewEngine(makeEngineTestCandles(), taskDTO.BacktestParams{InitialCash: 100_000})
	e.Buy(0, "first")
	first := len(e.trades)
	e.Buy(1, "second")
	if len(e.trades) != first {
		t.Errorf("Buy while holding should be a no-op; got %d trades, want %d", len(e.trades), first)
	}
}

func TestEngineBuy_RefusedOnLimitUpBar(t *testing.T) {
	candles := makeEngineTestCandles()
	// candle[1]: high == low (一字), close 10% above prev.
	candles[1] = marketDTO.KLineData{Time: 86400, Open: 110, High: 110, Low: 110, Close: 110, Volume: 1000}
	e := NewEngine(candles, taskDTO.BacktestParams{InitialCash: 100_000})
	e.Buy(1, "limit-up")
	if len(e.trades) != 0 {
		t.Errorf("Buy on limit-up bar should be a no-op; got %d trades", len(e.trades))
	}
}

func TestEngineSell_RefusedWhenNoPosition(t *testing.T) {
	e := NewEngine(makeEngineTestCandles(), taskDTO.BacktestParams{InitialCash: 100_000})
	e.Sell(5, "no-pos")
	if len(e.trades) != 0 {
		t.Errorf("Sell with no position should be a no-op; got %d trades", len(e.trades))
	}
}

func TestEngineSell_RefusedOnLimitDownBar(t *testing.T) {
	candles := makeEngineTestCandles()
	// candle[1]: high == low, close 10% below prev.
	candles[1] = marketDTO.KLineData{Time: 86400, Open: 90, High: 90, Low: 90, Close: 90, Volume: 1000}
	e := NewEngine(candles, taskDTO.BacktestParams{InitialCash: 100_000})
	e.Buy(0, "open")
	tradesAfterBuy := len(e.trades)
	e.Sell(1, "limit-down")
	if len(e.trades) != tradesAfterBuy {
		t.Errorf("Sell on limit-down should be a no-op; got %d trades, want %d", len(e.trades), tradesAfterBuy)
	}
}

func TestEngineSell_AllowedOnLimitDownAtEndOfData(t *testing.T) {
	candles := makeEngineTestCandles()
	candles[1] = marketDTO.KLineData{Time: 86400, Open: 90, High: 90, Low: 90, Close: 90, Volume: 1000}
	e := NewEngine(candles, taskDTO.BacktestParams{InitialCash: 100_000})
	e.Buy(0, "open")
	tradesAfterBuy := len(e.trades)
	e.Sell(1, "end_of_data") // special reason bypasses the limit-down guard
	if len(e.trades) != tradesAfterBuy+1 {
		t.Errorf("Sell with reason=end_of_data should bypass limit-down; got %d trades, want %d", len(e.trades), tradesAfterBuy+1)
	}
}

func TestEngineCheckTPSL_TakeProfitTriggers(t *testing.T) {
	candles := makeEngineTestCandles() // 100 → 125 ramp at index 25..49
	bp := taskDTO.BacktestParams{InitialCash: 100_000, TakeProfitPct: 10} // sell at +10%
	e := NewEngine(candles, bp)
	e.Buy(20, "open at 100")
	// Walk forward; CheckTPSL should fire when price reaches 110.
	triggered := false
	for i := 21; i < len(candles); i++ {
		if e.CheckTPSL(i) {
			triggered = true
			break
		}
	}
	if !triggered {
		t.Error("expected take-profit to trigger as price ramps from 100 to 125")
	}
}

func TestEngineCheckTPSL_StopLossTriggers(t *testing.T) {
	candles := makeEngineTestCandles()
	// Modify: ramp UP the first 25 then DROP back to 90 by index 30.
	for i := 25; i < 30; i++ {
		p := 100.0 - float64(i-24)*2 // 98, 96, 94, 92, 90
		candles[i] = marketDTO.KLineData{Time: int64(i * 86400), Open: p, High: p, Low: p, Close: p, Volume: 1000}
	}
	bp := taskDTO.BacktestParams{InitialCash: 100_000, StopLossPct: 5}
	e := NewEngine(candles, bp)
	e.Buy(24, "open at 100")
	triggered := false
	for i := 25; i < 30; i++ {
		if e.CheckTPSL(i) {
			triggered = true
			break
		}
	}
	if !triggered {
		t.Error("expected stop-loss to trigger as price drops from 100 to 90")
	}
}

func TestEngineFinalize_AutoClosesOpenPosition(t *testing.T) {
	candles := makeEngineTestCandles()
	e := NewEngine(candles, taskDTO.BacktestParams{InitialCash: 100_000})
	e.Buy(10, "open")
	for i := range candles {
		e.RecordEquity(i)
	}
	result := e.Finalize("test", "test-strategy")
	// The last trade should be the auto-close sell with reason "end_of_data".
	if len(result.Trades) < 2 {
		t.Fatalf("expected open + close trades, got %d", len(result.Trades))
	}
	last := result.Trades[len(result.Trades)-1]
	if last.Action != "sell" || last.Reason != "end_of_data" {
		t.Errorf("auto-close trade: got action=%s reason=%s, want sell/end_of_data", last.Action, last.Reason)
	}
}

func TestEngineMaxPositionPct_LimitsNotional(t *testing.T) {
	candles := makeEngineTestCandles()
	bp := taskDTO.BacktestParams{InitialCash: 100_000, MaxPositionPct: 50}
	e := NewEngine(candles, bp)
	e.Buy(0, "open")
	if len(e.trades) != 1 {
		t.Fatal("expected one buy trade")
	}
	// With maxPosPct=50, only 50,000 of cash should be deployed (minus fees).
	if e.cash > 50_000+10 {
		t.Errorf("expected cash ≈ 50,000 after capped buy, got %v", e.cash)
	}
}
