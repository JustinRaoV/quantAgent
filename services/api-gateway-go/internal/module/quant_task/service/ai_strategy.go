package service

// ai_strategy.go — Natural-language strategy resolver.
//
// Reads the ARK (Doubao) credentials from the config store and sends the
// user's free-text rule to the chat API, asking the model to map it to one
// of the built-in preset strategy IDs registered in the strategy package.
//
// Design decisions:
//   - Falls back to strategy.DefaultPresetID when the API key is missing or
//     the call fails, so the back-test can still proceed.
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

	"quantagent/services/api-gateway-go/internal/module/quant_task/service/strategy"
)

// configReader is the minimal interface we need from the config module.
type configReader interface {
	GetConfig(ctx context.Context, key string) (string, error)
}

// aiStrategyResolver holds a lazy reference to the config store.
//
// validIDs and presetList are derived from strategy.List() at construction time
// so newly-registered strategies become AI-resolvable automatically — no prompt
// editing required.
type aiStrategyResolver struct {
	cfg        configReader
	httpClient *http.Client
	validIDs   map[string]struct{}
	presetList string // pre-rendered list of "- <id> : <description>" lines
}

// newAIStrategyResolver creates a resolver.  cfg may be nil; calls will then
// always return the default preset without attempting an LLM round-trip.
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

// buildSystemPrompt renders the system prompt with the registry-derived preset list.
func (r *aiStrategyResolver) buildSystemPrompt() string {
	return `你是一个A股量化策略专家。
用户会给你描述一段交易策略，请将其映射到以下预设策略ID之一，并以 JSON 格式回答。
可用的预设策略（ID: 描述）：
` + r.presetList + `

请直接返回 JSON，格式固定为：
{"preset_id": "<ID>", "reason": "<简短理由，中文>"}

只能选择上述 ID 之一，不能额外生成新 ID。`
}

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
// Returns strategy.DefaultPresetID and a user-visible message on any failure.
func (r *aiStrategyResolver) ResolvePreset(ctx context.Context, naturalLangRule string) (presetID string, displayMsg string) {
	if r.cfg == nil || strings.TrimSpace(naturalLangRule) == "" {
		return strategy.DefaultPresetID, "未配置AI策略解析，使用默认策略: 双均线交叉"
	}

	apiKey, err := r.cfg.GetConfig(ctx, "ARK_API_KEY")
	if err != nil || strings.TrimSpace(apiKey) == "" {
		return strategy.DefaultPresetID, "未配置ARK API Key，使用默认策略: 双均线交叉"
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
		return strategy.DefaultPresetID, fmt.Sprintf("AI解析失败（%s），使用默认策略: 双均线交叉", err.Error())
	}
	return preset, fmt.Sprintf("AI解析策略: %s — %s", preset, reason)
}

func (r *aiStrategyResolver) callARK(ctx context.Context, apiKey, baseURL, model, userRule string) (string, string, error) {
	reqBody := arkChatRequest{
		Model: model,
		Messages: []arkChatMessage{
			{Role: "system", Content: r.buildSystemPrompt()},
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

	// Validate the returned ID against our allow-list (derived from registry).
	if _, ok := r.validIDs[parsed.PresetID]; ok {
		return parsed.PresetID, parsed.Reason, nil
	}
	return strategy.DefaultPresetID, "模型返回未知策略ID，fallback到双均线", nil
}
