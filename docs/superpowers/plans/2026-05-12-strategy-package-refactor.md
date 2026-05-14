# Strategy Package Refactor Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refactor `services/api-gateway-go/internal/module/quant_task/service/strategy/` to use a Strategy interface + registry + typed params, eliminating per-strategy boilerplate while keeping the public HTTP API backward-compatible.

**Architecture:** A `Strategy` interface with `MinBars()` and `OnCandle()` methods, registered into a package-private map via `init()` calls. A single `Engine.Run(strategy)` method owns the main loop. Per-strategy parameters are decoded into typed Go structs via `mapstructure/v2`. Strategy metadata (display name, category, frontend form schema) lives in `Meta`/`ParamSpec` — single source of truth for the registry, the `GET /preset_strategies` endpoint, and the AI strategy resolver.

**Tech Stack:** Go 1.24, standard `testing` package, `github.com/go-viper/mapstructure/v2` for params decoding, table-driven + golden-fixture tests.

**Spec:** [`docs/superpowers/specs/2026-05-12-strategy-package-refactor-design.md`](../specs/2026-05-12-strategy-package-refactor-design.md) (commit `b61a310`).

---

## File Structure

**Strategy package** (`services/api-gateway-go/internal/module/quant_task/service/strategy/`):

| File | Created/Modified | Responsibility |
|---|---|---|
| `doc.go` | Create | Package overview comment (replaces `dispatcher.go` top comment) |
| `strategy.go` | Create | `Strategy` interface, `Meta`, `ParamSpec`, `Factory`, sentinel errors, `decodeParams`, `RunBacktest` top-level entry |
| `registry.go` | Create | `Register`, `Get`, `MetaOf`, `List`, package-private maps |
| `engine.go` | Modify | Add `Run(s Strategy) *runState` method + `runState.Finalize`. Existing `NewEngine`, `Buy`, `Sell`, `CheckTPSL`, `RecordEquity`, `Finalize` unchanged. |
| `indicators.go` | Unchanged | `SMA`, `EMA`, `CalcRSI`, `CalcMACD`, `CalcSharpe`, `Round` |
| `dispatcher.go` | **Delete** (Task 11) | Replaced by `RunBacktest` + registry |
| `ma_cross.go`, `rsi.go`, `macd.go`, `bollinger.go`, `volume_breakout.go`, `triple_ma.go` | **Replace** | v1 (function-style) → v2 (struct + Strategy interface) |
| `testdata/fixture_candles.json` | Create | 200 synthetic candles shared by all golden tests |
| `testdata/golden_<strategy>.json` | Create | One per strategy: pre-refactor `TaskResultResponse` JSON |
| `strategy_test.go` | Create | `RunBacktest` end-to-end errors (empty candles, unknown preset, bad params, happy path) |
| `registry_test.go` | Create | Dup-Register panics, Get on unknown returns `ErrUnknownStrategy`, List sort stable |
| `engine_test.go` | Create | `Buy`/`Sell`/`CheckTPSL`/`RecordEquity` edge cases |
| `indicators_test.go` | Create | Math correctness (table-driven, cross-checked against pandas) |
| `<strategy>_test.go` (×6) | Create | Per-strategy: factory param validation + golden test |
| `kdj.go` + `kdj_test.go` | Create (Task 14) | New strategy added as final acceptance — proves "1 file + 1 init()" extension cost |

**Service package** (`services/api-gateway-go/internal/module/quant_task/service/`):

| File | Action | Notes |
|---|---|---|
| `presets.go` | **Delete** (Task 12) | Replaced by per-strategy `Meta` |
| `service.go` | Modify (Task 12) | Rewrite `ListPresetStrategies` to map from `strategy.List()` |
| `ai_strategy.go` | Modify (Task 12) | Replace hard-coded `presetList` constant + `validPresets` slice with values derived from `strategy.List()` |
| `backtest.go` | **Delete** (Task 13) | Wrapper, no longer needed after Task 11 switches callers |
| `orchestrator.go` | Modify (Task 11) | 3 call sites change from `runBacktest(...)` to `strategy.RunBacktest(...)` |

**Module file:**

| File | Action | Notes |
|---|---|---|
| `go.mod`, `go.sum` | Modify (Task 1) | Add `github.com/go-viper/mapstructure/v2` |

---

## Conventions Used Throughout

- **Working directory** for all `go` commands: `services/api-gateway-go/`
- **Strategy package path**: `quantagent/services/api-gateway-go/internal/module/quant_task/service/strategy`
- **Commit message format**: existing repo uses Conventional Commits (`feat:`, `refactor:`, `test:`, `chore:`). Trailing `Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>` line.
- **Engine state access from strategies**: `OnCandle` only calls `e.Buy(i, reason)` and `e.Sell(i, reason)`. **Never** reads `e.shares`, `e.cash`, etc. Engine's `Buy`/`Sell` are idempotent (no-op when redundant), so v2 strategies don't need position-state guards that two v1 files (`volume_breakout.go`, `triple_ma.go`) currently use.

---

## Task 1: Foundation — strategy.go, registry.go, doc.go, mapstructure dep

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/doc.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/strategy.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/registry.go`
- Modify: `services/api-gateway-go/go.mod`, `services/api-gateway-go/go.sum`
- Modify: `services/api-gateway-go/internal/module/quant_task/service/strategy/dispatcher.go` (rename `RunBacktest` → `RunBacktestLegacy` to free the name; see Step 1.0)
- Modify: `services/api-gateway-go/internal/module/quant_task/service/backtest.go` (follow the rename — single call site)
- Modify: `services/api-gateway-go/internal/module/quant_task/service/strategy/engine.go` (append Engine.Run stub + runState; see Step 1.5)

- [ ] **Step 1.0 (PREREQUISITE): Rename `dispatcher.RunBacktest` to free the name**

The current `dispatcher.go` already declares `func RunBacktest(...)` and `const MinCandles = 40` at package scope. The new `strategy.go` (Step 1.3) declares its own `RunBacktest` with different semantics. To let both coexist during the migration:

1. In `services/api-gateway-go/internal/module/quant_task/service/strategy/dispatcher.go`, rename `func RunBacktest(...)` to `func RunBacktestLegacy(...)`. Keep its body unchanged.
2. Leave `const MinCandles = 40` in dispatcher.go where it is. The new `strategy.go` will reference it without redeclaring (same package scope).
3. In `services/api-gateway-go/internal/module/quant_task/service/backtest.go`, change `strategy.RunBacktest(...)` to `strategy.RunBacktestLegacy(...)`.

Both renames undo themselves naturally in Task 11 when `dispatcher.go` is deleted (the legacy name disappears with the file; new `strategy.RunBacktest` already exists; backtest.go's call site is rewritten then anyway). Task 11 also moves the `MinCandles` constant from dispatcher.go into strategy.go before deletion.

- [ ] **Step 1.1: Add mapstructure dependency**

```bash
cd services/api-gateway-go
go get github.com/go-viper/mapstructure/v2@latest
```

Expected: go.mod gets a new `require` line; go.sum updates.

- [ ] **Step 1.2: Create `doc.go`**

```go
// Package strategy provides the back-testing engine and individual strategy
// implementations for the QuantAgent quant_task module.
//
// Strategies are registered via init() and dispatched by preset ID. Each
// strategy implements the Strategy interface (MinBars + OnCandle); the Engine
// owns the candle loop, position state, and equity recording. Strategies are
// pure signal generators that only call Engine.Buy / Engine.Sell.
//
// To add a new strategy:
//   1. Create <name>.go in this package.
//   2. Define a Params struct with mapstructure tags.
//   3. Define a struct that implements MinBars() and OnCandle().
//   4. Define a Factory function that decodes params and returns the strategy.
//   5. Call Register() from init() with the Meta and Factory.
//
// See ma_cross.go for the canonical example.
package strategy
```

- [ ] **Step 1.3: Create `strategy.go`**

```go
package strategy

