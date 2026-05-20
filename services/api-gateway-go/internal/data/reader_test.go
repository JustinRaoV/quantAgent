package data

import (
	"database/sql"
	"os"
	"path/filepath"
	"testing"
)

// Inlined DDL to avoid coupling to the agent-py schema file.
// Mirrors the relevant tables in services/agent-py/app/data/schema.sql.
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

const decisionsDDL = `
CREATE TABLE decisions (
  decision_id      TEXT PRIMARY KEY,
  decision_ts      TIMESTAMP NOT NULL,
  cycle_id         TEXT NOT NULL,
  symbol           TEXT NOT NULL,
  action           TEXT NOT NULL,
  target_weight    DOUBLE,
  confidence       INTEGER,
  agent_inputs     JSON,
  agent_outputs    JSON,
  rationale        TEXT,
  human_action     TEXT,
  executed_at      TIMESTAMP,
  realized_pnl_30d DOUBLE,
  realized_pnl_90d DOUBLE,
  benchmark_pnl_30d DOUBLE,
  benchmark_pnl_90d DOUBLE,
  prompt_version   TEXT NOT NULL,
  llm_models       JSON
);
`

const universeDDL = `
CREATE TABLE universe (
  symbol      TEXT PRIMARY KEY,
  name        TEXT,
  market      TEXT,
  industry    TEXT,
  list_date   DATE,
  delist_date DATE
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
		symbol                 string
		date                   string
		open, high, low, close float64
		volume                 int64
		amount, adjFactor      float64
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

// seedDecisions writes a temp DuckDB with the decisions table populated with
// `n` rows whose decision_ts increases by one minute. Returns the path; caller
// removes it. Three of the rows carry distinct symbols / actions so the test
// can spot-check ordering and field round-trip.
func seedDecisions(t *testing.T, n int) string {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "decisions.duckdb")

	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open duckdb: %v", err)
	}
	defer db.Close()

	if _, err := db.Exec(decisionsDDL); err != nil {
		t.Fatalf("create decisions: %v", err)
	}

	// All rows in one cycle for simplicity. decision_ts varies row-to-row so
	// ORDER BY decision_ts DESC has a deterministic result.
	for i := 0; i < n; i++ {
		_, err := db.Exec(
			`INSERT INTO decisions (
				decision_id, decision_ts, cycle_id, symbol,
				action, target_weight, confidence,
				agent_inputs, agent_outputs,
				rationale, prompt_version, llm_models
			) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
			"d-"+itoa(i),
			"2026-05-01 09:00:"+twoDigit(i),
			"cycle-1",
			"60051"+itoa(i%10),
			[]string{"buy", "sell", "hold"}[i%3],
			0.05+0.01*float64(i),
			50+i,
			"{}",
			"{}",
			"rationale "+itoa(i),
			"v1",
			"{}",
		)
		if err != nil {
			t.Fatalf("insert decision %d: %v", i, err)
		}
	}
	return path
}

// itoa / twoDigit avoid importing strconv in this test file.
func itoa(i int) string {
	if i == 0 {
		return "0"
	}
	neg := i < 0
	if neg {
		i = -i
	}
	var b []byte
	for i > 0 {
		b = append([]byte{byte('0' + i%10)}, b...)
		i /= 10
	}
	if neg {
		b = append([]byte{'-'}, b...)
	}
	return string(b)
}

func twoDigit(i int) string {
	s := itoa(i % 60)
	if len(s) == 1 {
		return "0" + s
	}
	return s
}

