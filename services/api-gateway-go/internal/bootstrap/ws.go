package bootstrap

import "quantagent/services/api-gateway-go/internal/pkg/ws"

func InitHub(cfg WSConfig) *ws.Hub {
	return ws.NewHub(cfg.BroadcastBuffer)
}
