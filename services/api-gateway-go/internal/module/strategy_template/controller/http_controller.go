package controller

import (
	"errors"
	"net/http"
	"strconv"

	"quantagent/services/api-gateway-go/internal/module/strategy_template/dto"
	"quantagent/services/api-gateway-go/internal/module/strategy_template/repository"
	"quantagent/services/api-gateway-go/internal/module/strategy_template/service"

	"github.com/gin-gonic/gin"
)

type HTTPController struct {
	svc service.Service
}

func NewHTTPController(svc service.Service) *HTTPController {
	return &HTTPController{svc: svc}
}

// SaveTemplate saves a new strategy template for the authenticated user.
func (h *HTTPController) SaveTemplate(c *gin.Context) {
	userID, _ := c.Get("user_id")
	var req dto.SaveTemplateRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "name is required"})
		return
	}

	t, err := h.svc.SaveTemplate(c.Request.Context(), userID.(string), req)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusCreated, gin.H{"data": t})
}

// ListTemplates returns all templates for the authenticated user.
func (h *HTTPController) ListTemplates(c *gin.Context) {
	userID, _ := c.Get("user_id")
	limit := 20
	if v := c.Query("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}

	resp, err := h.svc.ListTemplates(c.Request.Context(), userID.(string), limit)
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"data": resp})
}

// DeleteTemplate removes a template by ID.
func (h *HTTPController) DeleteTemplate(c *gin.Context) {
	userID, _ := c.Get("user_id")
	templateID := c.Param("template_id")
	if templateID == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "template_id is required"})
		return
	}

	err := h.svc.DeleteTemplate(c.Request.Context(), userID.(string), templateID)
	if err != nil {
		if errors.Is(err, repository.ErrTemplateNotFound) {
			c.JSON(http.StatusNotFound, gin.H{"error": "template not found"})
			return
		}
		c.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	c.JSON(http.StatusOK, gin.H{"message": "template deleted"})
}
