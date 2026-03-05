package controller

import (
	"errors"
	"net/http"

	"quantagent/services/api-gateway-go/internal/module/auth/dto"
	"quantagent/services/api-gateway-go/internal/module/auth/service"

	"github.com/gin-gonic/gin"
)

type HTTPController struct {
	svc service.Service
}

func NewHTTPController(svc service.Service) *HTTPController {
	return &HTTPController{svc: svc}
}

func (c *HTTPController) Login(ctx *gin.Context) {
	var req dto.LoginRequest
	if err := ctx.ShouldBindJSON(&req); err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{"error": "invalid request format"})
		return
	}

	res, err := c.svc.Login(ctx.Request.Context(), req)
	if err != nil {
		if errors.Is(err, service.ErrInvalidCredentials) {
			ctx.JSON(http.StatusUnauthorized, gin.H{"error": "invalid username or password"})
			return
		}
		ctx.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	ctx.JSON(http.StatusOK, gin.H{
		"code":    0,
		"message": "success",
		"data":    res,
	})
}

func (c *HTTPController) Register(ctx *gin.Context) {
	var req dto.RegisterRequest
	if err := ctx.ShouldBindJSON(&req); err != nil {
		ctx.JSON(http.StatusBadRequest, gin.H{"error": "username (3-50 chars) and password (6-128 chars) required"})
		return
	}

	res, err := c.svc.Register(ctx.Request.Context(), req)
	if err != nil {
		if errors.Is(err, service.ErrUsernameTaken) {
			ctx.JSON(http.StatusConflict, gin.H{"error": "username already taken"})
			return
		}
		ctx.JSON(http.StatusInternalServerError, gin.H{"error": err.Error()})
		return
	}

	ctx.JSON(http.StatusCreated, gin.H{
		"code":    0,
		"message": "registered successfully",
		"data":    res,
	})
}