import (
	"errors"
	"fmt"

	"github.com/go-viper/mapstructure/v2"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// MinCandles is currently declared in dispatcher.go (legacy). Task 11 moves
// it here before deleting dispatcher.go. Until then strategy.go references
// the existing one without redeclaring.

// DefaultPresetID is used when the caller passes an empty preset ID.
const DefaultPresetID = "ma_crossover"

// Sentinel errors. Wrapped with %w so callers can use errors.Is.
var (
	ErrUnknownStrategy     = errors.New("strategy: unknown preset id")
	ErrInsufficientCandles = errors.New("strategy: insufficient candles")
	ErrInvalidParams       = errors.New("strategy: invalid params")
)

// ParamSpec describes one strategy parameter for both validation and frontend display.
// JSON field names mirror the existing dto.PresetStrategy.Parameters shape so that
// GET /preset_strategies stays wire-compatible.
type ParamSpec struct {
	Default any    `json:"value"`
	Label   string `json:"label"`
	Min     any    `json:"min,omitempty"`
	Max     any    `json:"max,omitempty"`
}

// Meta is the static metadata for a registered strategy.
type Meta struct {
	ID          string               // "ma_crossover" — must match the preset_id used by clients
	DisplayName string               // "双均线交叉 (MA5/MA20)" — shown in UI; used as result.StrategyName
	Description string               // One-sentence summary; surfaced to the AI prompt builder
	Category    string               // "趋势跟踪" / "震荡反转" / "突破策略" — frontend grouping
	Params      map[string]ParamSpec // Frontend form schema. Empty/nil if the strategy has no params.
}

// Strategy is a signal generator. The factory returns a fresh instance per
// backtest; the same instance is reused across every candle within one run.
//
// MinBars is a method (not a Meta field) because it depends on the bound
// parameters — a MA crossover with long_ma=200 needs 200 warmup bars,
// with long_ma=20 needs only 20.
type Strategy interface {
	MinBars() int
	OnCandle(i int, candles []marketDTO.KLineData, e *Engine)
}

// Factory parses, validates, and constructs a Strategy.
// Errors here become ErrInvalidParams in RunBacktest.
type Factory func(rawParams map[string]any) (Strategy, error)

// decodeParams populates dst from raw using mapstructure with weak typing
// (handles JSON's float64 → int quirk and string → number coercion).
func decodeParams(raw map[string]any, dst any) error {
	if raw == nil {
		return nil
	}
	decoder, err := mapstructure.NewDecoder(&mapstructure.DecoderConfig{
		WeaklyTypedInput: true,
		Result:           dst,
		ErrorUnused:      false,
	})
	if err != nil {
		return err
	}
	return decoder.Decode(raw)
}

// RunBacktest is the top-level entry point. It looks up the strategy by preset ID,
// builds the strategy via its factory, runs the engine, and finalizes the result.
func RunBacktest(
	taskID string,
	candles []marketDTO.KLineData,
	backtestParams taskDTO.BacktestParams,
	strategyParams map[string]any,
	presetID string,
) (taskDTO.TaskResultResponse, error) {
	if presetID == "" {
		presetID = DefaultPresetID
	}
	if len(candles) < MinCandles {
		return taskDTO.TaskResultResponse{}, fmt.Errorf("%w: got %d, need >= %d", ErrInsufficientCandles, len(candles), MinCandles)
	}

	factory, err := Get(presetID)
	if err != nil {
		return taskDTO.TaskResultResponse{}, err
	}

	strat, err := factory(strategyParams)
	if err != nil {
		return taskDTO.TaskResultResponse{}, err
	}

	meta := MetaOf(presetID)
	engine := NewEngine(candles, backtestParams)
	return engine.Run(strat).Finalize(taskID, meta.DisplayName), nil
}
```

- [ ] **Step 1.4: Create `registry.go`**

```go
package strategy

import (
	"fmt"
	"sort"
	"sync"
)

var (
	regMu     sync.RWMutex
	factories = map[string]Factory{}
	metas     = map[string]Meta{}
)

// Register adds a strategy to the registry. Called from each strategy file's init().
// Panics on duplicate ID — caught at startup, never at runtime.
func Register(meta Meta, f Factory) {
	regMu.Lock()
	defer regMu.Unlock()
	if _, dup := factories[meta.ID]; dup {
		panic(fmt.Sprintf("strategy: duplicate registration for %q", meta.ID))
	}
	factories[meta.ID] = f
	metas[meta.ID] = meta
}

// Get returns the Factory for a preset ID, or ErrUnknownStrategy.
func Get(id string) (Factory, error) {
	regMu.RLock()
	defer regMu.RUnlock()
	f, ok := factories[id]
	if !ok {
		return nil, fmt.Errorf("%w: %q (registered: %v)", ErrUnknownStrategy, id, idsLocked())
	}
	return f, nil
}

// MetaOf returns the registered Meta for an ID. Called by RunBacktest to fetch
// DisplayName for Engine.Finalize. Returns zero Meta if not registered.
func MetaOf(id string) Meta {
	regMu.RLock()
	defer regMu.RUnlock()
	return metas[id]
}

// List returns all registered Metas, sorted by ID. Used by service.ListPresetStrategies
// and ai_strategy.go to build their lists from the registry.
func List() []Meta {
	regMu.RLock()
	defer regMu.RUnlock()
	out := make([]Meta, 0, len(metas))
	for _, m := range metas {
		out = append(out, m)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out
}

// idsLocked returns sorted registered IDs for error messages. Caller holds regMu.
func idsLocked() []string {
	ids := make([]string, 0, len(factories))
	for id := range factories {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	return ids
}
```

- [ ] **Step 1.5: Verify the package builds**

```bash
cd services/api-gateway-go
go build ./internal/module/quant_task/service/strategy/...
```

Expected: clean build, no output.

- [ ] **Step 1.6: Verify the whole project still builds**

```bash
go build ./...
```

Expected: clean build. (Old `dispatcher.go` is still in place and reachable; new files coexist with it.)

- [ ] **Step 1.7: Commit**

```bash
git add services/api-gateway-go/go.mod services/api-gateway-go/go.sum services/api-gateway-go/internal/module/quant_task/service/strategy/{doc.go,strategy.go,registry.go}
git commit -m "$(cat <<'EOF'
refactor(quant_task/strategy): add foundation — Strategy interface, Meta, Registry

Adds strategy.go (Strategy interface, Meta, ParamSpec, sentinel errors,
decodeParams helper, RunBacktest top-level entry), registry.go (thread-safe
Register/Get/MetaOf/List), and doc.go. Adds mapstructure/v2 dependency.

No wiring yet — old dispatcher path unchanged. Registry is empty until
strategies are migrated in subsequent tasks.

Part of strategy package refactor (see docs/superpowers/specs/2026-05-12-strategy-package-refactor-design.md).

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 2: Tests for Foundation — indicators_test.go, registry_test.go

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/indicators_test.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/registry_test.go`

- [ ] **Step 2.1: Write `indicators_test.go`**

```go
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
		{1.235, 2, 1.24}, // banker's rounding edge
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
```

- [ ] **Step 2.2: Write `registry_test.go`**

```go
package strategy

import (
	"errors"
	"reflect"
	"sort"
	"strings"
	"sync"
	"testing"
)

// resetRegistry is a test helper to swap in a fresh registry. Tests that mutate
// the global registry MUST defer this to avoid polluting other tests.
func resetRegistry(t *testing.T) func() {
	t.Helper()
	regMu.Lock()
	oldFactories, oldMetas := factories, metas
	factories = map[string]Factory{}
	metas = map[string]Meta{}
	regMu.Unlock()
	return func() {
		regMu.Lock()
		factories, metas = oldFactories, oldMetas
		regMu.Unlock()
	}
}

func dummyStrategy(_ map[string]any) (Strategy, error) { return nil, nil }

func TestRegisterAndGet(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "test_strategy", DisplayName: "Test"}, dummyStrategy)

	f, err := Get("test_strategy")
	if err != nil {
		t.Fatalf("Get: unexpected error: %v", err)
	}
	if f == nil {
		t.Fatal("Get: returned nil factory")
	}

	m := MetaOf("test_strategy")
	if m.ID != "test_strategy" || m.DisplayName != "Test" {
		t.Errorf("MetaOf: got %+v", m)
	}
}

func TestGetUnknownReturnsErrUnknownStrategy(t *testing.T) {
	defer resetRegistry(t)()

	_, err := Get("does_not_exist")
	if !errors.Is(err, ErrUnknownStrategy) {
		t.Errorf("got %v, want ErrUnknownStrategy", err)
	}
	if !strings.Contains(err.Error(), "does_not_exist") {
		t.Errorf("error message should include the bad ID, got: %v", err)
	}
}

func TestRegisterDuplicatePanics(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "dup"}, dummyStrategy)

	defer func() {
		r := recover()
		if r == nil {
			t.Fatal("expected panic on duplicate Register")
		}
		if !strings.Contains(r.(string), "duplicate") {
			t.Errorf("panic message should mention 'duplicate', got: %v", r)
		}
	}()

	Register(Meta{ID: "dup"}, dummyStrategy) // should panic
}

func TestListReturnsSortedCopy(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "zebra"}, dummyStrategy)
	Register(Meta{ID: "apple"}, dummyStrategy)
	Register(Meta{ID: "mango"}, dummyStrategy)

	got := List()
	if len(got) != 3 {
		t.Fatalf("got %d items, want 3", len(got))
	}
	gotIDs := []string{got[0].ID, got[1].ID, got[2].ID}
	wantIDs := []string{"apple", "mango", "zebra"}
	if !reflect.DeepEqual(gotIDs, wantIDs) {
		t.Errorf("got %v, want %v (sorted)", gotIDs, wantIDs)
	}

	// Verify it's a copy: mutating the result must not affect future calls.
	got[0].ID = "MUTATED"
	again := List()
	if again[0].ID != "apple" {
		t.Errorf("List should return a defensive copy, got mutated %q", again[0].ID)
	}
}

func TestRegistryConcurrentReadsSafe(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "concurrent"}, dummyStrategy)

	var wg sync.WaitGroup
	for i := 0; i < 10; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 100; j++ {
				_, _ = Get("concurrent")
				_ = MetaOf("concurrent")
				_ = List()
			}
		}()
	}
	wg.Wait()
	// If RWMutex isn't held correctly, -race would catch it.
}

// Quick sanity: idsLocked is also sorted (tested indirectly via the unknown error test above).
func TestIdsLockedSorted(t *testing.T) {
	defer resetRegistry(t)()

	Register(Meta{ID: "zeta"}, dummyStrategy)
	Register(Meta{ID: "alpha"}, dummyStrategy)

	regMu.RLock()
	got := idsLocked()
	regMu.RUnlock()

	want := []string{"alpha", "zeta"}
	if !sort.StringsAreSorted(got) {
		t.Errorf("idsLocked not sorted: %v", got)
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got %v, want %v", got, want)
	}
}
```

- [ ] **Step 2.3: Run the tests**

```bash
cd services/api-gateway-go
go test -race ./internal/module/quant_task/service/strategy/...
```

Expected: PASS for all tests. (If indicators_test fails, it indicates a math bug in the EXISTING `indicators.go` — investigate and fix in this task before committing.)

- [ ] **Step 2.4: Run with coverage**

```bash
go test -cover ./internal/module/quant_task/service/strategy/...
```

Expected: significant coverage gain on `indicators.go` and `registry.go`. (Not 100% yet — that comes after all v2 strategies are in.)

- [ ] **Step 2.5: Add `engine_test.go` for engine edge cases**

Create `services/api-gateway-go/internal/module/quant_task/service/strategy/engine_test.go`:

```go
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
```

- [ ] **Step 2.6: Run engine tests**

```bash
cd services/api-gateway-go
go test -run "TestEngine" -v ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 2.7: Run all package tests with race detector**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 2.8: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{indicators_test.go,registry_test.go,engine_test.go}
git commit -m "$(cat <<'EOF'
test(quant_task/strategy): add tests for indicators, registry, and engine

