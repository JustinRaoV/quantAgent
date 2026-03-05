package bootstrap

import (
	"log"
	"net/http"
)

func NewHTTPServer(cfg HTTPConfig, handler http.Handler, logger *log.Logger) *http.Server {
	logger.Printf("http server configured addr=%s", cfg.Addr())
	return &http.Server{
		Addr:         cfg.Addr(),
		Handler:      handler,
		ReadTimeout:  cfg.ReadTimeout,
		WriteTimeout: cfg.WriteTimeout,
		IdleTimeout:  cfg.IdleTimeout,
	}
}
