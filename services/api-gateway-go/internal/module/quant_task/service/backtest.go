// Package service wires together the quant_task domain.
//
// Back-testing logic lives in the strategy/ sub-package.
// This file is preserved only as a compile-time delegation shim so that
// existing callers inside this package continue to work without changes.
package service

import (
	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
	"quantagent/services/api-gateway-go/internal/module/quant_task/service/strategy"
)

// runBacktest delegates to the strategy dispatcher.
// Kept package-private to preserve the existing call site in orchestrator.go.
func runBacktest(taskID string, candles []marketDTO.KLineData, params dto.BacktestParams, taskParams map[string]interface{}, presetID string) (dto.TaskResultResponse, error) {
	return strategy.RunBacktestLegacy(taskID, candles, params, taskParams, presetID)
}
