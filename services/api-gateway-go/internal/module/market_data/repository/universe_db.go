package repository

// universe_db.go contains all MySQL operations for the stock-universe table.
// These methods are only called when the repository is wired with a *sql.DB.

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

// ensureUniverseTable creates the stock_universe table and its optional columns
// when MySQL is available. Compatible with MySQL 5.7 (no IF NOT EXISTS on ALTER).
func (r *repository) ensureUniverseTable(ctx context.Context) error {
	const ddl = `
CREATE TABLE IF NOT EXISTS stock_universe (
  id BIGINT PRIMARY KEY AUTO_INCREMENT,
  symbol VARCHAR(16) NOT NULL UNIQUE,
  name VARCHAR(128) NOT NULL,
  market VARCHAR(8) NOT NULL,
  industry VARCHAR(128) NOT NULL DEFAULT '',
  latest_price DOUBLE NOT NULL DEFAULT 0,
  change_percent DOUBLE NOT NULL DEFAULT 0,
  market_cap DOUBLE NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  INDEX idx_stock_universe_name (name)
) ENGINE=InnoDB;`

	if _, err := r.db.ExecContext(ctx, ddl); err != nil {
		return err
	}
	// Ensure columns that may be missing on pre-existing tables.
	extraCols := []struct{ name, def string }{
		{"industry", "industry VARCHAR(128) NOT NULL DEFAULT ''"},
		{"latest_price", "latest_price DOUBLE NOT NULL DEFAULT 0"},
		{"change_percent", "change_percent DOUBLE NOT NULL DEFAULT 0"},
		{"market_cap", "market_cap DOUBLE NOT NULL DEFAULT 0"},
	}
	for _, col := range extraCols {
		if err := r.ensureColumnExists(ctx, "stock_universe", col.name, col.def); err != nil {
			return err
		}
	}
	return nil
}

// ensureColumnExists adds `definition` to `table` if the column does not exist.
func (r *repository) ensureColumnExists(ctx context.Context, table, column, definition string) error {
	const query = `
SELECT COUNT(1)
FROM INFORMATION_SCHEMA.COLUMNS
WHERE TABLE_SCHEMA = DATABASE()
  AND TABLE_NAME = ?
  AND COLUMN_NAME = ?`

	var count int
	if err := r.db.QueryRowContext(ctx, query, table, column).Scan(&count); err != nil {
		return err
	}
	if count > 0 {
		return nil
	}
	_, err := r.db.ExecContext(ctx, fmt.Sprintf("ALTER TABLE %s ADD COLUMN %s", table, definition))
	return err
}

// countUniverseRows returns the current number of rows in stock_universe.
func (r *repository) countUniverseRows(ctx context.Context) (int, error) {
	var count int
	err := r.db.QueryRowContext(ctx, "SELECT COUNT(1) FROM stock_universe").Scan(&count)
	return count, err
}

// upsertUniverseRows inserts or updates all given symbols in a single transaction.
func (r *repository) upsertUniverseRows(ctx context.Context, symbols []dto.StockSymbol) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}

	stmt, err := tx.PrepareContext(ctx, `
INSERT INTO stock_universe (symbol, name, market, industry, latest_price, change_percent, market_cap)
VALUES (?, ?, ?, ?, ?, ?, ?)
ON DUPLICATE KEY UPDATE
	name = VALUES(name),
	market = VALUES(market),
	industry = VALUES(industry),
	latest_price = VALUES(latest_price),
	change_percent = VALUES(change_percent),
	market_cap = VALUES(market_cap),
	updated_at = CURRENT_TIMESTAMP`)
	if err != nil {
		_ = tx.Rollback()
		return err
	}
	defer stmt.Close()

	for _, item := range symbols {
		if _, err := stmt.ExecContext(ctx,
			item.Symbol, item.Name, item.Market,
			item.Industry, item.LatestPrice, item.ChangePercent, item.MarketCap,
		); err != nil {
			_ = tx.Rollback()
			return err
		}
	}
	return tx.Commit()
}

// listSymbolsFromDB queries stocks from MySQL with optional keyword + industry filters.
func (r *repository) listSymbolsFromDB(ctx context.Context, keyword, industry string, limit int) ([]dto.StockSymbol, error) {
	base := "SELECT symbol, name, market, industry, latest_price, change_percent, market_cap FROM stock_universe"
	conds := make([]string, 0, 2)
	args := make([]any, 0, 4)

	if keyword != "" {
		conds = append(conds, "(symbol LIKE ? OR name LIKE ?)")
		like := "%" + keyword + "%"
		args = append(args, like, like)
	}
	if strings.TrimSpace(industry) != "" {
		conds = append(conds, "industry = ?")
		args = append(args, strings.TrimSpace(industry))
	}
	if len(conds) > 0 {
		base += " WHERE " + strings.Join(conds, " AND ")
	}
	base += " ORDER BY symbol LIMIT ?"
	args = append(args, limit)

	rows, err := r.db.QueryContext(ctx, base, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	items := make([]dto.StockSymbol, 0, limit)
	for rows.Next() {
		var item dto.StockSymbol
		if err := rows.Scan(
			&item.Symbol, &item.Name, &item.Market,
			&item.Industry, &item.LatestPrice, &item.ChangePercent, &item.MarketCap,
		); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

// Ensure the compiler sees sql.Rows used (imported via database/sql).
var _ *sql.Rows
