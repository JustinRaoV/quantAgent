package controller

import (
	"net/http"

	"quantagent/services/api-gateway-go/internal/module/config/dto"
	"quantagent/services/api-gateway-go/internal/module/config/service"

	"github.com/gin-gonic/gin"
)

type HTTPController struct {
	svc service.Service
}

func NewHTTPController(svc service.Service) *HTTPController {
	return &HTTPController{svc: svc}
}

func (c *HTTPController) GetAllConfigs(ctx *gin.Context) {
	res, err := c.svc.GetAllConfigs(ctx.Request.Context())
	if err != nil {
		ctx.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	ctx.JSON(http.StatusOK, gin.H{
		"code":    0,
		"message": "success",
		"data":    res,
	})
}

func (c *HTTPController) SetConfigs(ctx *gin.Context) {
	var req dto.SetConfigRequest
	if err := ctx.ShouldBindJSON(&req); err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{"error": "invalid request format"})
		return
	}

	if err := c.svc.SetConfigs(ctx.Request.Context(), req); err != nil {
		ctx.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	ctx.JSON(http.StatusOK, gin.H{
		"code":    0,
		"message": "success",
	})
}
