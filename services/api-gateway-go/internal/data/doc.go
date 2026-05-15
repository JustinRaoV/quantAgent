// Package data provides read access to the local DuckDB historical dataset.
// Used by internal/backtest for replay; not used by live HTTP path.
package data

// Blank import retains the DuckDB driver in go.mod so Stage 3 implementation
// can register database/sql with sql.Open("duckdb", ...).
import _ "github.com/marcboeker/go-duckdb/v2"
