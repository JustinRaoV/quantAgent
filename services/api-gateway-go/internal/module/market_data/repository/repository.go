// Package repository implements market-data reads and stock-universe management.
//
// File layout:
//
//	repository.go      — Repository interface, struct, NewRepository, core data methods
//	kline_normalize.go — Pure K-line validation / deduplicate / trim / cache-key helpers
//	universe_db.go     — MySQL CRUD operations for the stock_universe table
//	provider.go        — Provider interface
//	provider_eastmoney.go — EastMoney HTTP provider
package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"sort"
	"strings"
	"sync"

	"quantagent/services/api-gateway-go/internal/module/market_data/dto"
	"quantagent/services/api-gateway-go/internal/pkg/cache"
)

var (
	// ErrInvalidSymbol is returned when the requested symbol is blank.
	ErrInvalidSymbol = errors.New("invalid symbol")
	// ErrProviderUnavailable is returned when no market-data provider is configured.
	ErrProviderUnavailable = errors.New("market data provider unavailable")
)

// Repository is the read-only market-data interface used by upstream services.
type Repository interface {
	ListKLines(ctx context.Context, req dto.GetKLinesRequest) ([]dto.KLineData, error)
	WarmupUniverse(ctx context.Context) (int, error)
	ListSymbols(ctx context.Context, req dto.ListSymbolsRequest) ([]dto.StockSymbol, error)
	ListSectors(ctx context.Context) ([]dto.SectorInfo, error)
	ListOverview(ctx context.Context) ([]dto.MarketIndexOverview, error)
}

type repository struct {
	cache    cache.Client
	provider Provider
	db       *sql.DB

	mu       sync.RWMutex
	universe []dto.StockSymbol
}

// minHealthyUniverseSize is the minimum stock-universe size we consider valid.
// Fetching from remote is triggered when the persisted count falls below this.
const minHealthyUniverseSize = 4500

// NewRepository creates a repository with the default EastMoney provider.
func NewRepository(redisCache cache.Client, db *sql.DB) Repository {
	return &repository{
		cache:    redisCache,
		provider: NewEastMoneyProvider(http.DefaultClient, ""),
		db:       db,
	}
}

// NewRepositoryWithProvider creates a repository with an explicit provider (useful in tests).
func NewRepositoryWithProvider(redisCache cache.Client, provider Provider, db *sql.DB) Repository {
	if provider == nil {
		provider = NewEastMoneyProvider(http.DefaultClient, "")
	}
	return &repository{cache: redisCache, provider: provider, db: db}
}

// -----------------------------------------------------------------------
// K-line data
// -----------------------------------------------------------------------

// ListKLines fetches, normalises, and caches candlestick data for a symbol.
func (r *repository) ListKLines(ctx context.Context, req dto.GetKLinesRequest) ([]dto.KLineData, error) {
	symbol := strings.ToUpper(strings.TrimSpace(req.Symbol))
	if symbol == "" {
		return nil, ErrInvalidSymbol
	}
	req.Symbol = symbol

	interval := strings.ToLower(strings.TrimSpace(req.Interval))
	if interval == "" {
		interval = "1d"
	}
	req.Interval = interval

	// Serve from cache when available.
	key := klineCacheKey(req)
	if cached, err := r.cache.Get(ctx, key); err == nil && strings.TrimSpace(cached) != "" {
		var items []dto.KLineData
		if err := json.Unmarshal([]byte(cached), &items); err == nil && len(items) > 0 {
			return items, nil
		}
	}

	// Fetch from provider.
	raw, err := r.provider.FetchKLines(ctx, req)
	if err != nil {
		return nil, err
	}
	normalized := normalizeKLines(raw)
	if req.Start == "" && req.End == "" {
		normalized = trimTail(normalized, defaultKLineWindow(req.Interval))
	}
	if len(normalized) == 0 {
		return normalized, nil
	}

	// Cache the normalised slice.
	if payload, marshalErr := json.Marshal(normalized); marshalErr == nil {
		_ = r.cache.Set(ctx, key, string(payload), klineCacheTTL(req.Interval))
	}
	return normalized, nil
}

