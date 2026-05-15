// Package data provides read access to the local DuckDB historical dataset.
// Used by internal/backtest for replay; not used by live HTTP path.
package data

import (
	"database/sql"
	"fmt"
	"time"

	_ "github.com/marcboeker/go-duckdb/v2"

	marketDTO "quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

// Reader is a thin wrapper over a database/sql connection to a DuckDB file.
// Mirrors the Python reader at services/agent-py/app/data/reader.py for Go callers
// (notably the backtest engine).
type Reader struct {
	db *sql.DB
}

// Open returns a Reader backed by the DuckDB file (or DSN like ":memory:") at path.
// The caller owns the lifecycle and must call Close.
func Open(path string) (*Reader, error) {
	db, err := sql.Open("duckdb", path)
	if err != nil {
		return nil, fmt.Errorf("data: open %q: %w", path, err)
	}
	return &Reader{db: db}, nil
}

// Close releases the underlying database handle.
func (r *Reader) Close() error {
	return r.db.Close()
}

// GetQuotes returns daily OHLCV bars for symbol in [start, end] inclusive,
// ordered ascending by date. start and end are ISO YYYY-MM-DD strings; DuckDB's
// parameter binder parses them as DATE.
//
// The DuckDB DATE column scans into time.Time; we convert to unix seconds for
// KLineData.Time. Volume is stored as BIGINT in the schema and scanned into the
// float64 KLineData.Volume field — go-duckdb performs the integer→float
// conversion automatically.
func (r *Reader) GetQuotes(symbol, start, end string) ([]marketDTO.KLineData, error) {
	rows, err := r.db.Query(
		`SELECT date, open, high, low, close, volume
		   FROM daily_quotes
		  WHERE symbol = ? AND date BETWEEN ? AND ?
		  ORDER BY date`,
		symbol, start, end,
	)
	if err != nil {
		return nil, fmt.Errorf("data: query quotes for %s: %w", symbol, err)
	}
	defer rows.Close()

	var out []marketDTO.KLineData
	for rows.Next() {
		var (
			k marketDTO.KLineData
			d time.Time
		)
		if err := rows.Scan(&d, &k.Open, &k.High, &k.Low, &k.Close, &k.Volume); err != nil {
			return nil, fmt.Errorf("data: scan quote row: %w", err)
		}
		k.Time = d.Unix()
		out = append(out, k)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("data: iterate quote rows: %w", err)
	}
	return out, nil
}
