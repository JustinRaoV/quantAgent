package repository

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"quantagent/services/api-gateway-go/internal/bootstrap"
	"quantagent/services/api-gateway-go/internal/module/market_data/dto"
	"quantagent/services/api-gateway-go/internal/pkg/cache"
)

type stubProvider struct {
	lastReq dto.GetKLinesRequest
	items   []dto.KLineData
	err     error
	calls   int
	symbols []dto.StockSymbol
	sErr    error
	sCalls  int
}

func (s *stubProvider) Name() string {
	return "stub"
}

func (s *stubProvider) FetchKLines(_ context.Context, req dto.GetKLinesRequest) ([]dto.KLineData, error) {
	s.calls++
	s.lastReq = req
	if s.err != nil {
		return nil, s.err
	}
	return s.items, nil
}

func (s *stubProvider) FetchSymbols(context.Context) ([]dto.StockSymbol, error) {
	s.sCalls++
	if s.sErr != nil {
		return nil, s.sErr
	}
	return s.symbols, nil
}

func (s *stubProvider) FetchSectors(context.Context) ([]dto.SectorInfo, error) {
	return nil, nil
}

func (s *stubProvider) FetchMarketOverview(context.Context) ([]dto.MarketIndexOverview, error) {
	return nil, nil
}

type stubCache struct {
	values map[string]string
}

func newStubCache() *stubCache {
	return &stubCache{values: map[string]string{}}
}

func (s *stubCache) Ping(context.Context) error {
	return nil
}

func (s *stubCache) Get(_ context.Context, key string) (string, error) {
	value, ok := s.values[key]
	if !ok {
		return "", cache.ErrCacheMiss
	}
	return value, nil
}

func (s *stubCache) Set(_ context.Context, key string, value string, _ time.Duration) error {
	s.values[key] = value
	return nil
}

func (s *stubCache) Close() error {
	return nil
}

func TestListKLinesUsesProvider(t *testing.T) {
	provider := &stubProvider{items: []dto.KLineData{{Time: 1, Open: 1, High: 2, Low: 1, Close: 2, Volume: 10}}}
	repo := NewRepositoryWithProvider(bootstrap.NewRedisCachePlaceholder(), provider, nil)

	items, err := repo.ListKLines(context.Background(), dto.GetKLinesRequest{
		Symbol:   "600519.SH",
		Interval: "1d",
	})
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if len(items) != 1 {
		t.Fatalf("expected 1 kline, got %d", len(items))
	}
	if provider.lastReq.Symbol != "600519.SH" {
		t.Fatalf("expected symbol to be forwarded, got %s", provider.lastReq.Symbol)
	}
}

func TestListKLinesRejectsEmptySymbol(t *testing.T) {
	repo := NewRepositoryWithProvider(bootstrap.NewRedisCachePlaceholder(), &stubProvider{}, nil)
	_, err := repo.ListKLines(context.Background(), dto.GetKLinesRequest{})
	if !errors.Is(err, ErrInvalidSymbol) {
		t.Fatalf("expected ErrInvalidSymbol, got %v", err)
	}
}

func TestListKLinesUsesCacheOnSecondCall(t *testing.T) {
	provider := &stubProvider{
		items: []dto.KLineData{
			{Time: 1, Open: 1, High: 2, Low: 1, Close: 2, Volume: 10},
		},
	}
	cacheStore := newStubCache()
	repo := NewRepositoryWithProvider(cacheStore, provider, nil)

	req := dto.GetKLinesRequest{
		Symbol:   "600519.SH",
		Interval: "1d",
	}

	first, err := repo.ListKLines(context.Background(), req)
	if err != nil {
		t.Fatalf("first call expected no error, got %v", err)
	}
	if len(first) != 1 {
		t.Fatalf("expected one item, got %d", len(first))
	}
	if provider.calls != 1 {
		t.Fatalf("expected provider call count=1 after first request, got %d", provider.calls)
	}

	second, err := repo.ListKLines(context.Background(), req)
	if err != nil {
		t.Fatalf("second call expected no error, got %v", err)
	}
	if len(second) != 1 {
		t.Fatalf("expected one item, got %d", len(second))
	}
	if provider.calls != 1 {
		t.Fatalf("expected second request to hit cache, provider calls=%d", provider.calls)
	}

	key := klineCacheKey(req)
	if cacheStore.values[key] == "" {
		t.Fatalf("expected cache payload for key=%s", key)
	}

	var decoded []dto.KLineData
	if err := json.Unmarshal([]byte(cacheStore.values[key]), &decoded); err != nil {
		t.Fatalf("cache payload should be valid json, got err=%v", err)
	}
}

