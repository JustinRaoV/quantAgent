# Strategy Package Refactor — Design

**Date:** 2026-05-12
**Scope:** `services/api-gateway-go/internal/module/quant_task/service/strategy/` + adjacent preset registry in `service/`
**Status:** Approved (sections §1–§3 + post-review revision); pending implementation plan
**Revision:** Post-self-review fixes — Meta gained ParamSpec (with label/min/max for frontend) + Category; Strategy interface gained `MinBars()` and lost `Meta()` (made redundant by `MetaOf`); migration step validations clarified.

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
- Keep the public HTTP API (`POST /quant_task/tasks`, `GET /preset_strategies`) backward-compatible. Backtest results match within numerical tolerances spelled out in Acceptance Criteria. The `GET /preset_strategies` JSON shape is preserved for `ma_crossover`; the other 5 strategies will newly expose their `Parameters` field (see Risks).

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
├── strategy.go         # Strategy interface, Meta, ParamSpec, Factory, sentinel errors,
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

// ParamSpec describes one strategy parameter for both validation and frontend display.
// JSON field names mirror the existing dto.PresetStrategy.Parameters shape so that
// GET /preset_strategies stays wire-compatible.
type ParamSpec struct {
    Default any    `json:"value"`         // Default applied when client omits the param
    Label   string `json:"label"`         // Human-readable label for the frontend form
    Min     any    `json:"min,omitempty"` // Optional inclusive bound (int or float)
    Max     any    `json:"max,omitempty"` // Optional inclusive bound
}

type Meta struct {
    ID          string               // "ma_crossover" — must match the preset_id used by clients
    DisplayName string               // "双均线交叉 (MA5/MA20)" — shown in UI; used as result.StrategyName
    Description string               // One-sentence summary; surfaced to AI prompt builder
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
    OnCandle(i int, candles []KLineData, e *Engine)
}

// Factory parses, validates, and constructs a Strategy. Called once at the
// start of each backtest run. Errors here become ErrInvalidParams.
type Factory func(rawParams map[string]any) (Strategy, error)
```

**Note**: The Strategy interface intentionally does NOT include a `Meta()` method. The strategy ID is already known to `RunBacktest` (it's the `presetID` argument); duplicating it inside each strategy struct would put the literal in two places per file and cost a registry-locked map lookup per run. `RunBacktest` calls `MetaOf(presetID)` once to fetch DisplayName for `Finalize`.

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
       1. meta := MetaOf(presetID)
       2. Validate preset via Get(presetID) (ErrUnknownStrategy)
       3. factory(strategyParams)            (ErrInvalidParams)
       4. NewEngine + Engine.Run(strat)
       5. runState.Finalize(taskID, meta.DisplayName) → TaskResultResponse
```

### Engine.Run

Engine gains one method; existing `NewEngine`, `Buy`, `Sell`, `CheckTPSL`, `RecordEquity`, `Finalize` are unchanged.

```go
func (e *Engine) Run(s Strategy) *runState {
    minBars := s.MinBars()  // dynamic — depends on the strategy's bound params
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

func (rs *runState) Finalize(taskID, displayName string) taskDTO.TaskResultResponse {
    return rs.engine.Finalize(taskID, displayName)
}
```

`*runState` provides a hook point for future post-processing (warm-up, multi-asset rollup) without breaking the chained call shape `engine.Run(strat).Finalize(taskID, displayName)`.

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

