# Strategy Package Refactor — Design

**Date:** 2026-05-12
**Scope:** `services/api-gateway-go/internal/module/quant_task/service/strategy/` + adjacent preset registry in `service/`
**Status:** Approved (sections §1–§3); pending implementation plan

## Motivation

Adding a new backtest strategy to `quant_task` currently requires:

1. Writing a `Run<Name>Backtest` function that copy-pastes ~30 lines of engine setup, main loop, TPSL guard, equity recording, and finalize boilerplate (compare `macd.go:19-34` vs `ma_cross.go:28-43`).
2. Adding a `case` to the `dispatcher.go` switch.
3. Hand-parsing parameters from `taskParams map[string]interface{}` with type assertions that fail silently (`ma_cross.go:18-23`).
4. Updating the LLM prompt in `ai_strategy.go` (hard-coded list of strategy IDs) so the AI resolver knows the new option.
5. Updating `service/presets.go` so `GET /preset_strategies` returns the new strategy with display name and default params.

Five edits across four files for one strategy. The strategy package also has **zero test coverage** despite consisting almost entirely of pure math (SMA, EMA, RSI, MACD, Sharpe).

## Goals

- Make adding a strategy a one-file + one `init()` change.
- Eliminate stringly-typed parameters; validate at factory time.
- Cover indicators and each strategy with table-driven tests, including golden tests for backtest results to prevent silent semantic regressions.
- Keep the public HTTP API (`POST /quant_task/tasks`, `GET /preset_strategies`) byte-identical.

## Non-goals

- No changes to orchestrator concurrency, screener, batch, WebSocket broadcast, Kafka, repository, or controller layers.
- No splitting of `Engine` (Position / EquityRecorder / RiskGuard) — `Engine` stays as one struct (~263 lines, tightly coupled state).
- No typed-per-strategy `dto.CreateTaskRequest.Params` (stays `map[string]any` at the controller boundary).
- No error code → HTTP status mapping layer.
- No frontend or Python agent changes.

## Architecture

### Package Layout (After)

```
internal/module/quant_task/service/strategy/
├── doc.go              # Package doc (replaces dispatcher.go top comment)
├── strategy.go         # Strategy interface, Meta, Factory, sentinel errors,
│                       # decodeParams helper, RunBacktest top-level entry
├── registry.go         # Register / Get / List + thread-safe map
├── engine.go           # Engine struct + Run method (loop owned here)
├── indicators.go       # SMA / EMA / CalcRSI / CalcMACD / CalcSharpe / Round (unchanged)
├── ma_cross.go         # struct + Params struct + factory + init()
├── rsi.go              # ...
├── macd.go
├── bollinger.go
├── volume_breakout.go
├── triple_ma.go
├── testdata/
│   ├── ma_cross_golden.json
│   ├── rsi_golden.json
│   └── ... (one per strategy)
├── strategy_test.go    # RunBacktest end-to-end errors
├── registry_test.go    # Register dup panic, Get unknown, List sort stable
├── engine_test.go      # Buy/Sell/CheckTPSL/RecordEquity edge cases
├── indicators_test.go  # Math correctness (table-driven)
└── <strategy>_test.go  # One per strategy: factory validation + golden test
```

**Removed files**: `dispatcher.go` (replaced by `RunBacktest` + registry), `service/presets.go` (folded into per-strategy `Meta`), `service/backtest.go` (1-line wrapper, callers move to `strategy.RunBacktest`).

### Strategy Interface

```go
package strategy

type Meta struct {
    ID            string         // "ma_crossover" — must match the preset_id used by clients
    DisplayName   string         // "双均线交叉" — shown in UI and used by AI resolver
    Description   string         // One-sentence summary; surfaced to AI prompt builder
    MinBars       int            // Minimum candles before OnCandle is called (replaces ad-hoc i > 26 checks)
    DefaultParams map[string]any // Defaults shown in the frontend form and used when client omits params
}

// Strategy is a signal generator. The factory returns a fresh instance per
// backtest; the same instance is reused across every candle within one run.
type Strategy interface {
    Meta() Meta
    OnCandle(i int, candles []KLineData, e *Engine)
}

// Factory parses, validates, and constructs a Strategy. Called once at the
// start of each backtest run. Errors here become ErrInvalidParams.
type Factory func(rawParams map[string]any) (Strategy, error)
```

