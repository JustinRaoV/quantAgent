package controller

import (
	"log"
	"net/http"
	"strconv"
	"time"

	"quantagent/services/api-gateway-go/internal/module/market_data/dto"
	"quantagent/services/api-gateway-go/internal/module/market_data/service"
	"quantagent/services/api-gateway-go/internal/pkg/ws"

	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
)

type HTTPController struct {
	service  service.Service
	hub      *ws.Hub
	upgrader websocket.Upgrader
}

func NewHTTPController(svc service.Service, hub *ws.Hub) *HTTPController {
	return &HTTPController{
		service: svc,
		hub:     hub,
		upgrader: websocket.Upgrader{
			CheckOrigin: func(*http.Request) bool { return true },
		},
	}
}

func (h *HTTPController) GetKLines(c *gin.Context) {
	symbol := c.Query("symbol")
	if symbol == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "symbol is required"})
		return
	}

	req := dto.GetKLinesRequest{
		Symbol:   symbol,
		Interval: fallback(c.Query("interval"), "1d"),
		Start:    c.Query("start"),
		End:      c.Query("end"),
	}

	resp, err := h.service.GetKLines(c.Request.Context(), req)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": resp})
}

func (h *HTTPController) GetSymbols(c *gin.Context) {
	limit := 200
	if raw := c.Query("limit"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{"error": "invalid limit"})
			return
		}
		limit = parsed
	}

	req := dto.ListSymbolsRequest{
		Keyword:  c.Query("keyword"),
		Limit:    limit,
		Industry: c.Query("industry"),
	}

	resp, err := h.service.GetSymbols(c.Request.Context(), req)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": resp})
}

func (h *HTTPController) GetSectors(c *gin.Context) {
	resp, err := h.service.GetSectors(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": resp})
}

func (h *HTTPController) GetOverview(c *gin.Context) {
	resp, err := h.service.GetOverview(c.Request.Context())
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": resp})
}

func (h *HTTPController) MarketDataWS(c *gin.Context) {
	conn, err := h.upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "websocket upgrade failed"})
		return
	}

	client := ws.NewClient(uuid.NewString(), conn, 256)
	h.hub.Register(client)

	symbol := c.Query("symbol")
	if symbol != "" {
		h.hub.Subscribe(client, "market_data.tick."+symbol)
	}

	go client.WritePump(log.Default())

	defer func() {
		h.hub.Unregister(client)
		_ = conn.Close()
	}()

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			return
		}

		h.hub.Broadcast(ws.Message{
			Type:      ws.MessageTypeMarketDataPush,
			Topic:     "",
			RequestID: "",
			TaskID:    "",
			Symbol:    symbol,
			TS:        time.Now().Unix(),
			Data:      gin.H{"message": "placeholder"},
		})
	}
}

func fallback(value, defaultValue string) string {
	if value == "" {
		return defaultValue
	}
	return value
}
