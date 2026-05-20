// Package data provides read access to the local DuckDB historical dataset.
// Used by internal/backtest for replay; not used by live HTTP path.
package data

import (
	"database/sql"
	"errors"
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

// DataStatus reports the freshness and size of the local DuckDB dataset, as
// surfaced on the dashboard's "data status" panel. LastSyncTS is the most
// recent decision_ts (the closest signal we have to "system was last alive"
// without an explicit sync_runs table) and is nil when no decisions exist.
type DataStatus struct {
	LastSyncTS    *string `json:"last_sync_ts"`
	UniverseRows  int     `json:"universe_rows"`
	QuotesRows    int     `json:"quotes_rows"`
	DecisionsRows int     `json:"decisions_rows"`
}

// GetDataStatus returns row counts for the three principal tables and the
// most recent decision_ts. Tables that don't exist yet (e.g. before the first
// data-sync) surface as zero counts and a nil LastSyncTS — the caller is
// expected to render an empty state.
func (r *Reader) GetDataStatus() (DataStatus, error) {
	var st DataStatus
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM universe`).Scan(&st.UniverseRows); err != nil {
		return st, fmt.Errorf("data: count universe: %w", err)
	}
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM daily_quotes`).Scan(&st.QuotesRows); err != nil {
		return st, fmt.Errorf("data: count quotes: %w", err)
	}
	if err := r.db.QueryRow(`SELECT COUNT(*) FROM decisions`).Scan(&st.DecisionsRows); err != nil {
		return st, fmt.Errorf("data: count decisions: %w", err)
	}
	var ts sql.NullTime
	if err := r.db.QueryRow(`SELECT MAX(decision_ts) FROM decisions`).Scan(&ts); err != nil {
		return st, fmt.Errorf("data: max decision_ts: %w", err)
	}
	if ts.Valid {
		s := ts.Time.UTC().Format(time.RFC3339)
		st.LastSyncTS = &s
	}
	return st, nil
}

// Decision is the gateway-facing projection of one row in the decisions table.
// Field names map 1-1 to the JSON shape the frontend consumes
// (apps/web/src/app/decisions/page.tsx). Confidence comes from the dedicated
// column populated by the Python audit writer; pre-existing rows where the
// column is NULL surface as 0.
type Decision struct {
	DecisionID   string  `json:"decision_id"`
	DecisionTS   string  `json:"decision_ts"`
	CycleID      string  `json:"cycle_id"`
	Symbol       string  `json:"symbol"`
	Action       string  `json:"action"`
	TargetWeight float64 `json:"target_weight"`
	Confidence   int     `json:"confidence"`
	Rationale    string  `json:"rationale"`
}

// ListDecisions returns one page of decisions ordered by decision_ts DESC,
// plus the unfiltered total row count for pagination UI. offset/limit are in
// rows; out-of-range offset returns an empty page but the same total.
//
// When cycleID is non-empty, both the count and the page restrict to rows
// belonging to that cycle. This is how the dashboard's "运行一次" button
// detects new decisions: it polls with the cycle_id it just kicked off.
func (r *Reader) ListDecisions(offset, limit int, cycleID string) ([]Decision, int, error) {
	var (
		total      int
		countQuery = `SELECT COUNT(*) FROM decisions`
		listQuery  = `SELECT decision_id, decision_ts, cycle_id, symbol,
		                      action, target_weight, confidence, COALESCE(rationale, '')
		                 FROM decisions
		                ORDER BY decision_ts DESC
		                LIMIT ? OFFSET ?`
		countArgs []interface{}
		listArgs  = []interface{}{limit, offset}
	)
	if cycleID != "" {
		countQuery = `SELECT COUNT(*) FROM decisions WHERE cycle_id = ?`
		countArgs = []interface{}{cycleID}
		listQuery = `SELECT decision_id, decision_ts, cycle_id, symbol,
		                    action, target_weight, confidence, COALESCE(rationale, '')
		               FROM decisions
		              WHERE cycle_id = ?
		              ORDER BY decision_ts DESC
		              LIMIT ? OFFSET ?`
		listArgs = []interface{}{cycleID, limit, offset}
	}

	if err := r.db.QueryRow(countQuery, countArgs...).Scan(&total); err != nil {
		return nil, 0, fmt.Errorf("data: count decisions: %w", err)
	}

	rows, err := r.db.Query(listQuery, listArgs...)
	if err != nil {
		return nil, 0, fmt.Errorf("data: query decisions: %w", err)
	}
	defer rows.Close()

	var out []Decision
	for rows.Next() {
		var (
			d    Decision
			ts   time.Time
			tw   sql.NullFloat64
			conf sql.NullInt64
		)
		if err := rows.Scan(&d.DecisionID, &ts, &d.CycleID, &d.Symbol,
			&d.Action, &tw, &conf, &d.Rationale); err != nil {
			return nil, 0, fmt.Errorf("data: scan decision row: %w", err)
		}
		d.DecisionTS = ts.UTC().Format(time.RFC3339)
		if tw.Valid {
			d.TargetWeight = tw.Float64
		}
		if conf.Valid {
			d.Confidence = int(conf.Int64)
		}
		out = append(out, d)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, fmt.Errorf("data: iterate decision rows: %w", err)
	}
	return out, total, nil
}

// Position is one row in the Phase 1 portfolio view: the latest cycle's target
// weight for a symbol, paired with the actual current weight. CurrentWeight is
// always zero until Phase 3 wires in broker reconciliation; the field is kept
// so the JSON contract matches what the frontend already expects.
type Position struct {
	Symbol        string  `json:"symbol"`
	TargetWeight  float64 `json:"target_weight"`
	CurrentWeight float64 `json:"current_weight"`
}

// Portfolio is the response shape for GET /api/v1/portfolio. CycleID is the
// id of the cycle these positions came from, or nil when the decisions table
// is empty.
type Portfolio struct {
	Positions []Position `json:"positions"`
	CycleID   *string    `json:"cycle_id"`
}

// GetPortfolio derives positions from the most recent cycle in the decisions
// table. A "cycle" is identified by cycle_id; the most-recent one is the cycle
// containing the row with MAX(decision_ts). Within that cycle, only rows whose
// target_weight > 0 are returned (0-weight rows mean "no position"). Empty
// decisions table → {Positions: [], CycleID: nil}.
func (r *Reader) GetPortfolio() (Portfolio, error) {
	out := Portfolio{Positions: []Position{}}
	var latestCycle sql.NullString
	if err := r.db.QueryRow(
		`SELECT cycle_id FROM decisions ORDER BY decision_ts DESC LIMIT 1`,
	).Scan(&latestCycle); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return out, nil
		}
		return out, fmt.Errorf("data: latest cycle: %w", err)
	}
	if !latestCycle.Valid {
		return out, nil
	}
	out.CycleID = &latestCycle.String

	rows, err := r.db.Query(
		`SELECT symbol, target_weight
		   FROM decisions
		  WHERE cycle_id = ? AND target_weight > 0
		  ORDER BY target_weight DESC, symbol`,
		latestCycle.String,
	)
	if err != nil {
		return out, fmt.Errorf("data: query portfolio: %w", err)
	}
	defer rows.Close()

	for rows.Next() {
		var pos Position
		if err := rows.Scan(&pos.Symbol, &pos.TargetWeight); err != nil {
			return out, fmt.Errorf("data: scan portfolio row: %w", err)
		}
		out.Positions = append(out.Positions, pos)
	}
	if err := rows.Err(); err != nil {
		return out, fmt.Errorf("data: iterate portfolio rows: %w", err)
	}
	return out, nil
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
