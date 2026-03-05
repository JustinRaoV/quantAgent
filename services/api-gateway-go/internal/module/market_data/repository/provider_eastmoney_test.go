package repository

import "testing"

func TestResolveSecID(t *testing.T) {
	testCases := []struct {
		symbol string
		want   string
	}{
		{symbol: "600519.SH", want: "1.600519"},
		{symbol: "000001.SZ", want: "0.000001"},
		{symbol: "688001.SH", want: "1.688001"},
	}

	for _, tc := range testCases {
		got, err := resolveSecID(tc.symbol)
		if err != nil {
			t.Fatalf("symbol=%s unexpected error %v", tc.symbol, err)
		}
		if got != tc.want {
			t.Fatalf("symbol=%s expected %s, got %s", tc.symbol, tc.want, got)
		}
	}
}

func TestParseEastMoneyKLine(t *testing.T) {
	line := "2026-02-20,1490.00,1512.50,1528.80,1482.20,438052,655032198.00"
	item, err := parseEastMoneyKLine(line)
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if item.Open != 1490.00 || item.Close != 1512.50 {
		t.Fatalf("unexpected ohlc parsed: %+v", item)
	}
	if item.High < item.Low {
		t.Fatalf("expected high >= low, got %+v", item)
	}
	if item.Time <= 0 {
		t.Fatalf("expected positive unix timestamp, got %d", item.Time)
	}
}

func TestParseTencentKLineWithDividendMeta(t *testing.T) {
	row := []any{
		"2025-12-19",
		"1410.000",
		"1410.000",
		"1412.450",
		"1401.010",
		"26509.000",
		map[string]any{"FHcontent": "10派239.57元"},
	}

	item, err := parseTencentKLine(row)
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if item.Open != 1410.0 || item.Close != 1410.0 {
		t.Fatalf("unexpected values: %+v", item)
	}
}

func TestParseSinaKLine(t *testing.T) {
	item, err := parseSinaKLine(
		"2026-02-11 13:05:00",
		"1498.140",
		"1501.260",
		"1501.970",
		"1498.080",
		"140850",
	)
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if item.Open <= 0 || item.Close <= 0 {
		t.Fatalf("unexpected values parsed: %+v", item)
	}
	if item.Time <= 0 {
		t.Fatalf("expected positive unix timestamp, got %d", item.Time)
	}
}

func TestIntervalToSinaScale(t *testing.T) {
	testCases := map[string]string{
		"1m":  "1",
		"5m":  "5",
		"15m": "15",
		"30m": "30",
		"1h":  "60",
	}

	for interval, expected := range testCases {
		actual, ok := intervalToSinaScale(interval)
		if !ok {
			t.Fatalf("expected interval=%s supported", interval)
		}
		if actual != expected {
			t.Fatalf("interval=%s expected scale=%s, got %s", interval, expected, actual)
		}
	}

	if _, ok := intervalToSinaScale("1d"); ok {
		t.Fatalf("expected daily interval unsupported for sina intraday endpoint")
	}
}

func TestNormalizeUniverseSymbol(t *testing.T) {
	testCases := []struct {
		code   string
		market int
		want   string
	}{
		{code: "600519", market: 1, want: "600519.SH"},
		{code: "000001", market: 0, want: "000001.SZ"},
		{code: "830799", market: 0, want: "830799.BJ"},
	}

	for _, tc := range testCases {
		got, _, ok := normalizeUniverseSymbol(tc.code, tc.market)
		if !ok {
			t.Fatalf("expected symbol=%s market=%d to be valid", tc.code, tc.market)
		}
		if got != tc.want {
			t.Fatalf("code=%s market=%d expected=%s got=%s", tc.code, tc.market, tc.want, got)
		}
	}
}

func TestIsTradableAShare(t *testing.T) {
	testCases := []struct {
		name       string
		code       string
		marketCode string
		stockName  string
		latest     float64
		want       bool
	}{
		{name: "sh main board", code: "600519", marketCode: "SH", stockName: "贵州茅台", latest: 1480.2, want: true},
		{name: "sz gem", code: "300750", marketCode: "SZ", stockName: "宁德时代", latest: 190.5, want: true},
		{name: "bj stock", code: "830799", marketCode: "BJ", stockName: "艾融软件", latest: 42.8, want: true},
		{name: "b-share should reject", code: "900901", marketCode: "SH", stockName: "云赛B股", latest: 1.2, want: false},
		{name: "delisted name should reject", code: "000003", marketCode: "SZ", stockName: "退市金田", latest: 0.8, want: false},
		{name: "zero price should reject", code: "000001", marketCode: "SZ", stockName: "平安银行", latest: 0, want: false},
	}

	for _, tc := range testCases {
		got := isTradableAShare(tc.code, tc.marketCode, tc.stockName, tc.latest)
		if got != tc.want {
			t.Fatalf("case=%s expected %v, got %v", tc.name, tc.want, got)
		}
	}
}