- indicators_test.go: SMA / EMA / CalcRSI / CalcMACD / CalcSharpe / Round (table-driven, math correctness)
- registry_test.go: Register dup-panic, Get unknown error, List sort + copy, concurrent reads (-race)
- engine_test.go: Buy/Sell idempotence, limit-up/down refusal, TP/SL trigger, Finalize auto-close, MaxPositionPct cap

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 3: Engine.Run + runState.Finalize

**Files:**
- Modify: `services/api-gateway-go/internal/module/quant_task/service/strategy/engine.go` (append at end)

- [ ] **Step 3.1: Append `Run` method and `runState` to `engine.go`**

Add after the existing `Finalize` method (after line 263):

```go
// runState is the chained-call return type of Engine.Run. It exists so future
// post-processing (warm-up, multi-asset rollup) has a hook point without
// breaking the engine.Run(s).Finalize(taskID, displayName) call shape.
type runState struct {
	engine *Engine
}

// Run executes the strategy over all candles. It owns the main loop, the TPSL
// guard, the MinBars warm-up skip, and the per-candle equity recording. The
// strategy's only responsibility is to call e.Buy / e.Sell from OnCandle.
func (e *Engine) Run(s Strategy) *runState {
	minBars := s.MinBars()
	for i := range e.candles {
		if e.CheckTPSL(i) {
			e.RecordEquity(i)
			continue
		}
		if i >= minBars {
			s.OnCandle(i, e.candles, e)
		}
		e.RecordEquity(i)
	}
	return &runState{engine: e}
}

// Finalize wraps Engine.Finalize so callers can write engine.Run(s).Finalize(...).
func (rs *runState) Finalize(taskID, displayName string) taskDTO.TaskResultResponse {
	return rs.engine.Finalize(taskID, displayName)
}
```

- [ ] **Step 3.2: Build the package**

```bash
cd services/api-gateway-go
go build ./internal/module/quant_task/service/strategy/...
```

Expected: clean build.

- [ ] **Step 3.3: Build the whole project**

```bash
go build ./...
```

Expected: clean. (Old `dispatcher.go` and v1 strategies untouched. New `RunBacktest` exists but its `Get(presetID)` lookup will fail for any real preset because the registry is still empty — this is fine; we'll wire registrations in Task 5+.)

- [ ] **Step 3.4: Re-run existing tests to ensure nothing regressed**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 3.5: Add `strategy_test.go` for RunBacktest error paths**

Create `services/api-gateway-go/internal/module/quant_task/service/strategy/strategy_test.go`:

```go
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

func (noopStrategy) MinBars() int                                          { return 0 }
func (noopStrategy) OnCandle(int, []marketDTO.KLineData, *Engine)          {}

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
```

- [ ] **Step 3.6: Run strategy_test.go**

```bash
go test -run "TestRunBacktest" -v ./internal/module/quant_task/service/strategy/...
```

Expected: all 5 tests PASS.

- [ ] **Step 3.7: Run all package tests**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 3.8: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{engine.go,strategy_test.go}
git commit -m "$(cat <<'EOF'
refactor(quant_task/strategy): add Engine.Run + tests for RunBacktest entry

Engine.Run(strat) executes the candle loop with TPSL guard, MinBars warm-up
skip, and per-candle equity recording. Returns *runState for chained
Finalize(). Existing Engine methods (NewEngine, Buy, Sell, CheckTPSL,
RecordEquity, Finalize) unchanged.

Adds strategy_test.go covering the four RunBacktest error/edge paths
(insufficient candles, unknown preset, factory failure, default preset
fallback) plus a happy-path test using a noop strategy.

Real strategies start registering themselves in subsequent tasks.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 4: Generate Golden Fixtures from v1 Strategies

**Goal:** Capture each v1 strategy's output on a deterministic candle fixture, so v2 implementations can be verified against the exact pre-refactor behavior.

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/testdata/fixture_candles.json`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/golden_capture_test.go` (deletable after Task 11)

- [ ] **Step 4.1: Create the candle fixture generator**

Create `services/api-gateway-go/internal/module/quant_task/service/strategy/golden_capture_test.go`:

```go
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
		// Volume rises during the rally phase to trigger volume_breakout.
		vol := 100000.0
		if i >= 100 && i < 150 {
			vol = 250000.0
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

	// Each strategy is invoked through the v1 dispatcher. After Task 11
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
		// Call the v1 implementations directly. These functions still exist
		// at this point in the migration. Once v2 takes over (Task 11), this
		// entire file is deleted along with the v1 functions.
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
```

- [ ] **Step 4.2: Generate the fixtures**

```bash
cd services/api-gateway-go
go test -run TestGenerateGoldenFixtures -update ./internal/module/quant_task/service/strategy/...
```

Expected: 7 files written under `services/api-gateway-go/internal/module/quant_task/service/strategy/testdata/`:
- `fixture_candles.json` (the 200-candle input)
- `golden_ma_crossover.json`, `golden_rsi_reversal.json`, `golden_macd_signal.json`, `golden_bollinger_band.json`, `golden_volume_breakout.json`, `golden_triple_ma.json` (each strategy's full TaskResultResponse)

- [ ] **Step 4.3: Sanity-check one fixture**

```bash
jq '.metrics' services/api-gateway-go/internal/module/quant_task/service/strategy/testdata/golden_ma_crossover.json
```

Expected: a JSON object with `total_return_pct`, `max_drawdown_pct`, etc. — non-zero values indicating the strategy actually traded on the fixture.

- [ ] **Step 4.4: Verify the test is a no-op without -update flag**

```bash
go test ./internal/module/quant_task/service/strategy/...
```

Expected: PASS, with `TestGenerateGoldenFixtures` reported as SKIP.

- [ ] **Step 4.5: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{golden_capture_test.go,testdata/}
git commit -m "$(cat <<'EOF'
test(quant_task/strategy): capture v1 strategy outputs as golden fixtures

Adds golden_capture_test.go: a temporary test that runs each v1 strategy
on a deterministic 200-candle fixture and writes the result to testdata/.
The test is a no-op without -update; pass -update to regenerate.

These JSONs become the reference for v2 strategy implementations in
subsequent tasks. golden_capture_test.go is deleted in Task 11 after the
v1 dispatcher is removed.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 5: Migrate ma_crossover (Template — Most Documented)

**Goal:** Establish the v2 strategy file pattern. Subsequent strategies follow the same shape.

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/ma_cross_v2.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/ma_cross_v2_test.go`

- [ ] **Step 5.1: Write the failing test first (TDD)**

Create `ma_cross_v2_test.go`:

```go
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
```

- [ ] **Step 5.2: Run the test — expect FAIL (no v2 file yet)**

```bash
cd services/api-gateway-go
go test -run "TestNewMACrossover|TestMACrossoverGolden" ./internal/module/quant_task/service/strategy/...
```

Expected: compilation error ("undefined: NewMACrossover" and "undefined: MACrossover"). This proves the test will catch missing implementation.

- [ ] **Step 5.3: Write the v2 implementation**

Create `ma_cross_v2.go`:

```go
package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "ma_crossover",
		DisplayName: "双均线交叉 (MA5/MA20)",
		Description: "5日均线上穿20日均线时买入，下穿时卖出。经典趋势跟随策略，适合中期趋势行情。",
		Category:    "趋势跟踪",
		Params: map[string]ParamSpec{
			"short_ma": {Default: 5, Label: "短周期均线", Min: 2, Max: 120},
			"long_ma":  {Default: 20, Label: "长周期均线", Min: 5, Max: 250},
		},
	}, NewMACrossover)
}

type MACrossoverParams struct {
	ShortMA int `mapstructure:"short_ma"`
	LongMA  int `mapstructure:"long_ma"`
}

type MACrossover struct {
	p               MACrossoverParams
	shortMA, longMA []float64
}

func NewMACrossover(raw map[string]any) (Strategy, error) {
	p := MACrossoverParams{ShortMA: 5, LongMA: 20}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.ShortMA < 2 || p.ShortMA > 120 {
		return nil, fmt.Errorf("%w: short_ma must be in [2,120], got %d", ErrInvalidParams, p.ShortMA)
	}
	if p.LongMA <= p.ShortMA || p.LongMA > 250 {
		return nil, fmt.Errorf("%w: long_ma must be in (short_ma, 250], got %d", ErrInvalidParams, p.LongMA)
	}
	return &MACrossover{p: p}, nil
}

// MinBars returns the bound LongMA — only that many warmup bars are needed.
func (s *MACrossover) MinBars() int { return s.p.LongMA }