### State Ownership Rules

| State | Owner | Notes |
|---|---|---|
| `cash`, `shares`, `entryPrice`, `entryCost` | `Engine` | Strategies never mutate; they call `e.Buy(i, reason)` / `e.Sell(i, reason)` |
| `equityCurve`, `benchmarkCurve`, `dailyReturns`, `peak`, `maxDrawdown`, `prevEquity` | `Engine` | Updated each candle by `Engine.RecordEquity(i)` |
| `trades`, `tradeCount`, `winCount` | `Engine` | Mutated by Buy/Sell |
| `tpPct`, `slPct`, `maxPosPct` (risk knobs) | `Engine` | Set in `NewEngine` from `BacktestParams` |
| Strategy-private state (e.g. cached SMA arrays, last RSI value) | `Strategy` instance fields | Lazy-init in first `OnCandle` is fine; never mutate `params` after factory |

**Invariant**: `Strategy.OnCandle` only calls `e.Buy` and `e.Sell`. It does not touch other Engine state.

### Top-level Flow

```
controller.CreateTask
   → service.runSingleBacktest        (orchestrator.go — unchanged, except call site)
   → strategy.RunBacktest(presetID, candles, backtestParams, strategyParams)
       1. Validate preset (ErrUnknownStrategy)
       2. factory(strategyParams)      (ErrInvalidParams)
       3. NewEngine + Engine.Run(strat)
       4. Engine.Finalize → TaskResultResponse
```

### Engine.Run

Engine gains one method; existing `NewEngine`, `Buy`, `Sell`, `CheckTPSL`, `RecordEquity`, `Finalize` are unchanged.

```go
func (e *Engine) Run(s Strategy) *runState {
    minBars := s.Meta().MinBars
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

func (rs *runState) Finalize(taskID, name string) taskDTO.TaskResultResponse {
    return rs.engine.Finalize(taskID, name)
}
```

`*runState` provides a hook point for future post-processing (warm-up, multi-asset rollup) without breaking the chained call shape `engine.Run(strat).Finalize(taskID, name)`.

### Registry

```go
package strategy

import (
    "errors"
    "fmt"
    "sort"
    "sync"
)

var (
    regMu     sync.RWMutex
    factories = map[string]Factory{}
    metas     = map[string]Meta{}
)

func Register(meta Meta, f Factory) {
    regMu.Lock()
    defer regMu.Unlock()
    if _, dup := factories[meta.ID]; dup {
        panic(fmt.Sprintf("strategy: duplicate registration for %q", meta.ID))
    }
    factories[meta.ID] = f
    metas[meta.ID] = meta
}

func Get(id string) (Factory, error) {
    regMu.RLock()
    defer regMu.RUnlock()
    f, ok := factories[id]
    if !ok {
        return nil, fmt.Errorf("%w: %q (registered: %v)", ErrUnknownStrategy, id, idsLocked())
    }
    return f, nil
}

// MetaOf returns the registered Meta for an ID. Used by strategy implementations
// in their Meta() method to avoid duplicating the literal Meta in two places.
// Returns zero Meta if not registered (only happens if Meta() is called before init,
// which is a programmer error).
func MetaOf(id string) Meta {
    regMu.RLock()
    defer regMu.RUnlock()
    return metas[id]
}

func List() []Meta { /* returns deep-copied slice sorted by ID */ }

// idsLocked returns sorted registered IDs for error messages. Caller holds regMu.
func idsLocked() []string { /* sorted keys of factories */ }
```

`Register` panics on duplicate IDs. This is a programmer error caught at startup (during `init()`), never at runtime.

### Params Decoding

Use `github.com/mitchellh/mapstructure/v2` to decode `map[string]any` into typed structs. Handles JSON's `float64 → int` quirk and tag-based field mapping.

```go
func decodeParams(raw map[string]any, dst any) error {
    if raw == nil { return nil }
    decoder, err := mapstructure.NewDecoder(&mapstructure.DecoderConfig{
        WeaklyTypedInput: true,  // "5" → 5, 5.0 → 5
        Result:           dst,
        ErrorUnused:      false, // tolerate extra fields from frontend
    })
    if err != nil { return err }
    return decoder.Decode(raw)
}
```

