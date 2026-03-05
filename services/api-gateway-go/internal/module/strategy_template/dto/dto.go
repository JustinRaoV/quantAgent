package dto

// StrategyTemplate is a user-saved strategy configuration that can be reloaded.
type StrategyTemplate struct {
	ID           string                 `json:"id"`
	UserID       string                 `json:"user_id"`
	Name         string                 `json:"name"`
	PresetID     string                 `json:"preset_id,omitempty"`
	StrategyText string                 `json:"strategy_text,omitempty"`
	Symbols      []string               `json:"symbols,omitempty"`
	Interval     string                 `json:"interval,omitempty"`
	Params       map[string]interface{} `json:"params,omitempty"`
	CreatedAt    int64                  `json:"created_at"`
	UpdatedAt    int64                  `json:"updated_at"`
}

type SaveTemplateRequest struct {
	Name         string                 `json:"name" binding:"required,min=1,max=100"`
	PresetID     string                 `json:"preset_id"`
	StrategyText string                 `json:"strategy_text"`
	Symbols      []string               `json:"symbols"`
	Interval     string                 `json:"interval"`
	Params       map[string]interface{} `json:"params,omitempty"`
}

type ListTemplatesResponse struct {
	Items []StrategyTemplate `json:"items"`
	Total int                `json:"total"`
}