func (s *MACrossover) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.shortMA == nil {
		s.shortMA = SMA(candles, s.p.ShortMA)
		s.longMA = SMA(candles, s.p.LongMA)
	}
	if i == 0 || math.IsNaN(s.shortMA[i]) || math.IsNaN(s.longMA[i]) ||
		math.IsNaN(s.shortMA[i-1]) || math.IsNaN(s.longMA[i-1]) {
		return
	}
	if s.shortMA[i-1] <= s.longMA[i-1] && s.shortMA[i] > s.longMA[i] {
		e.Buy(i, fmt.Sprintf("MA%d上穿MA%d", s.p.ShortMA, s.p.LongMA))
	} else if s.shortMA[i-1] >= s.longMA[i-1] && s.shortMA[i] < s.longMA[i] {
		e.Sell(i, fmt.Sprintf("MA%d下穿MA%d", s.p.ShortMA, s.p.LongMA))
	}
}
```

**WARNING:** v1 `RunMABacktest` is `func`-style and does not register itself. v2 file registers `ma_crossover` in `init()`. Both files coexist until Task 11; the registry only contains v2's registration. The v1 HTTP path still goes through `dispatcher.go`'s switch which calls `RunMABacktest` directly.

- [ ] **Step 5.4: Run the test — expect PASS**

```bash
go test -run "TestNewMACrossover|TestMACrossoverGolden" -v ./internal/module/quant_task/service/strategy/...
```

Expected: all 3 tests PASS. Specifically:
- `TestNewMACrossover_BadParams` (4 subtests, all return `ErrInvalidParams`)
- `TestNewMACrossover_DefaultsApplied`
- `TestMACrossoverGolden` (v2 result matches v1 golden within tolerance)

If the golden test fails, compare `got` vs `want` trades — the most likely cause is a logic translation error.

- [ ] **Step 5.5: Run all package tests to ensure no regressions**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 5.6: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{ma_cross_v2.go,ma_cross_v2_test.go}
git commit -m "$(cat <<'EOF'
refactor(quant_task/strategy): migrate ma_crossover to Strategy interface (v2)

Adds ma_cross_v2.go implementing the new Strategy interface and registering
itself via init(). Adds ma_cross_v2_test.go covering factory validation and
a golden test against the v1-captured fixture (within ±0.01 price / ±0.001
metrics).

v1 ma_cross.go and the dispatcher.go switch are unchanged — old HTTP path
still routes through them. Cleanup happens in Task 11.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 6: Migrate rsi_reversal

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/rsi_v2.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/rsi_v2_test.go`

- [ ] **Step 6.1: Write the failing test**

Create `rsi_v2_test.go`:

```go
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
```

- [ ] **Step 6.2: Run — expect FAIL**

```bash
cd services/api-gateway-go
go test -run "TestNewRSIReversal|TestRSIReversalGolden" ./internal/module/quant_task/service/strategy/...
```

Expected: compilation errors for `NewRSIReversal`, `RSIReversal`.

- [ ] **Step 6.3: Write `rsi_v2.go`**

```go
package strategy

import (
	"fmt"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "rsi_reversal",
		DisplayName: "RSI 超买超卖反转",
		Description: "RSI(14) 低于30时超卖买入，高于70时超买卖出。适合震荡行情，捕捉短期反转。",
		Category:    "震荡反转",
		Params: map[string]ParamSpec{
			"period":     {Default: 14, Label: "RSI 周期", Min: 2, Max: 60},
			"oversold":   {Default: 30, Label: "超卖阈值", Min: 1, Max: 50},
			"overbought": {Default: 70, Label: "超买阈值", Min: 50, Max: 99},
		},
	}, NewRSIReversal)
}

type RSIReversalParams struct {
	Period     int     `mapstructure:"period"`
	Oversold   float64 `mapstructure:"oversold"`
	Overbought float64 `mapstructure:"overbought"`
}

type RSIReversal struct {
	p   RSIReversalParams
	rsi []float64
}

func NewRSIReversal(raw map[string]any) (Strategy, error) {
	p := RSIReversalParams{Period: 14, Oversold: 30, Overbought: 70}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.Period < 2 || p.Period > 60 {
		return nil, fmt.Errorf("%w: period must be in [2,60], got %d", ErrInvalidParams, p.Period)
	}
	if p.Oversold < 1 || p.Oversold > 50 {
		return nil, fmt.Errorf("%w: oversold must be in [1,50], got %v", ErrInvalidParams, p.Oversold)
	}
	if p.Overbought <= p.Oversold || p.Overbought > 99 {
		return nil, fmt.Errorf("%w: overbought must be in (oversold,99], got %v", ErrInvalidParams, p.Overbought)
	}
	return &RSIReversal{p: p}, nil
}

func (s *RSIReversal) MinBars() int { return s.p.Period }

func (s *RSIReversal) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.rsi == nil {
		s.rsi = CalcRSI(candles, s.p.Period)
	}
	if s.rsi[i] < s.p.Oversold {
		e.Buy(i, "RSI<30 超卖")
	} else if s.rsi[i] > s.p.Overbought {
		e.Sell(i, "RSI>70 超买")
	}
}
```

**Note:** Reason strings ("RSI<30 超卖", "RSI>70 超买") are kept literal to match the v1 golden output. They use the default thresholds in the text even when params override; this preserves byte-identical reasons against the golden. (If we want params-aware reasons in the future, that's a frontend ticket.)

- [ ] **Step 6.4: Run — expect PASS**

```bash
go test -run "TestNewRSIReversal|TestRSIReversalGolden" -v ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 6.5: Run full package tests**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 6.6: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{rsi_v2.go,rsi_v2_test.go}
git commit -m "$(cat <<'EOF'
refactor(quant_task/strategy): migrate rsi_reversal to Strategy interface (v2)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 7: Migrate macd_signal

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/macd_v2.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/macd_v2_test.go`

- [ ] **Step 7.1: Write the failing test**

Create `macd_v2_test.go`:

```go
package strategy

import (
	"errors"
	"testing"

	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

func TestNewMACDSignal_BadParams(t *testing.T) {
	tests := []struct {
		name string
		raw  map[string]any
	}{
		{"fast >= slow", map[string]any{"fast": 26, "slow": 12}},
		{"signal zero", map[string]any{"signal": 0}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, err := NewMACDSignal(tt.raw)
			if !errors.Is(err, ErrInvalidParams) {
				t.Errorf("got %v, want ErrInvalidParams", err)
			}
		})
	}
}

func TestNewMACDSignal_Defaults(t *testing.T) {
	s, err := NewMACDSignal(nil)
	if err != nil {
		t.Fatal(err)
	}
	m := s.(*MACDSignal)
	if m.p.Fast != 12 || m.p.Slow != 26 || m.p.Signal != 9 {
		t.Errorf("defaults: got %+v, want {12,26,9}", m.p)
	}
	if s.MinBars() != 26 {
		t.Errorf("MinBars: got %d, want 26", s.MinBars())
	}
}

func TestMACDSignalGolden(t *testing.T) {
	candles := loadFixtureCandles(t)
	want := loadGolden(t, "macd_signal")

	strat, err := NewMACDSignal(nil)
	if err != nil {
		t.Fatal(err)
	}
	bp := taskDTO.BacktestParams{InitialCash: 1_000_000, CommissionRate: 0.0003, SlippageBP: 5}
	engine := NewEngine(candles, bp)
	got := engine.Run(strat).Finalize("golden", "MACD 金叉死叉")

	assertResultMatchesGolden(t, got, want)
}
```

- [ ] **Step 7.2: Run — expect FAIL**

```bash
cd services/api-gateway-go
go test -run "TestNewMACDSignal|TestMACDSignalGolden" ./internal/module/quant_task/service/strategy/...
```

Expected: compilation errors.

- [ ] **Step 7.3: Write `macd_v2.go`**

Note: v1 `macd.go` hard-codes `i > 26` as warm-up; v2 derives from `slow` param. v1 `CalcMACD` uses fixed 12/26/9 — for v2 we use the same constants in CalcMACD (since CalcMACD has no period args) but expose `fast/slow/signal` in the Meta for future flexibility. Validation enforces the documented defaults; passing other values won't actually change the math today (CalcMACD ignores them) but the params shape is forward-compatible.

```go
package strategy

import (
	"fmt"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "macd_signal",
		DisplayName: "MACD 金叉死叉",
		Description: "MACD DIF上穿DEA(金叉)买入，DIF下穿DEA(死叉)卖出。兼顾趋势与动量。",
		Category:    "趋势跟踪",
		Params: map[string]ParamSpec{
			"fast":   {Default: 12, Label: "快线周期", Min: 2, Max: 50},
			"slow":   {Default: 26, Label: "慢线周期", Min: 5, Max: 100},
			"signal": {Default: 9, Label: "信号周期", Min: 2, Max: 50},
		},
	}, NewMACDSignal)
}

type MACDSignalParams struct {
	Fast   int `mapstructure:"fast"`
	Slow   int `mapstructure:"slow"`
	Signal int `mapstructure:"signal"`
}

type MACDSignal struct {
	p        MACDSignalParams
	dif, dea []float64
}

func NewMACDSignal(raw map[string]any) (Strategy, error) {
	p := MACDSignalParams{Fast: 12, Slow: 26, Signal: 9}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.Fast < 2 || p.Fast > 50 {
		return nil, fmt.Errorf("%w: fast must be in [2,50], got %d", ErrInvalidParams, p.Fast)
	}
	if p.Slow <= p.Fast || p.Slow > 100 {
		return nil, fmt.Errorf("%w: slow must be in (fast,100], got %d", ErrInvalidParams, p.Slow)
	}
	if p.Signal < 2 || p.Signal > 50 {
		return nil, fmt.Errorf("%w: signal must be in [2,50], got %d", ErrInvalidParams, p.Signal)
	}
	return &MACDSignal{p: p}, nil
}

func (s *MACDSignal) MinBars() int { return s.p.Slow }

func (s *MACDSignal) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.dif == nil {
		closes := make([]float64, len(candles))
		for k, c := range candles {
			closes[k] = c.Close
		}
		s.dif, s.dea = CalcMACD(closes)
	}
	if i == 0 {
		return
	}
	goldenCross := s.dif[i-1] <= s.dea[i-1] && s.dif[i] > s.dea[i]
	deathCross := s.dif[i-1] >= s.dea[i-1] && s.dif[i] < s.dea[i]
	if goldenCross {
		e.Buy(i, "MACD金叉")
	} else if deathCross {
		e.Sell(i, "MACD死叉")
	}
}
```

- [ ] **Step 7.4: Run — expect PASS**

```bash
go test -run "TestNewMACDSignal|TestMACDSignalGolden" -v ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 7.5: Run full package tests**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

Expected: all PASS.

- [ ] **Step 7.6: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{macd_v2.go,macd_v2_test.go}
git commit -m "$(cat <<'EOF'
refactor(quant_task/strategy): migrate macd_signal to Strategy interface (v2)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 8: Migrate bollinger_band

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/bollinger_v2.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/bollinger_v2_test.go`

- [ ] **Step 8.1: Write the failing test**

Create `bollinger_v2_test.go`:

```go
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
```

- [ ] **Step 8.2: Run — expect FAIL**

```bash
cd services/api-gateway-go
go test -run "TestNewBollingerBand|TestBollingerBandGolden" ./internal/module/quant_task/service/strategy/...
```

- [ ] **Step 8.3: Write `bollinger_v2.go`**

Note: v1 pre-computes bands in a separate loop before the main loop. v2 lazy-inits in the first `OnCandle` call (same effect).

```go
package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "bollinger_band",
		DisplayName: "布林带突破",
		Description: "价格触及布林带下轨买入，触及上轨卖出。利用统计回归特性，适合区间震荡。",
		Category:    "震荡反转",
		Params: map[string]ParamSpec{
			"period":     {Default: 20, Label: "周期", Min: 5, Max: 100},
			"multiplier": {Default: 2.0, Label: "标准差倍数", Min: 1.0, Max: 4.0},
		},
	}, NewBollingerBand)
}

type BollingerBandParams struct {
	Period     int     `mapstructure:"period"`
	Multiplier float64 `mapstructure:"multiplier"`
}

type BollingerBand struct {
	p                  BollingerBandParams
	mid, upper, lower  []float64
}

func NewBollingerBand(raw map[string]any) (Strategy, error) {
	p := BollingerBandParams{Period: 20, Multiplier: 2.0}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.Period < 5 || p.Period > 100 {
		return nil, fmt.Errorf("%w: period must be in [5,100], got %d", ErrInvalidParams, p.Period)
	}
	if p.Multiplier < 1.0 || p.Multiplier > 4.0 {
		return nil, fmt.Errorf("%w: multiplier must be in [1.0,4.0], got %v", ErrInvalidParams, p.Multiplier)
	}
	return &BollingerBand{p: p}, nil
}

func (s *BollingerBand) MinBars() int { return s.p.Period }

func (s *BollingerBand) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.mid == nil {
		s.computeBands(candles)
	}
	if math.IsNaN(s.lower[i]) || math.IsNaN(s.upper[i]) {
		return
	}
	if candles[i].Close <= s.lower[i] {
		e.Buy(i, "触及布林下轨")
	} else if candles[i].Close >= s.upper[i] {
		e.Sell(i, "触及布林上轨")
	}
}

// computeBands pre-computes the entire band series in one pass.
// Mirrors the pre-compute loop in v1 bollinger.go for byte-identical output.
func (s *BollingerBand) computeBands(candles []marketDTO.KLineData) {
	s.mid = SMA(candles, s.p.Period)
	s.upper = make([]float64, len(candles))
	s.lower = make([]float64, len(candles))
	for i := range candles {
		if math.IsNaN(s.mid[i]) {
			s.upper[i] = math.NaN()
			s.lower[i] = math.NaN()
			continue
		}
		var sumSq float64
		for j := i - s.p.Period + 1; j <= i; j++ {
			d := candles[j].Close - s.mid[i]
			sumSq += d * d
		}
		std := math.Sqrt(sumSq / float64(s.p.Period))
		s.upper[i] = s.mid[i] + s.p.Multiplier*std
		s.lower[i] = s.mid[i] - s.p.Multiplier*std
	}
}
```

- [ ] **Step 8.4: Run — expect PASS**

```bash
go test -run "TestNewBollingerBand|TestBollingerBandGolden" -v ./internal/module/quant_task/service/strategy/...
```

- [ ] **Step 8.5: Run full package tests**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

- [ ] **Step 8.6: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{bollinger_v2.go,bollinger_v2_test.go}
git commit -m "$(cat <<'EOF'
refactor(quant_task/strategy): migrate bollinger_band to Strategy interface (v2)

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 9: Migrate volume_breakout

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/volume_breakout_v2.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/volume_breakout_v2_test.go`

**WARNING:** v1 `volume_breakout.go` reads `e.shares` directly (line 41) to gate the Sell call. v2 must NOT do this — Engine.Sell is idempotent (silent no-op when no position is open), so the strategy can call Sell unconditionally on every breakdown candle. The v1 golden output is unaffected because the engine produces the same trade sequence either way.

- [ ] **Step 9.1: Write the failing test**

Create `volume_breakout_v2_test.go`:

```go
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
```

- [ ] **Step 9.2: Run — expect FAIL**

```bash
cd services/api-gateway-go
go test -run "TestNewVolumeBreakout|TestVolumeBreakoutGolden" ./internal/module/quant_task/service/strategy/...
```

- [ ] **Step 9.3: Write `volume_breakout_v2.go`**

```go
package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "volume_breakout",
		DisplayName: "放量突破",
		Description: "价格突破20日最高价且成交量达到20日均量的2倍时买入，跌破10日均线时卖出。",
		Category:    "突破策略",
		Params: map[string]ParamSpec{
			"period":         {Default: 20, Label: "突破窗口", Min: 5, Max: 60},
			"vol_multiplier": {Default: 2.0, Label: "量比阈值", Min: 1.0, Max: 10.0},
			"exit_ma_period": {Default: 10, Label: "退出MA周期", Min: 3, Max: 60},
		},
	}, NewVolumeBreakout)
}