Per-strategy business rules (e.g. `short_ma < long_ma`) are validated by hand inside the factory after decoding. No `validator/v10` dependency; each strategy has 2–4 params, hand validation is cheaper than another framework.

### Sentinel Errors

```go
var (
    ErrUnknownStrategy     = errors.New("strategy: unknown preset id")
    ErrInsufficientCandles = errors.New("strategy: insufficient candles")
    ErrInvalidParams       = errors.New("strategy: invalid params")
)
```

Wrapping rules:
- `RunBacktest` returns errors wrapped with `%w` so callers can use `errors.Is`.
- Factory business validation errors wrap `ErrInvalidParams`.
- `ErrInsufficientCandles` carries `got=N, need=M` context.

Caller behavior in `orchestrator.go::runSingleBacktest` is unchanged: it calls `s.markFailed(ctx, taskID, err.Error())`. The error string flows to the frontend via WebSocket and DB.

### Strategy File Template (ma_cross.go)

```go
package strategy

import (
    "fmt"
    "math"
    marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

func init() {
    Register(Meta{
        ID:            "ma_crossover",
        DisplayName:   "双均线交叉",
        Description:   "MA short crosses above/below MA long → buy/sell.",
        MinBars:       20,
        DefaultParams: map[string]any{"short_ma": 5, "long_ma": 20},
    }, NewMACrossover)
}

type MACrossoverParams struct {
    ShortMA int `mapstructure:"short_ma"`
    LongMA  int `mapstructure:"long_ma"`
}

type MACrossover struct {
    p                MACrossoverParams
    shortMA, longMA  []float64
}

func NewMACrossover(raw map[string]any) (Strategy, error) {
    p := MACrossoverParams{ShortMA: 5, LongMA: 20}
    if err := decodeParams(raw, &p); err != nil {
        return nil, fmt.Errorf("%w: %v", ErrInvalidParams, err)
    }
    if p.ShortMA < 1 || p.ShortMA > 200 {
        return nil, fmt.Errorf("%w: short_ma must be in [1,200], got %d", ErrInvalidParams, p.ShortMA)
    }
    if p.LongMA <= p.ShortMA || p.LongMA > 500 {
        return nil, fmt.Errorf("%w: long_ma must be in (short_ma, 500], got %d", ErrInvalidParams, p.LongMA)
    }
    return &MACrossover{p: p}, nil
}

func (s *MACrossover) Meta() Meta { return MetaOf("ma_crossover") }

func (s *MACrossover) OnCandle(i int, candles []marketDTO.KLineData, e *Engine) {
    if s.shortMA == nil {
        s.shortMA = SMA(candles, s.p.ShortMA)
        s.longMA  = SMA(candles, s.p.LongMA)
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

### Presets Migration

Today: strategy metadata is split across `service/presets.go` (display name, defaults), `strategy/dispatcher.go` (the switch), `strategy/<x>.go` (parameter parsing), and `service/ai_strategy.go` (hard-coded LLM prompt list). Adding a strategy means touching all four.

After: `Meta` is the single source of truth. Each strategy registers its own metadata in `init()`.

- `service/presets.go` → deleted.
- `service.go::ListPresets` becomes a one-liner: `return strategy.List()` mapped to `dto.PresetStrategy`.
- `ai_strategy.go::ResolvePreset` rebuilds its prompt from `strategy.List()` instead of a hard-coded string. New strategies become AI-resolvable automatically.

`dto.PresetStrategy` may need a small adjustment if its current shape doesn't map cleanly from `Meta`. The HTTP wire format for `GET /preset_strategies` stays identical.

## Testing Strategy

| Target | Approach | Coverage |
|---|---|---|
| `indicators.go` | Table-driven, known input → known output, cross-checked against Pandas | 100% line |
| `registry.go` | Standard tests: dup panics, unknown ID errors, List sort stable | 100% line |
| `strategy.go::RunBacktest` | Table-driven: empty candles, unknown preset, bad params, happy path | All error branches |
| `engine.go` | Edge cases: cash=0 buy refusal, limit-up/down bar refusal, TP/SL ordering, Finalize auto-close | High |
| Each strategy `<x>_test.go` | (a) Factory param validation; (b) Golden test: fixed candles + fixed params → exact trade count, exact PnL | All strategies |
| Whole package | Aim ≥80% line coverage; indicators 100% | Measured via `go test -cover` |

**Golden tests** use JSON fixtures in `testdata/<strategy>_golden.json` (100–200 candles, hand-constructed for predictability). Expected output (`TotalReturnPct`, `TradeCount`, `Trades` array) is encoded in the test code. If the engine's economic semantics change, golden tests break loudly — that is the point.

**No new test framework**. Standard `testing` + table-driven. No testify, no ginkgo.

## Migration Steps

Each step is an independent commit, builds and tests green, and is independently revertible.

| # | Step | Files Touched | Validation |
|---|---|---|---|
| 1 | Add `strategy.go` (interface, Meta, Factory, errors, decodeParams), `registry.go`, `doc.go`. Don't wire into anything. | New files only | `go build ./...` |
| 2 | Add `indicators_test.go` and `registry_test.go`. | New tests only | `go test ./internal/module/quant_task/service/strategy/...` |
| 3 | Add `Engine.Run` method and `RunBacktest` top-level function. **Coexist with old dispatcher.** | `engine.go` (+ method), `strategy.go` (+ function) | Manual: run a backtest via old path and via new path, compare results |
| 4 | Add v2 strategy files (e.g. `ma_cross_v2.go`) implementing the new interface, plus `<strategy>_test.go` with golden fixtures. Old files untouched. | New files only | New tests pass; old dispatcher still routes to old files |
| 5 | Switch the single caller (`service/backtest.go::runBacktest`, called from `orchestrator.go`) to invoke `strategy.RunBacktest` directly. Delete `dispatcher.go` (no longer reached) and the v1 strategy files (now dead code). Rename v2 files to v1 names. | `service/backtest.go`, `orchestrator.go` (call site), delete `dispatcher.go` + 6 v1 files, rename 6 v2 files | All tests pass; integration test (POST `/quant_task/tasks` for each preset) returns expected shape |
| 6 | Migrate presets: fold `service/presets.go` content into per-strategy `Meta`. Update `service.go::ListPresets` to map from `strategy.List()`. Update `ai_strategy.go` to build its LLM prompt's strategy list from `strategy.List()` instead of a hard-coded string. | `service.go`, `ai_strategy.go`, delete `presets.go` | `GET /preset_strategies` returns same shape; `/agent/strategy` still resolves NL → preset_id correctly |
| 7 | Cleanup: delete `service/backtest.go` (now a 1-line wrapper around `strategy.RunBacktest` with no remaining callers). Update package doc. | Cleanup | Full test suite + manual end-to-end on every preset |

**Rollback**: any step can be `git revert`-ed independently without affecting later steps' files.

## Acceptance Criteria

- All existing Go tests pass; new `strategy/` tests pass.
- `go vet ./...` and `go build ./...` clean.
- For each preset, an end-to-end backtest from the frontend produces a result that matches the pre-refactor implementation on the same candles: identical `Trades` array (same time, action, reason, shares; PnL and price within ±0.01); identical `TradeCount`; metrics (`TotalReturnPct`, `MaxDrawdownPct`, `SharpeRatio`, `WinRatePct`) within ±0.001. (Verified by storing pre-refactor result JSONs and diffing with a tolerance script.)
- A new strategy (e.g. `kdj`) can be added in one new file plus one `init()` call, with no other files touched. Adding it serves as the final verification that extension cost has dropped.

## New Dependencies

- `github.com/mitchellh/mapstructure/v2` — params decoding. Standard Go ecosystem package, MIT license.

No other new dependencies.

## Risks & Mitigations

| Risk | Likelihood | Mitigation |
|---|---|---|
| Refactor changes economic results silently | Medium | Golden tests with byte-level comparison; manual end-to-end diff on each preset |
| `mapstructure` rejects existing client payloads | Low | `WeaklyTypedInput: true` + `ErrorUnused: false` accept current loose JSON; integration tests cover known shapes |
| `init()`-based registration breaks if package is imported lazily | Low | Strategy package is imported by `service` package at startup; verified by `service.NewService` constructor path |
| Engine.Run signature insufficient for future multi-asset | Medium | `*runState` return is a hook point; revisit when actually needed |

## Open Questions Resolved

1. **Golden test data location**: JSON fixtures in `testdata/` (chosen over hardcoded arrays for readability).
2. **`mapstructure/v2` dependency**: accepted.
3. **Migration granularity**: 7 incremental commits (chosen over single large commit for review/revert safety).