// MetaOf returns the registered Meta for an ID. Called by RunBacktest to fetch
// DisplayName for Engine.Finalize. Returns zero Meta if not registered.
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
        ID:          "ma_crossover",
        DisplayName: "双均线交叉 (MA5/MA20)",
        Description: "5日均线上穿20日均线时买入，下穿时卖出。经典趋势跟随策略。",
        Category:    "趋势跟踪",
        Params: map[string]ParamSpec{
            "short_ma": {Default: 5,  Label: "短周期均线", Min: 2, Max: 120},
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

// MinBars is dynamic: only as many bars as the longest MA window needs.
// (LongMA-1 because SMA emits a non-NaN value at index LongMA-1.)
func (s *MACrossover) MinBars() int { return s.p.LongMA }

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

**Note**: `Meta.Params` only carries the schema (defaults + bounds for the frontend form). The factory enforces the same bounds at runtime, returning `ErrInvalidParams` for out-of-range values. Keeping the bounds in both places is intentional duplication: the schema is for the frontend; the factory check is authoritative because clients can bypass the frontend.

### Presets Migration

Today: strategy metadata is split across `service/presets.go` (display name, category, parameter schema), `strategy/dispatcher.go` (the switch), `strategy/<x>.go` (parameter parsing), and `service/ai_strategy.go` (hard-coded `presetList` constant + hard-coded `validPresets` slice). Adding a strategy means touching all four.

After: `Meta` is the single source of truth. Each strategy registers its own metadata in `init()`.

- `service/presets.go` → deleted (`presetStrategies` array, `listPresets`, `resolvePresetName` all gone).
- `service.go::ListPresetStrategies` becomes:
  ```go
  func (s *service) ListPresetStrategies() dto.ListPresetsResponse {
      metas := strategy.List()
      items := make([]dto.PresetStrategy, len(metas))
      for i, m := range metas {
          items[i] = dto.PresetStrategy{
              ID: m.ID, Name: m.DisplayName, Description: m.Description,
              Category: m.Category, Parameters: paramSpecsToWire(m.Params),
          }
      }
      return dto.ListPresetsResponse{Items: items}
  }
  ```
  `paramSpecsToWire` converts `map[string]ParamSpec` to `map[string]any` matching the existing JSON shape — `ParamSpec`'s `json` tags (`value`/`label`/`min`/`max`) are designed to render identically.
- `ai_strategy.go`: replace the hard-coded `presetList` constant and `validPresets` slice with values derived from `strategy.List()` at resolver construction time:
  ```go
  func newAIStrategyResolver(cfg configReader) *aiStrategyResolver {
      metas := strategy.List()
      ids := make([]string, len(metas))
      var promptLines []string
      for i, m := range metas {
          ids[i] = m.ID
          promptLines = append(promptLines, fmt.Sprintf("- %-15s : %s", m.ID, m.Description))
      }
      return &aiStrategyResolver{
          cfg: cfg,
          httpClient: &http.Client{Timeout: 12 * time.Second},
          validIDs: ids,
          presetList: strings.Join(promptLines, "\n"),
      }
  }
  ```
  New strategies become AI-resolvable automatically — no prompt editing required.

The HTTP wire format for `GET /preset_strategies` stays identical (verified by JSON diff in step 6).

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
| 1 | Add `strategy.go` (interface, Meta, ParamSpec, Factory, errors, decodeParams, RunBacktest stub), `registry.go` (Register/Get/MetaOf/List), `doc.go`. Don't wire into anything. | New files only | `go build ./...` clean |
| 2 | Add `indicators_test.go` (math correctness for SMA/EMA/RSI/MACD/CalcSharpe) and `registry_test.go` (dup-Register panics, Get on unknown returns ErrUnknownStrategy, List sort stable). | New tests only | `go test ./internal/module/quant_task/service/strategy/...` passes |
| 3 | Add `Engine.Run(strat) *runState` method + `runState.Finalize` + complete the `RunBacktest` body (lookup → factory → engine.Run → finalize). Old `dispatcher.RunBacktest` unchanged. | `engine.go` (add method), `strategy.go` (complete RunBacktest) | `go build ./...` clean. (No runtime path test possible yet — registry is empty until step 4.) |
| 4 | Add v2 strategy files (e.g. `ma_cross_v2.go`) implementing the new interface (`MinBars()` + `OnCandle`) and registering Meta in `init()`. Add `<strategy>_test.go` with golden fixtures in `testdata/`. Old v1 files (`ma_cross.go` etc.) and `dispatcher.go` untouched. | New files only | `go test ./...strategy/...` passes (all v2 strategies tested via `strategy.RunBacktest` direct calls). Old HTTP path still goes through `dispatcher.go` unaffected. |
| 5 | Switch the single caller (`service/backtest.go::runBacktest`, called from `orchestrator.go`) to invoke `strategy.RunBacktest` directly. Delete `dispatcher.go` (no longer reached) and the v1 strategy files (now dead code). Rename v2 files to v1 names. | `service/backtest.go`, `orchestrator.go` (call sites — there are 3: one in runSingleBacktest, one in runScreener, one in runBatchBacktest), delete `dispatcher.go` + 6 v1 files, rename 6 v2 files | All tests pass; integration test: POST `/api/v1/quant_task/tasks` for each preset returns the expected result shape |
| 6 | Migrate presets: fold `service/presets.go` content into per-strategy `Meta` (Category, Params with ParamSpec). Rewrite `service.go::ListPresetStrategies` to map `strategy.List()` to `[]dto.PresetStrategy` (the wire format stays identical because ParamSpec's JSON tags mirror the existing `Parameters` field shape). Rewrite `ai_strategy.go::presetList` constant + `validPresets` slice to be built from `strategy.List()` at resolver construction. | `service.go` (rewrite `ListPresetStrategies`), `ai_strategy.go` (presetList + validPresets both derived from registry), delete `presets.go` | `GET /preset_strategies` JSON output diffs cleanly against pre-refactor output (use `jq` for whitespace-insensitive compare). `/agent/strategy` still resolves NL → preset_id correctly. |
| 7 | Cleanup: delete `service/backtest.go` (now a 1-line wrapper around `strategy.RunBacktest` with no remaining callers — `orchestrator.go` calls `strategy.RunBacktest` directly after step 5). Update package doc. | Delete `backtest.go`, update `doc.go` | Full test suite passes; manual end-to-end: create one task via UI for each preset, verify result render. |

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
| Refactor changes economic results silently | Medium | Golden tests against fixtures; tolerance-based diff (±0.01 prices, ±0.001 metrics) on each preset; CI fails on regression |
| `mapstructure` rejects existing client payloads | Low | `WeaklyTypedInput: true` + `ErrorUnused: false` accept current loose JSON; integration tests cover known shapes |
| `init()`-based registration breaks if package is imported lazily | Low | Strategy package is imported by `service` package at startup; verified by `service.NewService` constructor path |
| Engine.Run signature insufficient for future multi-asset | Medium | `*runState` return is a hook point; revisit when actually needed |
| 5 strategies (rsi/macd/bollinger/volume_breakout/triple_ma) gain `Parameters` field they previously didn't expose; old frontend may not handle them | Low | Existing frontend code already parses `Parameters` for `ma_crossover` — adding it to the others reuses the same render path. If issues emerge, frontend ticket is small (one form component change), not a blocker for this refactor. |

## Open Questions Resolved

1. **Golden test data location**: JSON fixtures in `testdata/` (chosen over hardcoded arrays for readability).
2. **`mapstructure/v2` dependency**: accepted.
3. **Migration granularity**: 7 incremental commits (chosen over single large commit for review/revert safety).
4. **Strategy.Meta() method**: removed from interface. The strategy ID is known to `RunBacktest` (it's the `presetID` argument); making each strategy duplicate it would put the literal in two places per file and cost a registry-locked map lookup per run. `RunBacktest` calls `MetaOf(presetID)` once.
5. **MinBars location**: `MinBars()` is a method on Strategy (not a Meta field) so it can depend on bound parameters — a MA crossover with `long_ma=200` reports 200, with `long_ma=20` reports 20. This avoids the conservative-max waste that a static field would force.
6. **ParamSpec carries label/min/max for the frontend**: the existing `dto.PresetStrategy.Parameters` shape includes `value/label/min/max` per param. ParamSpec's JSON tags mirror this so the wire format stays identical. The factory still validates bounds independently — clients can bypass the frontend.
