package dto

type ConfigItem struct {
	Key   string `json:"key" binding:"required"`
	Value string `json:"value" binding:"required"`
}

type SetConfigRequest struct {
	Configs []ConfigItem `json:"configs" binding:"required"`
}

type GetAllConfigsResponse struct {
	Configs []ConfigItem `json:"configs"`
}