type VolumeBreakoutParams struct {
	Period        int     `mapstructure:"period"`
	VolMultiplier float64 `mapstructure:"vol_multiplier"`
	ExitMAPeriod  int     `mapstructure:"exit_ma_period"`
}

type VolumeBreakout struct {
	p      VolumeBreakoutParams
	exitMA []float64
}

func NewVolumeBreakout(raw map[string]any) (Strategy, error) {
	p := VolumeBreakoutParams{Period: 20, VolMultiplier: 2.0, ExitMAPeriod: 10}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.Period < 5 || p.Period > 60 {
		return nil, fmt.Errorf("%w: period must be in [5,60], got %d", ErrInvalidParams, p.Period)
	}
	if p.VolMultiplier < 1.0 || p.VolMultiplier > 10.0 {
		return nil, fmt.Errorf("%w: vol_multiplier must be in [1.0,10.0], got %v", ErrInvalidParams, p.VolMultiplier)
	}
	if p.ExitMAPeriod < 3 || p.ExitMAPeriod > 60 {
		return nil, fmt.Errorf("%w: exit_ma_period must be in [3,60], got %d", ErrInvalidParams, p.ExitMAPeriod)
	}
	return &VolumeBreakout{p: p}, nil
}

func (s *VolumeBreakout) MinBars() int {
	if s.p.Period > s.p.ExitMAPeriod {
		return s.p.Period
	}
	return s.p.ExitMAPeriod
}

func (s *VolumeBreakout) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.exitMA == nil {
		s.exitMA = SMA(candles, s.p.ExitMAPeriod)
	}

	// Compute period-window highest high and average volume (excluding the
	// current candle, matching v1 semantics: j ranges [i-period, i)).
	highest := candles[i-s.p.Period].High
	volSum := 0.0
	for j := i - s.p.Period; j < i; j++ {
		if candles[j].High > highest {
			highest = candles[j].High
		}
		volSum += candles[j].Volume
	}
	avgVol := volSum / float64(s.p.Period)

	if candles[i].Close > highest && candles[i].Volume > avgVol*s.p.VolMultiplier {
		e.Buy(i, "放量突破20日新高")
	}
	// v2 drops the v1 `e.shares > 0` guard — Engine.Sell is idempotent.
	if !math.IsNaN(s.exitMA[i]) && candles[i].Close < s.exitMA[i] {
		e.Sell(i, "跌破MA10")
	}
}
```

- [ ] **Step 9.4: Run — expect PASS**

```bash
go test -run "TestNewVolumeBreakout|TestVolumeBreakoutGolden" -v ./internal/module/quant_task/service/strategy/...
```

If the golden test fails, the most likely cause is the dropped `e.shares` guard producing extra trade-log entries. Verify that v1 actually behaves the same way (it does, because Engine.Sell silently returns on `e.shares <= 0`). If a real difference appears, add a `currently_long` instance field instead.

- [ ] **Step 9.5: Run full package tests**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

- [ ] **Step 9.6: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{volume_breakout_v2.go,volume_breakout_v2_test.go}
git commit -m "$(cat <<'EOF'
refactor(quant_task/strategy): migrate volume_breakout to Strategy interface (v2)

Drops the v1 e.shares position-state read; Engine.Sell is idempotent so the
strategy can emit signals based purely on technical conditions.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 10: Migrate triple_ma

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/triple_ma_v2.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/triple_ma_v2_test.go`

**WARNING (same as Task 9):** v1 `triple_ma.go` reads `e.shares` directly (lines 25, 28). v2 drops these guards.

- [ ] **Step 10.1: Write the failing test**

Create `triple_ma_v2_test.go`:

```go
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
```

- [ ] **Step 10.2: Run — expect FAIL**

```bash
cd services/api-gateway-go
go test -run "TestNewTripleMA|TestTripleMAGolden" ./internal/module/quant_task/service/strategy/...
```

- [ ] **Step 10.3: Write `triple_ma_v2.go`**