func TestReader_ListDecisions_PaginatesAndReturnsTotal(t *testing.T) {
	path := seedDecisions(t, 12)
	defer os.Remove(path)

	r, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer r.Close()

	// Page 1 of size 5: expect 5 rows + total=12. Empty cycleID = no filter.
	items, total, err := r.ListDecisions(0, 5, "")
	if err != nil {
		t.Fatalf("ListDecisions: %v", err)
	}
	if total != 12 {
		t.Errorf("total = %d, want 12", total)
	}
	if len(items) != 5 {
		t.Fatalf("len = %d, want 5", len(items))
	}

	// ORDER BY decision_ts DESC — the most recent row (i=11) should be first.
	if items[0].DecisionID != "d-11" {
		t.Errorf("items[0].DecisionID = %q, want %q", items[0].DecisionID, "d-11")
	}

	// Round-trip core fields.
	if items[0].Symbol != "60051"+itoa(11%10) {
		t.Errorf("items[0].Symbol = %q", items[0].Symbol)
	}
	if items[0].Action != "hold" { // 11 % 3 == 2 → "hold"
		t.Errorf("items[0].Action = %q, want hold", items[0].Action)
	}
	if items[0].DecisionTS == "" {
		t.Errorf("items[0].DecisionTS empty")
	}
	// confidence (50 + i) for i=11 → 61.
	if items[0].Confidence != 61 {
		t.Errorf("items[0].Confidence = %d, want 61", items[0].Confidence)
	}

	// Offset past the end returns 0 items but the same total.
	items2, total2, err := r.ListDecisions(20, 5, "")
	if err != nil {
		t.Fatalf("ListDecisions offset 20: %v", err)
	}
	if total2 != 12 {
		t.Errorf("total2 = %d, want 12", total2)
	}
	if len(items2) != 0 {
		t.Errorf("len2 = %d, want 0", len(items2))
	}
}

func TestReader_GetDataStatus(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "status.duckdb")

	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open duckdb: %v", err)
	}
	// Build all four tables the status report covers; populate distinct row
	// counts so the test catches a mis-routed COUNT.
	for _, ddl := range []string{dailyQuotesDDL, decisionsDDL, universeDDL} {
		if _, err := db.Exec(ddl); err != nil {
			t.Fatalf("ddl: %v", err)
		}
	}
	// 3 universe, 7 quotes, 2 decisions.
	for i := 0; i < 3; i++ {
		if _, err := db.Exec(`INSERT INTO universe (symbol) VALUES (?)`, "u-"+itoa(i)); err != nil {
			t.Fatalf("insert universe: %v", err)
		}
	}
	for i := 0; i < 7; i++ {
		if _, err := db.Exec(
			`INSERT INTO daily_quotes (symbol, date, open, high, low, close, volume, amount, adj_factor)
			 VALUES (?, ?, 1, 2, 0.5, 1.5, 100, 100, 1.0)`,
			"600519", "2024-01-0"+itoa(i+1),
		); err != nil {
			t.Fatalf("insert quote: %v", err)
		}
	}
	for i := 0; i < 2; i++ {
		if _, err := db.Exec(
			`INSERT INTO decisions (decision_id, decision_ts, cycle_id, symbol, action, prompt_version)
			 VALUES (?, ?, 'c1', 's1', 'buy', 'v1')`,
			"d-"+itoa(i), "2026-05-0"+itoa(i+1)+" 09:00:00",
		); err != nil {
			t.Fatalf("insert decision: %v", err)
		}
	}
	db.Close()
	defer os.Remove(path)

	r, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer r.Close()

	st, err := r.GetDataStatus()
	if err != nil {
		t.Fatalf("GetDataStatus: %v", err)
	}
	if st.UniverseRows != 3 {
		t.Errorf("UniverseRows = %d, want 3", st.UniverseRows)
	}
	if st.QuotesRows != 7 {
		t.Errorf("QuotesRows = %d, want 7", st.QuotesRows)
	}
	if st.DecisionsRows != 2 {
		t.Errorf("DecisionsRows = %d, want 2", st.DecisionsRows)
	}
	if st.LastSyncTS == nil {
		t.Errorf("LastSyncTS = nil, want most recent decision_ts")
	} else if *st.LastSyncTS == "" {
		t.Errorf("LastSyncTS empty")
	}
}

func TestReader_GetDataStatus_EmptyDB(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "empty.duckdb")
	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open duckdb: %v", err)
	}
	for _, ddl := range []string{dailyQuotesDDL, decisionsDDL, universeDDL} {
		if _, err := db.Exec(ddl); err != nil {
			t.Fatalf("ddl: %v", err)
		}
	}
	db.Close()
	defer os.Remove(path)

	r, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer r.Close()

	st, err := r.GetDataStatus()
	if err != nil {
		t.Fatalf("GetDataStatus: %v", err)
	}
	if st.UniverseRows != 0 || st.QuotesRows != 0 || st.DecisionsRows != 0 {
		t.Errorf("non-zero counts on empty DB: %+v", st)
	}
	if st.LastSyncTS != nil {
		t.Errorf("LastSyncTS = %v, want nil", st.LastSyncTS)
	}
}