// -----------------------------------------------------------------------
// Symbol universe
// -----------------------------------------------------------------------

// WarmupUniverse ensures the stock universe is populated (DB or in-memory).
// Returns the current symbol count.
func (r *repository) WarmupUniverse(ctx context.Context) (int, error) {
	if r.provider == nil {
		return 0, ErrProviderUnavailable
	}

	if r.db != nil {
		return r.warmupFromDB(ctx)
	}
	return r.warmupInMemory(ctx)
}

func (r *repository) warmupFromDB(ctx context.Context) (int, error) {
	if err := r.ensureUniverseTable(ctx); err != nil {
		return 0, err
	}
	count, err := r.countUniverseRows(ctx)
	if err != nil {
		return 0, err
	}
	if count >= minHealthyUniverseSize {
		return count, nil
	}

	symbols, err := r.provider.FetchSymbols(ctx)
	if err != nil {
		return 0, err
	}
	if len(symbols) == 0 {
		return 0, errors.New("empty symbol universe fetched")
	}
	if err := r.upsertUniverseRows(ctx, symbols); err != nil {
		return 0, err
	}
	return len(symbols), nil
}

func (r *repository) warmupInMemory(ctx context.Context) (int, error) {
	r.mu.RLock()
	if len(r.universe) > 0 {
		n := len(r.universe)
		r.mu.RUnlock()
		return n, nil
	}
	r.mu.RUnlock()

	symbols, err := r.provider.FetchSymbols(ctx)
	if err != nil {
		return 0, err
	}
	if len(symbols) == 0 {
		return 0, errors.New("empty symbol universe fetched")
	}
	sort.Slice(symbols, func(i, j int) bool { return symbols[i].Symbol < symbols[j].Symbol })

	r.mu.Lock()
	r.universe = symbols
	n := len(r.universe)
	r.mu.Unlock()
	return n, nil
}

// ListSymbols returns the symbol universe, optionally filtered by keyword / industry.
func (r *repository) ListSymbols(ctx context.Context, req dto.ListSymbolsRequest) ([]dto.StockSymbol, error) {
	limit := normalizeSymbolsLimit(req.Limit)
	keyword := strings.TrimSpace(req.Keyword)

	if _, err := r.WarmupUniverse(ctx); err != nil {
		return nil, err
	}

	if r.db != nil {
		return r.listSymbolsFromDB(ctx, keyword, req.Industry, limit)
	}

	r.mu.RLock()
	defer r.mu.RUnlock()

	keywordUpper := strings.ToUpper(keyword)
	industryFilter := strings.TrimSpace(req.Industry)
	items := make([]dto.StockSymbol, 0, limit)
	for _, item := range r.universe {
		if industryFilter != "" && item.Industry != industryFilter {
			continue
		}
		if keywordUpper != "" &&
			!strings.Contains(strings.ToUpper(item.Symbol), keywordUpper) &&
			!strings.Contains(strings.ToUpper(item.Name), keywordUpper) {
			continue
		}
		items = append(items, item)
		if len(items) >= limit {
			break
		}
	}
	return items, nil
}

// -----------------------------------------------------------------------
// Sectors & overview
// -----------------------------------------------------------------------

// ListSectors returns the current market-sector breakdown.
func (r *repository) ListSectors(ctx context.Context) ([]dto.SectorInfo, error) {
	if r.provider == nil {
		return nil, ErrProviderUnavailable
	}
	return r.provider.FetchSectors(ctx)
}

// ListOverview returns key market-index overview metrics.
func (r *repository) ListOverview(ctx context.Context) ([]dto.MarketIndexOverview, error) {
	if r.provider == nil {
		return nil, ErrProviderUnavailable
	}
	return r.provider.FetchMarketOverview(ctx)
}

// -----------------------------------------------------------------------
// Utility
// -----------------------------------------------------------------------

// normalizeSymbolsLimit clamps the requested limit to a sensible range.
func normalizeSymbolsLimit(limit int) int {
	if limit <= 0 {
		return 500
	}
	if limit > 12000 {
		return 12000
	}
	return limit
}
