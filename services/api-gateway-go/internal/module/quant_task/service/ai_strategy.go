package service

// ai_strategy.go — Natural-language strategy resolver.
//
// Reads the ARK (Doubao) credentials from the config store and sends the
// user's free-text rule to the chat API, asking the model to map it to one
// of the six built-in preset strategy IDs.
//
// Design decisions:
//   - Falls back to "ma_crossover" when the API key is missing or the call
//     fails, so the back-test can still proceed.
//   - Uses a single, deterministic system prompt with a strict JSON output
//     format so the response is machine-readable without a heavy parser.
//   - Intentionally kept as a standalone file with no extra dependencies so
//     it is easy to swap in a different model or provider later.

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// configReader is the minimal interface we need from the config module.
type configReader interface {
	GetConfig(ctx context.Context, key string) (string, error)
}

// aiStrategyResolver holds a lazy reference to the config store.
type aiStrategyResolver struct {
	cfg        configReader
	httpClient *http.Client
}

// newAIStrategyResolver creates a resolver.  cfg may be nil; calls will then
// always return the default preset without attempting an LLM round-trip.
func newAIStrategyResolver(cfg configReader) *aiStrategyResolver {
	return &aiStrategyResolver{
		cfg: cfg,
		httpClient: &http.Client{
			Timeout: 12 * time.Second,
		},
	}
}

// validPresets is the canonical list of built-in strategy IDs.
var validPresets = []string{
	"ma_crossover",
	"rsi_reversal",
	"macd_signal",
	"bollinger_band",
	"volume_breakout",
	"triple_ma",
}

const presetList = `
- ma_crossover    : 双均线交叉（MA5上穿MA20买入，下穿卖出）
- rsi_reversal    : RSI超买超卖反转（RSI<30买入，>70卖出）
- macd_signal     : MACD金叉买入、死叉卖出
- bollinger_band  : 布林带均值回归（触及下轨买入，上轨卖出）
- volume_breakout : 放量突破20日新高（量>均量2倍且创高买入）
- triple_ma       : 三均线多头排列（MA5>MA10>MA30买入）`

const systemPrompt = `你是一个A股量化策略专家。
用户会给你描述一段交易策略，请将其映射到以下六个预设策略ID之一，并以 JSON 格式回答。
可用的预设策略（ID: 描述）：
` + presetList + `

请直接返回 JSON，格式固定为：
{"preset_id": "<ID>", "reason": "<简短理由，中文>"}

只能选择上述 ID 之一，不能额外生成新 ID。`

// arkChatRequest matches the OpenAI-compatible request body used by Doubao / ARK.
type arkChatRequest struct {
	Model    string           `json:"model"`
	Messages []arkChatMessage `json:"messages"`
}

type arkChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type arkChatResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error,omitempty"`
}

// ResolvePreset maps a natural-language rule to a preset strategy ID.
// Returns "ma_crossover" and a user-visible message on any failure.
func (r *aiStrategyResolver) ResolvePreset(ctx context.Context, naturalLangRule string) (presetID string, displayMsg string) {
	if r.cfg == nil || strings.TrimSpace(naturalLangRule) == "" {
		return "ma_crossover", "未配置AI策略解析，使用默认策略: 双均线交叉"
	}

	apiKey, err := r.cfg.GetConfig(ctx, "ARK_API_KEY")
	if err != nil || strings.TrimSpace(apiKey) == "" {
		return "ma_crossover", "未配置ARK API Key，使用默认策略: 双均线交叉"
	}

	baseURL, _ := r.cfg.GetConfig(ctx, "ARK_BASE_URL")
	if baseURL == "" {
		baseURL = "https://ark.cn-beijing.volces.com/api/v3"
	}
	model, _ := r.cfg.GetConfig(ctx, "ARK_MODEL")
	if model == "" {
		model = "ep-20250517184903-q5k6c" // default doubao-pro endpoint
	}

	preset, reason, err := r.callARK(ctx, apiKey, baseURL, model, naturalLangRule)
	if err != nil {
		return "ma_crossover", fmt.Sprintf("AI解析失败（%s），使用默认策略: 双均线交叉", err.Error())
	}
	return preset, fmt.Sprintf("AI解析策略: %s — %s", preset, reason)
}

func (r *aiStrategyResolver) callARK(ctx context.Context, apiKey, baseURL, model, userRule string) (string, string, error) {
	reqBody := arkChatRequest{
		Model: model,
		Messages: []arkChatMessage{
			{Role: "system", Content: systemPrompt},
			{Role: "user", Content: "请将以下策略描述映射到一个预设策略 ID:\n\n" + userRule},
		},
	}
	bodyBytes, err := json.Marshal(reqBody)
	if err != nil {
		return "", "", err
	}

	endpoint := strings.TrimRight(baseURL, "/") + "/chat/completions"
	httpReq, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(bodyBytes))
	if err != nil {
		return "", "", err
	}
	httpReq.Header.Set("Content-Type", "application/json")
	httpReq.Header.Set("Authorization", "Bearer "+apiKey)

	resp, err := r.httpClient.Do(httpReq)
	if err != nil {
		return "", "", err
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(io.LimitReader(resp.Body, 32_768))
	if err != nil {
		return "", "", err
	}

	var arkResp arkChatResponse
	if err := json.Unmarshal(raw, &arkResp); err != nil {
		return "", "", fmt.Errorf("unmarshal error: %w", err)
	}
	if arkResp.Error != nil {
		return "", "", fmt.Errorf("ARK API error: %s", arkResp.Error.Message)
	}
	if len(arkResp.Choices) == 0 {
		return "", "", fmt.Errorf("empty choices from ARK")
	}

	content := strings.TrimSpace(arkResp.Choices[0].Message.Content)
	// Strip optional code-fence wrapper the model might add.
	content = strings.TrimPrefix(content, "```json")
	content = strings.TrimSuffix(content, "```")
	content = strings.TrimSpace(content)

	var parsed struct {
		PresetID string `json:"preset_id"`
		Reason   string `json:"reason"`
	}
	if err := json.Unmarshal([]byte(content), &parsed); err != nil {
		return "", "", fmt.Errorf("parse model output: %w (%s)", err, content)
	}

	// Validate the returned ID against our allow-list.
	for _, v := range validPresets {
		if parsed.PresetID == v {
			return parsed.PresetID, parsed.Reason, nil
		}
	}
	return "ma_crossover", "模型返回未知策略ID，fallback到双均线", nil
}
