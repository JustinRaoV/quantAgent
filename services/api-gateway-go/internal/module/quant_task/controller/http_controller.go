package controller

import (
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"time"

	"quantagent/services/api-gateway-go/internal/module/quant_task/dto"
	"quantagent/services/api-gateway-go/internal/module/quant_task/repository"
	"quantagent/services/api-gateway-go/internal/module/quant_task/service"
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

func (h *HTTPController) CreateTask(c *gin.Context) {
	var req dto.CreateTaskRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "invalid request body"})
		return
	}

	// Override user_id from JWT — never trust client-provided value.
	req.UserID = c.GetString("user_id")
	if req.UserID == "" {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "user_id not found in token"})
		return
	}

	// Validate input
	if err := req.Validate(); err != nil {
		c.JSON(http.StatusUnprocessableEntity, gin.H{"error": err.Error()})
		return
	}

	resp, err := h.service.CreateTask(c.Request.Context(), req)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusAccepted, gin.H{"data": resp})
}

func (h *HTTPController) ListPresets(c *gin.Context) {
	resp := h.service.ListPresetStrategies()
	c.JSON(http.StatusOK, gin.H{"data": resp})
}

func (h *HTTPController) GetTaskStatus(c *gin.Context) {
	taskID := c.Param("task_id")
	if taskID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "task_id is required"})
		return
	}

	resp, err := h.service.GetTaskStatus(c.Request.Context(), taskID)
	if err != nil {
		if errors.Is(err, repository.ErrTaskNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "task not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": resp})
}

func (h *HTTPController) GetTaskResult(c *gin.Context) {
	taskID := c.Param("task_id")
	if taskID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "task_id is required"})
		return
	}

	resp, err := h.service.GetTaskResult(c.Request.Context(), taskID)
	if err != nil {
		if errors.Is(err, repository.ErrTaskNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "task not found"})
			return
		}
		if errors.Is(err, repository.ErrTaskResultNotReady) {
			c.JSON(http.StatusConflict, gin.H{"error": "task result not ready"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": resp})
}

func (h *HTTPController) DeleteTask(c *gin.Context) {
	taskID := c.Param("task_id")
	if taskID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "task_id is required"})
		return
	}

	userID := c.GetString("user_id")
	err := h.service.DeleteTask(c.Request.Context(), userID, taskID)
	if err != nil {
		if errors.Is(err, repository.ErrTaskNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "task not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "task deleted"})
}

func (h *HTTPController) ListTasks(c *gin.Context) {
	userID := c.GetString("user_id")
	limit := 20
	if v := c.Query("limit"); v != "" {
		if n, err := parseIntQuery(v); err == nil && n > 0 {
			limit = n
		}
	}

	resp, err := h.service.ListTasks(c.Request.Context(), userID, limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}
	c.JSON(http.StatusOK, gin.H{"data": resp})
}

// CompareTasks returns results for multiple tasks, for side-by-side comparison.
// GET /api/v1/quant_task/tasks/compare?ids=id1,id2,id3
func (h *HTTPController) CompareTasks(c *gin.Context) {
	idsParam := c.Query("ids")
	if idsParam == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "ids query parameter is required (comma-separated)"})
		return
	}

	ids := strings.Split(idsParam, ",")
	filtered := make([]string, 0, len(ids))
	for _, id := range ids {
		id = strings.TrimSpace(id)
		if id != "" {
			filtered = append(filtered, id)
		}
	}
	if len(filtered) < 2 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "at least 2 task IDs required for comparison"})
		return
	}

	resp, err := h.service.CompareTasks(c.Request.Context(), filtered)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": resp})
}

func (h *HTTPController) QuantTaskWS(c *gin.Context) {
	conn, err := h.upgrader.Upgrade(c.Writer, c.Request, nil)
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "websocket upgrade failed"})
		return
	}

	client := ws.NewClient(uuid.NewString(), conn, 256)
	h.hub.Register(client)

	taskID := c.Query("task_id")
	if taskID != "" {
		h.hub.Subscribe(client, "quant_task.progress."+taskID)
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
			Type:      ws.MessageTypeQuantProgress,
			Topic:     "",
			RequestID: "",
			TaskID:    taskID,
			Symbol:    "",
			TS:        time.Now().Unix(),
			Data: gin.H{
				"status":   "running",
				"progress": 10,
				"stage":    "placeholder",
				"message":  "ws placeholder message",
			},
		})
	}
}

func parseIntQuery(s string) (int, error) {
	var n int
	_, err := fmt.Sscanf(s, "%d", &n)
	return n, err
}