// seedPortfolio writes two cycles of decisions: an old cycle (`c-old`) and a
// newer cycle (`c-new`). GetPortfolio should return only the newer cycle's
// rows whose target_weight > 0 — c-new has 3 such rows plus a 0-weight
// "hold" that must be excluded.
func seedPortfolio(t *testing.T) string {
	t.Helper()
	dir := t.TempDir()
	path := filepath.Join(dir, "portfolio.duckdb")
	db, err := sql.Open("duckdb", path)
	if err != nil {
		t.Fatalf("open: %v", err)
	}
	defer db.Close()
	if _, err := db.Exec(decisionsDDL); err != nil {
		t.Fatalf("ddl: %v", err)
	}

	rows := []struct {
		id, ts, cycle, symbol, action string
		weight                        float64
	}{
		{"d-1", "2026-04-01 09:00:00", "c-old", "600519.SH", "buy", 0.10},
		{"d-2", "2026-04-01 09:00:00", "c-old", "000001.SZ", "buy", 0.05},
		{"d-3", "2026-05-01 09:00:00", "c-new", "600519.SH", "buy", 0.07},
		{"d-4", "2026-05-01 09:00:00", "c-new", "000001.SZ", "buy", 0.04},
		{"d-5", "2026-05-01 09:00:00", "c-new", "300750.SZ", "buy", 0.03},
		// 0-weight row in the newer cycle must be filtered out.
		{"d-6", "2026-05-01 09:00:00", "c-new", "688981.SH", "hold", 0.0},
	}
	for _, r := range rows {
		if _, err := db.Exec(
			`INSERT INTO decisions (decision_id, decision_ts, cycle_id, symbol,
				action, target_weight, prompt_version)
			 VALUES (?, ?, ?, ?, ?, ?, 'v1')`,
			r.id, r.ts, r.cycle, r.symbol, r.action, r.weight,
		); err != nil {
			t.Fatalf("insert %s: %v", r.id, err)
		}
	}
	return path
}

func TestReader_GetPortfolio_LatestCycleOnly(t *testing.T) {
	path := seedPortfolio(t)
	defer os.Remove(path)

	r, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer r.Close()

	p, err := r.GetPortfolio()
	if err != nil {
		t.Fatalf("GetPortfolio: %v", err)
	}
	if p.CycleID == nil || *p.CycleID != "c-new" {
		t.Errorf("CycleID = %v, want c-new", p.CycleID)
	}
	if len(p.Positions) != 3 {
		t.Fatalf("len = %d, want 3 (0-weight row must be filtered)", len(p.Positions))
	}
	bySymbol := map[string]float64{}
	for _, pos := range p.Positions {
		bySymbol[pos.Symbol] = pos.TargetWeight
		if pos.CurrentWeight != 0.0 {
			t.Errorf("CurrentWeight = %v, want 0 (Phase 3 placeholder)", pos.CurrentWeight)
		}
	}
	want := map[string]float64{
		"600519.SH": 0.07,
		"000001.SZ": 0.04,
		"300750.SZ": 0.03,
	}
	for sym, w := range want {
		if got := bySymbol[sym]; got != w {
			t.Errorf("%s weight = %v, want %v", sym, got, w)
		}
	}
}

func TestReader_GetPortfolio_EmptyTable(t *testing.T) {
	path := seedDecisions(t, 0)
	defer os.Remove(path)

	r, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer r.Close()

	p, err := r.GetPortfolio()
	if err != nil {
		t.Fatalf("GetPortfolio: %v", err)
	}
	if p.CycleID != nil {
		t.Errorf("CycleID = %v, want nil", p.CycleID)
	}
	if len(p.Positions) != 0 {
		t.Errorf("len = %d, want 0", len(p.Positions))
	}
}

func TestReader_ListDecisions_EmptyTable(t *testing.T) {
	path := seedDecisions(t, 0)
	defer os.Remove(path)

	r, err := Open(path)
	if err != nil {
		t.Fatalf("Open: %v", err)
	}
	defer r.Close()

	items, total, err := r.ListDecisions(0, 25, "")
	if err != nil {
		t.Fatalf("ListDecisions: %v", err)
	}
	if total != 0 {
		t.Errorf("total = %d, want 0", total)
	}
	if len(items) != 0 {
		t.Errorf("len = %d, want 0", len(items))
	}
}
