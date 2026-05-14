package strategy

import (
	"errors"
	"fmt"

	"github.com/go-viper/mapstructure/v2"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	taskDTO "quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

// MinCandles is the minimum number of candles required for any back-test.
const MinCandles = 40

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

// Factory parses, validates, and constructs a Strategy. Each Factory
// implementation is responsible for wrapping its own validation errors
// with ErrInvalidParams (using fmt.Errorf("%w: ...", ErrInvalidParams, ...))
// so callers can use errors.Is(err, ErrInvalidParams) to detect bad params.
// RunBacktest does NOT wrap factory errors itself.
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
