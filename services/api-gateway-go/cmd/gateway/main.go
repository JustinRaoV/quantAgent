package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"quantagent/services/api-gateway-go/internal/bootstrap"
	agentProxy "quantagent/services/api-gateway-go/internal/module/agent"
	authControllerPkg "quantagent/services/api-gateway-go/internal/module/auth/controller"
	authRepo "quantagent/services/api-gateway-go/internal/module/auth/repository"
	authServicePkg "quantagent/services/api-gateway-go/internal/module/auth/service"
	configControllerPkg "quantagent/services/api-gateway-go/internal/module/config/controller"
	configRepo "quantagent/services/api-gateway-go/internal/module/config/repository"
	configServicePkg "quantagent/services/api-gateway-go/internal/module/config/service"
	mdController "quantagent/services/api-gateway-go/internal/module/market_data/controller"
	mdRepo "quantagent/services/api-gateway-go/internal/module/market_data/repository"
	mdService "quantagent/services/api-gateway-go/internal/module/market_data/service"
	qtController "quantagent/services/api-gateway-go/internal/module/quant_task/controller"
	qtRepo "quantagent/services/api-gateway-go/internal/module/quant_task/repository"
	qtService "quantagent/services/api-gateway-go/internal/module/quant_task/service"
	stControllerPkg "quantagent/services/api-gateway-go/internal/module/strategy_template/controller"
	stRepo "quantagent/services/api-gateway-go/internal/module/strategy_template/repository"
	stServicePkg "quantagent/services/api-gateway-go/internal/module/strategy_template/service"
	"quantagent/services/api-gateway-go/internal/router"
)

func main() {
	cfg := bootstrap.LoadConfig()

	logger := log.New(os.Stdout, "[quantagent-gateway] ", log.LstdFlags|log.Lmicroseconds)

	ctx := context.Background()
	redisCache, err := bootstrap.InitRedisCache(ctx, cfg.Redis, logger)
	if err != nil {
		logger.Printf("WARN: init redis failed (%v); falling back to in-memory cache", err)
		redisCache = bootstrap.NewRedisCachePlaceholder()
	}
	defer func() {
		_ = redisCache.Close()
	}()

	mysqlDB, err := bootstrap.InitMySQL(ctx, cfg.MySQL, logger)
	if err != nil {
		logger.Printf("WARN: init mysql failed (%v); falling back to in-memory storage", err)
		mysqlDB = nil
	}
	if mysqlDB != nil {
		defer func() {
			_ = mysqlDB.Close()
		}()
	}

	kafkaRuntime, err := bootstrap.InitKafka(cfg.Kafka, logger)
	if err != nil {
		logger.Fatalf("init kafka failed: %v", err)
	}
	defer func() {
		_ = kafkaRuntime.Producer.Close()
	}()

	hub := bootstrap.InitHub(cfg.WS)
	go hub.Run()

	marketRepository := mdRepo.NewRepository(redisCache, mysqlDB)
	marketService := mdService.NewService(marketRepository)
	marketController := mdController.NewHTTPController(marketService, hub)

	go func() {
		warmupCtx, cancel := context.WithTimeout(context.Background(), 90*time.Second)
		defer cancel()
		count, warmErr := marketService.WarmupUniverse(warmupCtx)
		if warmErr != nil {
			logger.Printf("stock universe warmup failed: %v", warmErr)
			return
		}
		logger.Printf("stock universe warmup completed, symbols=%d", count)
	}()

	quantRepository := qtRepo.NewRepository(redisCache, mysqlDB)
	quantService := qtService.NewService(quantRepository, kafkaRuntime.Producer, marketRepository, hub)
	quantController := qtController.NewHTTPController(quantService, hub)

	authRepository := authRepo.NewRepository(mysqlDB)
	authService := authServicePkg.NewService(authRepository, cfg.Auth.JWTSecret)
	if err := authService.InitDefaultAdmin(ctx, cfg.Auth.AdminPassword); err != nil {
		logger.Printf("init default admin failed (may already exist): %v", err)
	}
	authController := authControllerPkg.NewHTTPController(authService)

	configRepository := configRepo.NewRepository(mysqlDB)
	configService := configServicePkg.NewService(configRepository)
	_ = configService.InitSchema(ctx) // Ensure schema exists
	configController := configControllerPkg.NewHTTPController(configService)

	templateRepository := stRepo.NewRepository(mysqlDB)
	templateService := stServicePkg.NewService(templateRepository)
	templateController := stControllerPkg.NewHTTPController(templateService)

	// Agent proxy — connects to Python agent microservice
	agentURL := os.Getenv("AGENT_SERVICE_URL")
	if agentURL == "" {
		agentURL = "http://127.0.0.1:8001"
	}
	agentCtl := agentProxy.NewProxyController(agentURL)
	logger.Printf("agent proxy configured → %s", agentURL)

	engine := router.NewEngine(router.Deps{
		Cfg:         cfg,
		AuthCtl:     authController,
		ConfigCtl:   configController,
		MarketCtl:   marketController,
		QuantCtl:    quantController,
		TemplateCtl: templateController,
		AgentCtl:    agentCtl,
		Hub:         hub,
		RedisCache:  redisCache,
		MySQLDB:     mysqlDB,
	})
	server := bootstrap.NewHTTPServer(cfg.HTTP, engine, logger)

	go func() {
		logger.Printf("gateway listening at %s", cfg.HTTP.Addr())
		if listenErr := server.ListenAndServe(); listenErr != nil && !errors.Is(listenErr, http.ErrServerClosed) {
			logger.Fatalf("server exited with error: %v", listenErr)
		}
	}()

	waitForShutdown(logger, server, cfg)
}

func waitForShutdown(logger *log.Logger, server *http.Server, cfg bootstrap.Config) {
	sigCh := make(chan os.Signal, 1)
	signal.Notify(sigCh, syscall.SIGINT, syscall.SIGTERM)
	<-sigCh

	logger.Println("shutdown signal received")
	ctx, cancel := context.WithTimeout(context.Background(), cfg.HTTP.ShutdownTimeout)
	defer cancel()

	if err := server.Shutdown(ctx); err != nil {
		logger.Printf("graceful shutdown failed: %v", err)
		return
	}
	logger.Println("server stopped gracefully")
}