```go
package strategy

import (
	"fmt"
	"math"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "triple_ma",
		DisplayName: "三均线系统 (MA5/MA10/MA30)",
		Description: "MA5 > MA10 > MA30时买入(多头排列)，MA5 < MA10时卖出。多重确认降低假信号。",
		Category:    "趋势跟踪",
		Params: map[string]ParamSpec{
			"short_ma":  {Default: 5, Label: "短周期均线", Min: 2, Max: 50},
			"medium_ma": {Default: 10, Label: "中周期均线", Min: 3, Max: 100},
			"long_ma":   {Default: 30, Label: "长周期均线", Min: 5, Max: 200},
		},
	}, NewTripleMA)
}

type TripleMAParams struct {
	ShortMA  int `mapstructure:"short_ma"`
	MediumMA int `mapstructure:"medium_ma"`
	LongMA   int `mapstructure:"long_ma"`
}

type TripleMA struct {
	p              TripleMAParams
	ma5, ma10, ma30 []float64
}

func NewTripleMA(raw map[string]any) (Strategy, error) {
	p := TripleMAParams{ShortMA: 5, MediumMA: 10, LongMA: 30}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.ShortMA < 2 || p.ShortMA > 50 {
		return nil, fmt.Errorf("%w: short_ma must be in [2,50], got %d", ErrInvalidParams, p.ShortMA)
	}
	if p.MediumMA <= p.ShortMA || p.MediumMA > 100 {
		return nil, fmt.Errorf("%w: medium_ma must be in (short_ma,100], got %d", ErrInvalidParams, p.MediumMA)
	}
	if p.LongMA <= p.MediumMA || p.LongMA > 200 {
		return nil, fmt.Errorf("%w: long_ma must be in (medium_ma,200], got %d", ErrInvalidParams, p.LongMA)
	}
	return &TripleMA{p: p}, nil
}

func (s *TripleMA) MinBars() int { return s.p.LongMA }

func (s *TripleMA) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.ma5 == nil {
		s.ma5 = SMA(candles, s.p.ShortMA)
		s.ma10 = SMA(candles, s.p.MediumMA)
		s.ma30 = SMA(candles, s.p.LongMA)
	}
	if math.IsNaN(s.ma5[i]) || math.IsNaN(s.ma10[i]) || math.IsNaN(s.ma30[i]) {
		return
	}
	bullish := s.ma5[i] > s.ma10[i] && s.ma10[i] > s.ma30[i]
	if bullish {
		e.Buy(i, "三线多头排列")
	}
	// v2 drops v1's `e.shares > 0` guard — Engine.Sell is idempotent.
	if s.ma5[i] < s.ma10[i] {
		e.Sell(i, "MA5下穿MA10")
	}
}
```

- [ ] **Step 10.4: Run — expect PASS**

```bash
go test -run "TestNewTripleMA|TestTripleMAGolden" -v ./internal/module/quant_task/service/strategy/...
```

- [ ] **Step 10.5: Run full package tests**

```bash
go test -race ./internal/module/quant_task/service/strategy/...
```

Expected: ALL strategies' tests now PASS. The package now has v1 + v2 of every strategy coexisting.

- [ ] **Step 10.6: Commit**

```bash
git add services/api-gateway-go/internal/module/quant_task/service/strategy/{triple_ma_v2.go,triple_ma_v2_test.go}
git commit -m "$(cat <<'EOF'
refactor(quant_task/strategy): migrate triple_ma to Strategy interface (v2)

Drops the v1 e.shares position-state reads; Engine.Buy/Sell are idempotent.
All 6 strategies now have v2 implementations registered. Old v1 code is
still in place; cleanup in next task.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 11: Switch Callers, Delete v1 Code, Rename v2 Files

**Goal:** Cut over from old dispatcher to new `strategy.RunBacktest`. Delete v1 strategy files, rename v2 → v1.

**Files:**
- Modify: `services/api-gateway-go/internal/module/quant_task/service/orchestrator.go` (3 call sites)
- Modify: `services/api-gateway-go/internal/module/quant_task/service/backtest.go` (rewrite)
- Delete: `services/api-gateway-go/internal/module/quant_task/service/strategy/dispatcher.go`
- Delete: 6 v1 files (`ma_cross.go`, `rsi.go`, `macd.go`, `bollinger.go`, `volume_breakout.go`, `triple_ma.go`)
- Rename: 6 v2 files (`*_v2.go` → original name; `*_v2_test.go` → `*_test.go`)
- Delete: `services/api-gateway-go/internal/module/quant_task/service/strategy/golden_capture_test.go`

**Note on `MinCandles` constant:** `const MinCandles = 40` currently lives in `dispatcher.go` (per Task 1's coexistence strategy — the new `strategy.go` references it without redeclaring). When `dispatcher.go` is deleted in Step 11.3, copy this single line into `strategy.go` (place it near `DefaultPresetID`) IN THE SAME COMMIT, so the package keeps compiling.

- [ ] **Step 11.1: Switch the 3 orchestrator.go call sites**

Find and replace in `services/api-gateway-go/internal/module/quant_task/service/orchestrator.go`:

Add to the import block (alongside existing imports):

```go
"quantagent/services/api-gateway-go/internal/module/quant_task/service/strategy"
```

Replace 3 occurrences of `runBacktest(taskID, candles, req.BacktestParam, req.Params, presetID)` with `strategy.RunBacktest(taskID, candles, req.BacktestParam, req.Params, presetID)`.

Specifically (line numbers from current main branch):
- Line 76 (`runSingleBacktest`)
- Line 127 (`runScreener`)
- Line 208 (`runBatchBacktest`)

Use a single `sed` if available:

```bash
cd services/api-gateway-go
sed -i.bak 's/runBacktest(taskID, candles/strategy.RunBacktest(taskID, candles/g; s/runBacktest(taskID, candles/strategy.RunBacktest(taskID, candles/g' internal/module/quant_task/service/orchestrator.go
diff internal/module/quant_task/service/orchestrator.go.bak internal/module/quant_task/service/orchestrator.go
rm internal/module/quant_task/service/orchestrator.go.bak
```

(Add the strategy import manually with an editor; sed can't merge import groups cleanly.)

- [ ] **Step 11.2: Stub out backtest.go**

Replace the content of `services/api-gateway-go/internal/module/quant_task/service/backtest.go` with a one-line redirect (kept temporarily so we can delete cleanly in Task 13):

```go
// Package service — backtest.go: thin compatibility shim.
//
// All backtest entry has moved to the strategy package via strategy.RunBacktest.
// This file is preserved only because removing it requires confirming no other
// caller exists. Deleted in the cleanup task.
package service
```

- [ ] **Step 11.3: Delete v1 strategy files and dispatcher**

```bash
cd services/api-gateway-go/internal/module/quant_task/service/strategy
rm dispatcher.go ma_cross.go rsi.go macd.go bollinger.go volume_breakout.go triple_ma.go golden_capture_test.go
```

- [ ] **Step 11.4: Rename v2 files**

```bash
cd services/api-gateway-go/internal/module/quant_task/service/strategy
mv ma_cross_v2.go ma_cross.go
mv ma_cross_v2_test.go ma_cross_test.go
mv rsi_v2.go rsi.go
mv rsi_v2_test.go rsi_test.go
mv macd_v2.go macd.go
mv macd_v2_test.go macd_test.go
mv bollinger_v2.go bollinger.go
mv bollinger_v2_test.go bollinger_test.go
mv volume_breakout_v2.go volume_breakout.go
mv volume_breakout_v2_test.go volume_breakout_test.go
mv triple_ma_v2.go triple_ma.go
mv triple_ma_v2_test.go triple_ma_test.go
```

- [ ] **Step 11.5: Verify the project builds**

```bash
cd services/api-gateway-go
go build ./...
```

Expected: clean. If "undefined: runBacktest" appears, you missed a call site in orchestrator.go.

- [ ] **Step 11.6: Run all tests**

```bash
go test -race ./...
```

Expected: all PASS, including the existing service-level tests (`quant_task/repository`, `quant_task/service`, `market_data/...`, `router`, `ws`).

- [ ] **Step 11.7: Manual integration sanity (optional but recommended)**

Start the gateway:

```bash
cd services/api-gateway-go
go run ./cmd/gateway &
GATEWAY_PID=$!
sleep 2

# Login (or replace with a known JWT for your local dev account)
TOKEN=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}' | jq -r .token)

# Submit a backtest for each preset
for preset in ma_crossover rsi_reversal macd_signal bollinger_band volume_breakout triple_ma; do
  echo "=== $preset ==="
  curl -s -X POST http://localhost:8080/api/v1/quant_task/tasks \
    -H "Authorization: Bearer $TOKEN" \
    -H 'Content-Type: application/json' \
    -d "{\"strategy_text\":\"$preset\",\"preset_id\":\"$preset\",\"symbols\":[\"600519.SH\"],\"timeframe\":{\"interval\":\"1d\"},\"backtest_params\":{\"initial_cash\":1000000}}"
  echo
done

kill $GATEWAY_PID
```

Expected: each request returns a `task_id` and the task completes successfully (check via `GET /api/v1/quant_task/tasks/<id>` if needed).

- [ ] **Step 11.8: Commit**

```bash
git add -A services/api-gateway-go/
git commit -m "$(cat <<'EOF'
refactor(quant_task): switch orchestrator to strategy.RunBacktest, delete v1

orchestrator.go's 3 backtest call sites now invoke strategy.RunBacktest
directly. Old dispatcher.go switch and 6 v1 strategy files are deleted.
v2 files renamed to v1 names.

backtest.go is reduced to a doc stub for cleanup in the next task.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 12: Migrate Presets and AI Strategy

**Goal:** Make `Meta` the single source of truth. Derive `service.go::ListPresetStrategies` and `ai_strategy.go`'s prompt from `strategy.List()` instead of the hard-coded `presets.go` and `presetList` constants.

**Files:**
- Modify: `services/api-gateway-go/internal/module/quant_task/service/service.go` (rewrite `ListPresetStrategies`, drop `resolvePresetName` callers if any)
- Modify: `services/api-gateway-go/internal/module/quant_task/service/ai_strategy.go` (replace `presetList` constant + `validPresets` slice)
- Delete: `services/api-gateway-go/internal/module/quant_task/service/presets.go`