func TestWarmupUniverseFetchesWhenEmpty(t *testing.T) {
	provider := &stubProvider{
		symbols: []dto.StockSymbol{
			{Symbol: "600519.SH", Name: "贵州茅台", Market: "SH"},
			{Symbol: "000001.SZ", Name: "平安银行", Market: "SZ"},
		},
	}

	repo := NewRepositoryWithProvider(newStubCache(), provider, nil)

	count, err := repo.WarmupUniverse(context.Background())
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if count != 2 {
		t.Fatalf("expected warmup count=2, got %d", count)
	}
	if provider.sCalls != 1 {
		t.Fatalf("expected provider FetchSymbols call count=1, got %d", provider.sCalls)
	}

	items, err := repo.ListSymbols(context.Background(), dto.ListSymbolsRequest{Keyword: "茅台", Limit: 10})
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if len(items) != 1 || items[0].Symbol != "600519.SH" {
		t.Fatalf("unexpected symbols query result: %+v", items)
	}
}

func TestListSymbolsAppliesLimit(t *testing.T) {
	provider := &stubProvider{
		symbols: []dto.StockSymbol{
			{Symbol: "000001.SZ", Name: "平安银行", Market: "SZ"},
			{Symbol: "000002.SZ", Name: "万科A", Market: "SZ"},
			{Symbol: "000004.SZ", Name: "国华网安", Market: "SZ"},
		},
	}
	repo := NewRepositoryWithProvider(newStubCache(), provider, nil)

	if _, err := repo.WarmupUniverse(context.Background()); err != nil {
		t.Fatalf("expected no error, got %v", err)
	}

	items, err := repo.ListSymbols(context.Background(), dto.ListSymbolsRequest{Keyword: "", Limit: 2})
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if len(items) != 2 {
		t.Fatalf("expected limit 2, got %d", len(items))
	}
}

func TestListKLinesNormalizesAndTrimsWhenNoDateRange(t *testing.T) {
	items := make([]dto.KLineData, 0, 1310)
	for i := 1; i <= 1305; i++ {
		base := float64(100 + i)
		items = append(items, dto.KLineData{
			Time:   int64(i),
			Open:   base,
			High:   base + 1,
			Low:    base - 1,
			Close:  base + 0.5,
			Volume: 1000 + float64(i),
		})
	}

	// Duplicate timestamp should keep last record.
	items = append(items, dto.KLineData{
		Time:   1305,
		Open:   999,
		High:   1000,
		Low:    998,
		Close:  999.5,
		Volume: 2000,
	})
	// Invalid rows should be removed.
	items = append(items,
		dto.KLineData{Time: 1306, Open: -1, High: 1, Low: 1, Close: 1, Volume: 1},
		dto.KLineData{Time: 1307, Open: 10, High: 9, Low: 11, Close: 10, Volume: 1},
		dto.KLineData{Time: 1308, Open: 10, High: 12, Low: 9, Close: 10, Volume: -1},
	)

	provider := &stubProvider{items: items}
	repo := NewRepositoryWithProvider(newStubCache(), provider, nil)

	got, err := repo.ListKLines(context.Background(), dto.GetKLinesRequest{
		Symbol:   "600519.SH",
		Interval: "1d",
	})
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}

	if len(got) != 1200 {
		t.Fatalf("expected trimmed size=1200, got %d", len(got))
	}
	if got[0].Time != 106 {
		t.Fatalf("expected first time=106 after trim, got %d", got[0].Time)
	}
	if got[len(got)-1].Time != 1305 {
		t.Fatalf("expected latest time=1305, got %d", got[len(got)-1].Time)
	}
	if got[len(got)-1].Open != 999 {
		t.Fatalf("expected duplicate timestamp to keep last row open=999, got %.2f", got[len(got)-1].Open)
	}
	for _, item := range got {
		if item.Open <= 0 || item.High <= 0 || item.Low <= 0 || item.Close <= 0 {
			t.Fatalf("found non-positive price row: %+v", item)
		}
	}
}

func TestListKLinesKeepsFullRangeWhenDateBounded(t *testing.T) {
	items := make([]dto.KLineData, 0, 1305)
	for i := 1; i <= 1305; i++ {
		base := float64(100 + i)
		items = append(items, dto.KLineData{
			Time:   int64(i),
			Open:   base,
			High:   base + 1,
			Low:    base - 1,
			Close:  base + 0.5,
			Volume: 1000 + float64(i),
		})
	}

	provider := &stubProvider{items: items}
	repo := NewRepositoryWithProvider(newStubCache(), provider, nil)

	got, err := repo.ListKLines(context.Background(), dto.GetKLinesRequest{
		Symbol:   "600519.SH",
		Interval: "1d",
		Start:    "2023-01-01",
		End:      "2025-01-01",
	})
	if err != nil {
		t.Fatalf("expected no error, got %v", err)
	}
	if len(got) != 1305 {
		t.Fatalf("expected full range size=1305, got %d", len(got))
	}
}
