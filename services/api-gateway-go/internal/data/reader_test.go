package data

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

// daily_quotes table DDL inlined to avoid coupling to the agent-py schema file.
// Mirrors services/agent-py/app/data/schema.sql.
const dailyQuotesDDL = `
CREATE TABLE daily_quotes (
  symbol      TEXT NOT NULL,
  date        DATE NOT NULL,
  open        DOUBLE,
  high        DOUBLE,
  low         DOUBLE,
  close       DOUBLE,
  volume      BIGINT,
  amount      DOUBLE,
  adj_factor  DOUBLE,
  PRIMARY KEY (symbol, date)
);
`

// seedDB writes a temporary on-disk DuckDB file with the daily_quotes table
// populated, then returns its path. We use a file (not :memory:) so we can
// reopen via Reader.Open which takes a path. Caller must remove the file.
func seedDB(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "test.duckdb")

	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open duckdb: %v", err)
	}
	defer db.Close()

	if _, err := db.Exec(dailyQuotesDDL); err != nil {
		t.Fatalf("create table: %v", err)
	}

	// Insert 5 rows for symbol 600519, plus one row outside the test window
	// and one row for a different symbol to exercise filtering.
	rows := []struct {
		symbol                  string
		date                    string
		open, high, low, close  float64
		volume                  int64
		amount, adjFactor       float64
	}{
		{"600519", "2024-01-02", 1700.0, 1720.5, 1690.0, 1715.25, 12345, 21_000_000, 1.0},
		{"600519", "2024-01-03", 1715.0, 1730.0, 1710.0, 1725.5, 23456, 40_000_000, 1.0},
		{"600519", "2024-01-04", 1725.0, 1740.0, 1720.0, 1735.0, 34567, 60_000_000, 1.0},
		{"600519", "2024-01-05", 1735.0, 1750.0, 1730.0, 1745.75, 45678, 80_000_000, 1.0},
		{"600519", "2024-01-08", 1745.0, 1760.0, 1740.0, 1755.0, 56789, 100_000_000, 1.0},
		// Outside the requested [2024-01-02, 2024-01-08] window — must NOT be returned.
		{"600519", "2024-01-09", 1755.0, 1770.0, 1750.0, 1765.0, 67890, 120_000_000, 1.0},
		// Different symbol — must NOT be returned.
		{"000001", "2024-01-03", 11.0, 11.5, 10.9, 11.3, 999, 11_000_000, 1.0},
	}
	for _, r := range rows {
		if _, err := db.Exec(
			`INSERT INTO daily_quotes VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			r.symbol, r.date, r.open, r.high, r.low, r.close, r.volume, r.amount, r.adjFactor,
		); err != nil {
			t.Fatalf("insert row %s/%s: %v", r.symbol, r.date, err)
		}
	}
	return path
}

func TestReader_GetQuotes(t *testing.T) {
	path := seedDB(t)
	defer os.Remove(path)

	r, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer r.Close()

	got, err := r.GetQuotes("600519", "2024-01-02", "2024-01-08")
	if err != nil {
		t.Fatalf("GetQuotes: %v", err)
	}

	// Length: only 5 rows for 600519 fall within [2024-01-02, 2024-01-08].
	if len(got) != 5 {
		t.Fatalf("len = %d, want 5", len(got))
	}

	// Ascending date order: Time field must be strictly increasing.
	for i := 1; i < len(got); i++ {
		if got[i].Time <= got[i-1].Time {
			t.Errorf("rows not ascending by time: got[%d].Time=%d <= got[%d].Time=%d",
				i, got[i].Time, i-1, got[i-1].Time)
		}
	}

	// Time must be set (non-zero unix seconds for 2024).
	for i, k := range got {
		if k.Time <= 0 {
			t.Errorf("row %d: Time=%d, want >0", i, k.Time)
		}
	}

	// Spot-check the first and last rows for OHLCV round-trip.
	first := got[0]
	if first.Open != 1700.0 || first.High != 1720.5 || first.Low != 1690.0 || first.Close != 1715.25 {
		t.Errorf("first row OHLC mismatch: %+v", first)
	}
	if first.Volume != 12345 {
		t.Errorf("first row Volume = %v, want 12345", first.Volume)
	}

	last := got[4]
	if last.Open != 1745.0 || last.High != 1760.0 || last.Low != 1740.0 || last.Close != 1755.0 {
		t.Errorf("last row OHLC mismatch: %+v", last)
	}
	if last.Volume != 56789 {
		t.Errorf("last row Volume = %v, want 56789", last.Volume)
	}
}

func TestReader_GetQuotes_EmptyWindow(t *testing.T) {
	path := seedDB(t)
	defer os.Remove(path)

	r, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer r.Close()

	// No rows for this symbol exist at all.
	got, err := r.GetQuotes("999999", "2024-01-02", "2024-01-08")
	if err != nil {
		t.Fatalf("GetQuotes: %v", err)
	}
	if len(got) != 0 {
		t.Errorf("len = %d, want 0", len(got))
	}
}
