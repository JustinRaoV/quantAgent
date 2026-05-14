package strategy

import (
	"errors"
	"testing"

	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

func TestNewKDJ_BadParams(t *testing.T) {
	_, err := NewKDJ(map[string]any{"n": 0})
	if !errors.Is(err, ErrInvalidParams) {
		t.Errorf("got %v, want ErrInvalidParams", err)
	}
}

func TestNewKDJ_Defaults(t *testing.T) {
	s, err := NewKDJ(nil)
	if err != nil {
		t.Fatal(err)
	}
	k := s.(*KDJ)
	if k.p.N != 9 || k.p.KPeriod != 3 || k.p.DPeriod != 3 {
		t.Errorf("defaults: got %+v, want {9,3,3}", k.p)
	}
	if s.MinBars() != 9 {
		t.Errorf("MinBars: got %d, want 9", s.MinBars())
	}
}

func TestKDJ_RegisteredAndDispatchable(t *testing.T) {
	// Verifies the spec claim: just adding the file + init() is enough.
	if _, err := Get("kdj"); err != nil {
		t.Errorf("kdj not registered: %v", err)
	}
	meta := MetaOf("kdj")
	if meta.ID != "kdj" {
		t.Errorf("Meta not registered: got %+v", meta)
	}
}

func TestKDJ_RunBacktestEndToEnd(t *testing.T) {
	// Runs through strategy.RunBacktest — proves the new strategy works through
	// the real entry point with no dispatcher edits required.
	candles := loadFixtureCandles(t)
	bp := taskDTO.BacktestParams{InitialCash: 1_000_000, CommissionRate: 0.0003, SlippageBP: 5}
	result, err := RunBacktest("kdj-test", candles, bp, nil, "kdj")
	if err != nil {
		t.Fatalf("RunBacktest: %v", err)
	}
	if result.Status != "done" {
		t.Errorf("status: got %q, want done", result.Status)
	}
	if len(result.EquityCurve) == 0 {
		t.Error("EquityCurve is empty")
	}
}
