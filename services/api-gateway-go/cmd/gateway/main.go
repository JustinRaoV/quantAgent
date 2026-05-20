package main

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"

	"quantagent/services/api-gateway-go/internal/bootstrap"
	"quantagent/services/api-gateway-go/internal/data"
	"quantagent/services/api-gateway-go/internal/router"
)

func main() {
	cfg := bootstrap.LoadConfig()

	logger := log.New(os.Stdout, "[quantagent-gateway] ", log.LstdFlags|log.Lmicroseconds)

	// DuckDB reader is fail-soft: if QUANT_DUCKDB_PATH is unset or the file
	// can't be opened, log a WARN and continue without the read-only
	// endpoints. The router skips registering them when Reader is nil.
	var reader *data.Reader
	if dbPath := os.Getenv("QUANT_DUCKDB_PATH"); dbPath != "" {
		r, err := data.Open(dbPath)
		if err != nil {
			logger.Printf("WARN: open DuckDB at %q failed, /api/v1/decisions and /api/v1/data/status will be unavailable: %v", dbPath, err)
		} else {
			reader = r
			defer reader.Close()
		}
	} else {
		logger.Printf("WARN: QUANT_DUCKDB_PATH unset; /api/v1/decisions and /api/v1/data/status will be unavailable")
	}

	engine := router.NewEngine(router.Deps{
		Cfg:    cfg,
		Reader: reader,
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
