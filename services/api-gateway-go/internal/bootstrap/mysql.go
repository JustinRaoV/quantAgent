package bootstrap

import (
	"context"
	"database/sql"
	"log"
	"time"

	_ "github.com/go-sql-driver/mysql"
)

func InitMySQL(ctx context.Context, cfg MySQLConfig, logger *log.Logger) (*sql.DB, error) {
	if !cfg.Enabled {
		logger.Println("mysql disabled, using memory fallback for stock universe")
		return nil, nil
	}

	db, err := sql.Open("mysql", cfg.DSN)
	if err != nil {
		return nil, err
	}

	if cfg.MaxOpenConns > 0 {
		db.SetMaxOpenConns(cfg.MaxOpenConns)
	}
	if cfg.MaxIdleConns > 0 {
		db.SetMaxIdleConns(cfg.MaxIdleConns)
	}
	// Add connection max lifetime to prevent stale connections from causing errors
	db.SetConnMaxLifetime(time.Minute * 3)

	if err := db.PingContext(ctx); err != nil {
		_ = db.Close()
		return nil, err
	}

	logger.Println("mysql initialized")
	return db, nil
}
