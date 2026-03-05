package router

import (
	"context"
	"net/http"
	"net/http/httptest"
	"quantagent/services/api-gateway-go/internal/bootstrap"
	authControllerPkg "quantagent/services/api-gateway-go/internal/module/auth/controller"
	authRepo "quantagent/services/api-gateway-go/internal/module/auth/repository"
	authServicePkg "quantagent/services/api-gateway-go/internal/module/auth/service"
	configControllerPkg "quantagent/services/api-gateway-go/internal/module/config/controller"
	configRepo "quantagent/services/api-gateway-go/internal/module/config/repository"
	configServicePkg "quantagent/services/api-gateway-go/internal/module/config/service"
	mdController "quantagent/services/api-gateway-go/internal/module/market_data/controller"
	"quantagent/services/api-gateway-go/internal/module/market_data/dto"
	mdRepo "quantagent/services/api-gateway-go/internal/module/market_data/repository"
	mdService "quantagent/services/api-gateway-go/internal/module/market_data/service"
	qtController "quantagent/services/api-gateway-go/internal/module/quant_task/controller"
	qtRepo "quantagent/services/api-gateway-go/internal/module/quant_task/repository"
	qtService "quantagent/services/api-gateway-go/internal/module/quant_task/service"
	stControllerPkg "quantagent/services/api-gateway-go/internal/module/strategy_template/controller"
	stRepo "quantagent/services/api-gateway-go/internal/module/strategy_template/repository"
	stServicePkg "quantagent/services/api-gateway-go/internal/module/strategy_template/service"
	"quantagent/services/api-gateway-go/internal/pkg/jwt"
	"quantagent/services/api-gateway-go/internal/pkg/mq"
	"quantagent/services/api-gateway-go/internal/pkg/ws"
	"testing"
	"time"

	"github.com/gin-gonic/gin"
)

type marketDataProviderStub struct{}

func (s *marketDataProviderStub) Name() string {
	return "stub"
}

func (s *marketDataProviderStub) FetchKLines(context.Context, dto.GetKLinesRequest) ([]dto.KLineData, error) {
	return []dto.KLineData{{
		Time:   1739986500,
		Open:   12.34,
		High:   12.58,
		Low:    12.21,
		Close:  12.50,
		Volume: 45678900,
	}}, nil
}

func (s *marketDataProviderStub) FetchSymbols(context.Context) ([]dto.StockSymbol, error) {
	return []dto.StockSymbol{
		{Symbol: "600519.SH", Name: "贵州茅台", Market: "SH", Industry: "白酒"},
	}, nil
}

func (s *marketDataProviderStub) FetchSectors(context.Context) ([]dto.SectorInfo, error) {
	return []dto.SectorInfo{
		{Name: "白酒", Code: "BK0477", ChangePercent: 1.2, StockCount: 20},
	}, nil
}

func (s *marketDataProviderStub) FetchMarketOverview(context.Context) ([]dto.MarketIndexOverview, error) {
	return []dto.MarketIndexOverview{
		{Symbol: "000001.SH", Name: "上证指数", LastPrice: 3200, ChangePercent: 0.56},
	}, nil
}

func buildTestRouter(t *testing.T) (*gin.Engine, string) {
	t.Helper()

	cfg := bootstrap.DefaultConfig()
	cache := bootstrap.NewRedisCachePlaceholder()
	producer := mq.NewNoopProducer()
	hub := ws.NewHub(128)
	go hub.Run()

	marketRepo := mdRepo.NewRepositoryWithProvider(cache, &marketDataProviderStub{}, nil)
	marketSvc := mdService.NewService(marketRepo)
	marketCtl := mdController.NewHTTPController(marketSvc, hub)

	quantRepo := qtRepo.NewRepository(cache, nil)
	quantSvc := qtService.NewService(quantRepo, producer, marketRepo, hub)
	quantCtl := qtController.NewHTTPController(quantSvc, hub)

	authRepoMock := authRepo.NewRepository(nil)
	authSvcMock := authServicePkg.NewService(authRepoMock, cfg.Auth.JWTSecret)
	authCtl := authControllerPkg.NewHTTPController(authSvcMock)

	configRepoMock := configRepo.NewRepository(nil)
	configSvcMock := configServicePkg.NewService(configRepoMock)
	configCtl := configControllerPkg.NewHTTPController(configSvcMock)

	templateRepoMock := stRepo.NewRepository(nil)
	templateSvcMock := stServicePkg.NewService(templateRepoMock)
	templateCtl := stControllerPkg.NewHTTPController(templateSvcMock)

	engine := NewEngine(Deps{
		Cfg:         cfg,
		AuthCtl:     authCtl,
		ConfigCtl:   configCtl,
		MarketCtl:   marketCtl,
		QuantCtl:    quantCtl,
		TemplateCtl: templateCtl,
		Hub:         hub,
		RedisCache:  cache,
	})
	return engine, cfg.Auth.JWTSecret
}

func addToken(req *http.Request, secret string) {
	token, _ := jwt.GenerateToken(secret, "test_user", "admin", time.Hour)
	req.Header.Set("Authorization", "Bearer "+token)
}

func TestHealthzRoute(t *testing.T) {
	r, _ := buildTestRouter(t)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/healthz", nil)

	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
}

func TestMarketKlineRoute(t *testing.T) {
	r, secret := buildTestRouter(t)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/market_data/klines?symbol=600519.SH", nil)
	addToken(req, secret)

	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
}

func TestMarketSymbolsRoute(t *testing.T) {
	r, secret := buildTestRouter(t)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/market_data/symbols?keyword=600519&limit=10", nil)
	addToken(req, secret)

	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
}

func TestMarketOverviewRoute(t *testing.T) {
	r, secret := buildTestRouter(t)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodGet, "/api/v1/market_data/overview", nil)
	addToken(req, secret)

	r.ServeHTTP(w, req)
	if w.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", w.Code)
	}
}

func TestCreateTaskRoute(t *testing.T) {
	r, secret := buildTestRouter(t)
	w := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/quant_task/tasks", nil)
	addToken(req, secret)

	r.ServeHTTP(w, req)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for empty payload, got %d", w.Code)
	}
}
