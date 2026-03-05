package service

import (
	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
)

var presetStrategies = []dto.PresetStrategy{
	{
		ID:          "ma_crossover",
		Name:        "双均线交叉 (MA5/MA20)",
		Description: "5日均线上穿20日均线时买入，下穿时卖出。经典趋势跟随策略，适合中期趋势行情。",
		Category:    "趋势跟踪",
		Parameters: map[string]interface{}{
			"short_ma": map[string]interface{}{
				"value": float64(5),
				"label": "短周期均线",
				"min":   float64(2),
				"max":   float64(120),
			},
			"long_ma": map[string]interface{}{
				"value": float64(20),
				"label": "长周期均线",
				"min":   float64(5),
				"max":   float64(250),
			},
		},
	},

	{
		ID:          "rsi_reversal",
		Name:        "RSI 超买超卖反转",
		Description: "RSI(14) 低于30时超卖买入，高于70时超买卖出。适合震荡行情，捕捉短期反转。",
		Category:    "震荡反转",
	},
	{
		ID:          "macd_signal",
		Name:        "MACD 金叉死叉",
		Description: "MACD DIF上穿DEA(金叉)买入，DIF下穿DEA(死叉)卖出。兼顾趋势与动量。",
		Category:    "趋势跟踪",
	},
	{
		ID:          "bollinger_band",
		Name:        "布林带突破",
		Description: "价格触及布林带下轨买入，触及上轨卖出。利用统计回归特性，适合区间震荡。",
		Category:    "震荡反转",
	},
	{
		ID:          "volume_breakout",
		Name:        "放量突破",
		Description: "价格突破20日最高价且成交量达到20日均量的2倍时买入，跌破10日均线时卖出。",
		Category:    "突破策略",
	},
	{
		ID:          "triple_ma",
		Name:        "三均线系统 (MA5/MA10/MA30)",
		Description: "MA5 > MA10 > MA30时买入(多头排列)，MA5 < MA10时卖出。多重确认降低假信号。",
		Category:    "趋势跟踪",
	},
}

func listPresets() []dto.PresetStrategy {
	out := make([]dto.PresetStrategy, len(presetStrategies))
	copy(out, presetStrategies)
	return out
}

func resolvePresetName(presetID string) string {
	for _, p := range presetStrategies {
		if p.ID == presetID {
			return p.Name
		}
	}
	return ""
}