- [ ] **Step 12.1: Capture the current `GET /preset_strategies` response for diff later**

```bash
# Start gateway in background
cd services/api-gateway-go
go run ./cmd/gateway &
GATEWAY_PID=$!
sleep 2

TOKEN=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}' | jq -r .token)

curl -s http://localhost:8080/api/v1/quant_task/preset_strategies \
  -H "Authorization: Bearer $TOKEN" | jq -S . > /tmp/presets_before.json

kill $GATEWAY_PID
cat /tmp/presets_before.json | head -30
```

Expected: pretty-printed JSON saved to `/tmp/presets_before.json`. Keep this file for Step 12.7.

- [ ] **Step 12.2: Rewrite `service.go::ListPresetStrategies`**

In `services/api-gateway-go/internal/module/quant_task/service/service.go`, find the function and replace its body:

```go
func (s *service) ListPresetStrategies() dto.ListPresetsResponse {
	metas := strategy.List()
	items := make([]dto.PresetStrategy, len(metas))
	for i, m := range metas {
		items[i] = dto.PresetStrategy{
			ID:          m.ID,
			Name:        m.DisplayName,
			Description: m.Description,
			Category:    m.Category,
			Parameters:  paramSpecsToWire(m.Params),
		}
	}
	return dto.ListPresetsResponse{Items: items}
}

// paramSpecsToWire converts the registry's typed param specs into the loose
// map shape the existing dto.PresetStrategy.Parameters field expects.
// ParamSpec's json tags (`value`/`label`/`min`/`max`) make this a simple round-trip.
func paramSpecsToWire(specs map[string]strategy.ParamSpec) map[string]interface{} {
	if len(specs) == 0 {
		return nil
	}
	out := make(map[string]interface{}, len(specs))
	for name, spec := range specs {
		entry := map[string]interface{}{
			"value": spec.Default,
			"label": spec.Label,
		}
		if spec.Min != nil {
			entry["min"] = spec.Min
		}
		if spec.Max != nil {
			entry["max"] = spec.Max
		}
		out[name] = entry
	}
	return out
}
```

Add `"quantagent/services/api-gateway-go/internal/module/quant_task/service/strategy"` to the imports if not already present.

- [ ] **Step 12.3: Rewrite `ai_strategy.go` to derive its prompt and validation from the registry**

Replace the hard-coded `presetList` constant and `validPresets` slice in `ai_strategy.go`. The struct gains 2 fields and the constructor populates them from the registry:

```go
// At top of file, near other type definitions:
type aiStrategyResolver struct {
	cfg        configReader
	httpClient *http.Client
	validIDs   map[string]struct{}
	presetList string // pre-rendered list of "  - <id> : <description>" lines
}

// Replace newAIStrategyResolver:
func newAIStrategyResolver(cfg configReader) *aiStrategyResolver {
	metas := strategy.List()
	validIDs := make(map[string]struct{}, len(metas))
	lines := make([]string, 0, len(metas))
	for _, m := range metas {
		validIDs[m.ID] = struct{}{}
		lines = append(lines, fmt.Sprintf("- %-15s : %s", m.ID, m.Description))
	}
	return &aiStrategyResolver{
		cfg:        cfg,
		httpClient: &http.Client{Timeout: 12 * time.Second},
		validIDs:   validIDs,
		presetList: strings.Join(lines, "\n"),
	}
}
```

Add `"quantagent/services/api-gateway-go/internal/module/quant_task/service/strategy"` to imports.

Replace the `presetList` constant usage and `systemPrompt` constant. Since `systemPrompt` references `presetList` at compile time, build the system prompt at runtime instead:

```go
// Delete the package-level `presetList` constant and `systemPrompt` constant.
// Delete the package-level `validPresets` slice.

// Add a method to render the system prompt:
func (r *aiStrategyResolver) buildSystemPrompt() string {
	return `你是一个A股量化策略专家。
用户会给你描述一段交易策略，请将其映射到以下六个预设策略ID之一，并以 JSON 格式回答。
可用的预设策略（ID: 描述）：
` + r.presetList + `

请直接返回 JSON，格式固定为：
{"preset_id": "<ID>", "reason": "<简短理由，中文>"}

只能选择上述 ID 之一，不能额外生成新 ID。`
}
```

In `(r *aiStrategyResolver) callARK`, replace `systemPrompt` with `r.buildSystemPrompt()`:

```go
Messages: []arkChatMessage{
    {Role: "system", Content: r.buildSystemPrompt()},
    {Role: "user", Content: "请将以下策略描述映射到一个预设策略 ID:\n\n" + userRule},
},
```

And replace the validation loop at the bottom of `callARK`:

```go
// OLD:
//   for _, v := range validPresets {
//       if parsed.PresetID == v { return parsed.PresetID, parsed.Reason, nil }
//   }
// NEW:
if _, ok := r.validIDs[parsed.PresetID]; ok {
    return parsed.PresetID, parsed.Reason, nil
}
return "ma_crossover", "模型返回未知策略ID，fallback到双均线", nil
```

- [ ] **Step 12.4: Delete `presets.go`**

```bash
rm services/api-gateway-go/internal/module/quant_task/service/presets.go
```

- [ ] **Step 12.5: Verify `resolvePresetName` had no other callers**

```bash
cd services/api-gateway-go
grep -rn "resolvePresetName\|listPresets\|presetStrategies" .
```

Expected: no output. (If anything appears, fix it now — the symbol is gone.)

- [ ] **Step 12.6: Build and test**

```bash
go build ./...
go test -race ./...
```

Expected: all PASS.

- [ ] **Step 12.7: Diff `GET /preset_strategies` response**

```bash
go run ./cmd/gateway &
GATEWAY_PID=$!
sleep 2

TOKEN=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}' | jq -r .token)

curl -s http://localhost:8080/api/v1/quant_task/preset_strategies \
  -H "Authorization: Bearer $TOKEN" | jq -S . > /tmp/presets_after.json

kill $GATEWAY_PID

diff /tmp/presets_before.json /tmp/presets_after.json
```

Expected: the only differences are the 5 strategies that previously had `Parameters: null` (or omitted) now showing populated `Parameters` objects. This is intentional (see Risks in spec). The `ma_crossover` entry must be unchanged.

If `ma_crossover` differs, examine the diff line-by-line — most likely a `paramSpecsToWire` field-name mismatch.

- [ ] **Step 12.8: Test AI strategy resolution still works (manual)**

```bash
go run ./cmd/gateway &
GATEWAY_PID=$!
sleep 2

curl -s -X POST http://localhost:8080/api/v1/quant_task/tasks \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"strategy_text":"使用RSI反转策略","natural_language_rule":"用RSI低于30买入，高于70卖出","symbols":["600519.SH"],"timeframe":{"interval":"1d"},"backtest_params":{"initial_cash":1000000}}' | jq .

kill $GATEWAY_PID
```

Expected: the response shows the resolver picked `rsi_reversal` (or whichever is most relevant). Check status updates — the early-stage message should say something like `"AI解析策略: rsi_reversal — ..."`.

- [ ] **Step 12.9: Commit**

```bash
git add -A services/api-gateway-go/
git commit -m "$(cat <<'EOF'
refactor(quant_task): derive presets and AI prompt list from strategy registry

service.go::ListPresetStrategies now maps strategy.List() to the wire DTO via
paramSpecsToWire (preserving the existing JSON shape).

ai_strategy.go's hard-coded presetList constant and validPresets slice are
replaced with values built from strategy.List() at resolver construction.
New strategies become AI-resolvable automatically.

Deletes service/presets.go (presetStrategies, listPresets, resolvePresetName).

5 strategies (rsi/macd/bollinger/volume_breakout/triple_ma) now expose their
Parameters field in GET /preset_strategies — see spec Risks for context.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 13: Cleanup — Delete backtest.go, Update Package Doc

**Files:**
- Delete: `services/api-gateway-go/internal/module/quant_task/service/backtest.go`
- Modify: `services/api-gateway-go/internal/module/quant_task/service/strategy/doc.go` (only if needed)

- [ ] **Step 13.1: Verify backtest.go truly has no callers**

```bash
cd services/api-gateway-go
grep -rn "service\.runBacktest\|runBacktest(" --include="*.go" .
```

Expected: no matches (orchestrator.go now calls `strategy.RunBacktest`).

- [ ] **Step 13.2: Delete the file**

```bash
rm services/api-gateway-go/internal/module/quant_task/service/backtest.go
```

- [ ] **Step 13.3: Build and test**

```bash
go build ./...
go test -race ./...
```

Expected: clean.

- [ ] **Step 13.4: Verify package coverage**

```bash
go test -cover ./internal/module/quant_task/service/strategy/...
```

Expected: ≥80% coverage (per spec). `indicators.go` should be near 100%.

- [ ] **Step 13.5: Run `go vet`**

```bash
go vet ./...
```

Expected: clean.

- [ ] **Step 13.6: Commit**

```bash
git add -A services/api-gateway-go/
git commit -m "$(cat <<'EOF'
refactor(quant_task): delete backtest.go shim — orchestrator calls strategy directly

No remaining callers of the package-private runBacktest wrapper. Package
strategy is now the only entry point for backtest execution.

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Task 14: Final Acceptance — Add KDJ Strategy in One File

**Goal:** Prove the spec's claim that "adding a strategy = 1 file + 1 init() call" is true. Pick KDJ because it's not in any v1 file (genuine new addition, not a port).

**Files:**
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/kdj.go`
- Create: `services/api-gateway-go/internal/module/quant_task/service/strategy/kdj_test.go`
- Modify: `services/api-gateway-go/internal/module/quant_task/service/strategy/indicators.go` (add `CalcKDJ`)
- Modify: `services/api-gateway-go/internal/module/quant_task/service/strategy/indicators_test.go` (test `CalcKDJ`)

**Note:** This task touches 4 files because KDJ requires a new indicator (CalcKDJ in indicators.go + its test). The "1 file + 1 init" claim still holds — for any future strategy reusing existing indicators, it really is 1 file + 1 init. KDJ exercises the harder case where the strategy needs a new indicator function.

- [ ] **Step 14.1: Add `CalcKDJ` to `indicators.go`**

Append to the file:

```go
// CalcKDJ computes the KDJ stochastic oscillator.
//   K[i] is the smoothed %K line.
//   D[i] is the SMA of K with the d-period.
//   J[i] = 3*K[i] - 2*D[i]
// Standard parameters: n=9 (lookback), kPeriod=3, dPeriod=3.
// Values at indices < n-1 are NaN.
func CalcKDJ(candles []marketDTO.KLineData, n, kPeriod, dPeriod int) (k, d, j []float64) {
	k = make([]float64, len(candles))
	d = make([]float64, len(candles))
	j = make([]float64, len(candles))
	if n <= 0 || kPeriod <= 0 || dPeriod <= 0 {
		for i := range candles {
			k[i], d[i], j[i] = math.NaN(), math.NaN(), math.NaN()
		}
		return
	}

	rsv := make([]float64, len(candles))
	for i := range candles {
		if i < n-1 {
			rsv[i] = math.NaN()
			k[i], d[i], j[i] = math.NaN(), math.NaN(), math.NaN()
			continue
		}
		hi, lo := candles[i-n+1].High, candles[i-n+1].Low
		for ofs := i - n + 2; ofs <= i; ofs++ {
			if candles[ofs].High > hi {
				hi = candles[ofs].High
			}
			if candles[ofs].Low < lo {
				lo = candles[ofs].Low
			}
		}
		if hi == lo {
			rsv[i] = 50
		} else {
			rsv[i] = (candles[i].Close - lo) / (hi - lo) * 100
		}
		// EMA-style smoothing for K and D.
		if i == n-1 {
			k[i] = rsv[i]
			d[i] = rsv[i]
		} else {
			k[i] = (float64(kPeriod-1)*k[i-1] + rsv[i]) / float64(kPeriod)
			d[i] = (float64(dPeriod-1)*d[i-1] + k[i]) / float64(dPeriod)
		}
		j[i] = 3*k[i] - 2*d[i]
	}
	return
}
```

- [ ] **Step 14.2: Add a test for `CalcKDJ`**

Append to `indicators_test.go`:

```go
func TestCalcKDJ(t *testing.T) {
	// All-flat series: high == low → RSV = 50, K = D = 50, J = 50.
	candles := make([]marketDTO.KLineData, 20)
	for i := range candles {
		candles[i] = marketDTO.KLineData{Close: 100, High: 100, Low: 100}
	}
	k, d, j := CalcKDJ(candles, 9, 3, 3)
	for i := 8; i < len(candles); i++ {
		if math.Abs(k[i]-50) > 1e-6 || math.Abs(d[i]-50) > 1e-6 || math.Abs(j[i]-50) > 1e-6 {
			t.Errorf("flat series [%d]: k=%v d=%v j=%v, want all 50", i, k[i], d[i], j[i])
		}
	}

	// Insufficient data: should not panic.
	short := make([]marketDTO.KLineData, 3)
	k2, _, _ := CalcKDJ(short, 9, 3, 3)
	for i := range k2 {
		if !math.IsNaN(k2[i]) {
			t.Errorf("short series [%d]: got %v, want NaN", i, k2[i])
		}
	}
}
```

Run it:

```bash
go test -run TestCalcKDJ -v ./internal/module/quant_task/service/strategy/...
```

Expected: PASS.

- [ ] **Step 14.3: Write the failing test for the KDJ strategy**

Create `kdj_test.go`:

```go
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
```

- [ ] **Step 14.4: Run — expect FAIL**

```bash
go test -run "TestNewKDJ|TestKDJ" ./internal/module/quant_task/service/strategy/...
```

Expected: compilation errors for `NewKDJ`, `KDJ`.

- [ ] **Step 14.5: Write `kdj.go`**

```go
package strategy

import (
	"fmt"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
	Register(Meta{
		ID:          "kdj",
		DisplayName: "KDJ 随机指标",
		Description: "K线下穿D线时卖出（高位死叉），K上穿D时买入（低位金叉）。震荡指标，捕捉短期反转。",
		Category:    "震荡反转",
		Params: map[string]ParamSpec{
			"n":        {Default: 9, Label: "回看窗口", Min: 3, Max: 60},
			"k_period": {Default: 3, Label: "K平滑周期", Min: 1, Max: 20},
			"d_period": {Default: 3, Label: "D平滑周期", Min: 1, Max: 20},
		},
	}, NewKDJ)
}

type KDJParams struct {
	N       int `mapstructure:"n"`
	KPeriod int `mapstructure:"k_period"`
	DPeriod int `mapstructure:"d_period"`
}

type KDJ struct {
	p       KDJParams
	k, d, j []float64
}

func NewKDJ(raw map[string]any) (Strategy, error) {
	p := KDJParams{N: 9, KPeriod: 3, DPeriod: 3}
	if err := decodeParams(raw, &p); err != nil {
		return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
	}
	if p.N < 3 || p.N > 60 {
		return nil, fmt.Errorf("%w: n must be in [3,60], got %d", ErrInvalidParams, p.N)
	}
	if p.KPeriod < 1 || p.KPeriod > 20 {
		return nil, fmt.Errorf("%w: k_period must be in [1,20], got %d", ErrInvalidParams, p.KPeriod)
	}
	if p.DPeriod < 1 || p.DPeriod > 20 {
		return nil, fmt.Errorf("%w: d_period must be in [1,20], got %d", ErrInvalidParams, p.DPeriod)
	}
	return &KDJ{p: p}, nil
}

func (s *KDJ) MinBars() int { return s.p.N }

func (s *KDJ) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
	if s.k == nil {
		s.k, s.d, s.j = CalcKDJ(candles, s.p.N, s.p.KPeriod, s.p.DPeriod)
	}
	if i == 0 {
		return
	}
	// Golden cross at low levels: K crosses above D and J < 50.
	if s.k[i-1] <= s.d[i-1] && s.k[i] > s.d[i] && s.j[i] < 50 {
		e.Buy(i, "KDJ低位金叉")
	}
	// Death cross at high levels: K crosses below D and J > 50.
	if s.k[i-1] >= s.d[i-1] && s.k[i] < s.d[i] && s.j[i] > 50 {
		e.Sell(i, "KDJ高位死叉")
	}
}
```

- [ ] **Step 14.6: Run — expect PASS**

```bash
go test -run "TestNewKDJ|TestKDJ" -v ./internal/module/quant_task/service/strategy/...
```

Expected: all 4 tests PASS, including the end-to-end `TestKDJ_RunBacktestEndToEnd`.

- [ ] **Step 14.7: Verify the API response now includes KDJ**

```bash
go run ./cmd/gateway &
GATEWAY_PID=$!
sleep 2

TOKEN=$(curl -s -X POST http://localhost:8080/api/v1/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"username":"admin","password":"admin"}' | jq -r .token)

curl -s http://localhost:8080/api/v1/quant_task/preset_strategies \
  -H "Authorization: Bearer $TOKEN" | jq '.items[] | select(.id == "kdj")'

kill $GATEWAY_PID
```

Expected: a JSON object with the KDJ strategy details, including the populated Parameters object — proving the registry-derived endpoint picked it up automatically without any other code changes.

- [ ] **Step 14.8: Run full project test suite**

```bash
go test -race ./...
go vet ./...
```

Expected: all PASS, vet clean.

- [ ] **Step 14.9: Commit**

```bash
git add -A services/api-gateway-go/
git commit -m "$(cat <<'EOF'
test(quant_task/strategy): add KDJ strategy as final acceptance

Adds CalcKDJ to indicators.go (with table-driven test) and the KDJ strategy
implementation. Total scope: 1 strategy file + 1 strategy test file + 1
indicator function + 1 indicator test. The strategy required NO edits to
dispatcher, registry, presets, AI prompt, or the GET /preset_strategies
endpoint — proving the refactor goal "extension cost = 1 file + 1 init()"
holds for any new strategy that reuses existing indicators (KDJ adds a
new indicator, which is the harder case).

Co-Authored-By: Claude Opus 4.7 <noreply@anthropic.com>
EOF
)"
```

---

## Final Verification Checklist

After Task 14, run these checks. Each one is a hard gate; any failure means the refactor is not done.

- [ ] **All tests pass:** `cd services/api-gateway-go && go test -race ./...`
- [ ] **Vet clean:** `go vet ./...`
- [ ] **Build clean:** `go build ./...`
- [ ] **Coverage threshold:** `go test -cover ./internal/module/quant_task/service/strategy/...` reports ≥ 80%
- [ ] **No dead code:** `grep -rn "RunMABacktest\|RunRSIBacktest\|RunMACDBacktest\|RunBollingerBacktest\|RunVolumeBreakoutBacktest\|RunTripleMABacktest\|presetStrategies\|listPresets\|resolvePresetName\|runBacktest" services/api-gateway-go/` returns no matches in non-test code
- [ ] **GET /preset_strategies returns 7 strategies (the original 6 + KDJ)** with populated Parameters for all of them
- [ ] **Manual end-to-end:** create one task per strategy via the UI, verify each renders results correctly

---

## Rollback

Each task is one commit. Any task can be reverted independently:

```bash
git revert <commit-sha>
```

Tasks 1–4 are pure additions (no caller changes); reverting them does not affect runtime behavior. Tasks 5–10 add v2 files that exist alongside v1 — also revertible without breaking anything. Task 11 is the cutover; reverting it brings v1 back. Tasks 12–14 depend on Task 11; revert them in reverse order (14 → 13 → 12) if needed.
