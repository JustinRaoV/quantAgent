package repository

// kline_normalize.go contains pure helper functions for validating, deduplicating,
// sorting, and trimming K-line (candlestick) slices. None of these functions
// access external state or perform I/O.

import (
	"math"
	"sort"
	"strings"
	"time"

	"quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

// normalizeKLines filters out invalid rows, sorts by timestamp, and deduplicates.
// When multiple candles share the same timestamp the last one wins.
func normalizeKLines(items []dto.KLineData) []dto.KLineData {
	if len(items) == 0 {
		return []dto.KLineData{}
	}

	filtered := make([]dto.KLineData, 0, len(items))
	for _, item := range items {
		if item.Time <= 0 {
			continue
		}
		if item.Open <= 0 || item.High <= 0 || item.Low <= 0 || item.Close <= 0 {
			continue
		}
		if item.Volume < 0 {
			continue
		}
		maxPrice := math.Max(item.Open, item.Close)
		minPrice := math.Min(item.Open, item.Close)
		if item.High < item.Low || item.High < maxPrice || item.Low > minPrice {
			continue
		}
		filtered = append(filtered, item)
	}
	if len(filtered) == 0 {
		return []dto.KLineData{}
	}

	sort.Slice(filtered, func(i, j int) bool {
		return filtered[i].Time < filtered[j].Time
	})

	// Deduplicate: keep the last entry when timestamps collide.
	deduped := make([]dto.KLineData, 0, len(filtered))
	for _, item := range filtered {
		last := len(deduped) - 1
		if last >= 0 && deduped[last].Time == item.Time {
			deduped[last] = item
			continue
		}
		deduped = append(deduped, item)
	}
	return deduped
}

// trimTail keeps only the most recent `limit` candles.
// Returns items unchanged when limit <= 0 or len(items) <= limit.
func trimTail(items []dto.KLineData, limit int) []dto.KLineData {
	if limit <= 0 || len(items) <= limit {
		return items
	}
	return append([]dto.KLineData(nil), items[len(items)-limit:]...)
}

// defaultKLineWindow returns the target number of candles to cache per interval.
func defaultKLineWindow(interval string) int {
	switch strings.ToLower(strings.TrimSpace(interval)) {
	case "1m":
		return 480
	case "5m", "15m", "30m", "1h":
		return 960
	case "1w":
		return 520
	case "1mo":
		return 240
	default:
		return 1200
	}
}

// klineCacheKey returns the Redis key for a K-line request.
func klineCacheKey(req dto.GetKLinesRequest) string {
	return "market_data:klines:" +
		strings.ToUpper(strings.TrimSpace(req.Symbol)) + ":" +
		strings.ToLower(strings.TrimSpace(req.Interval)) + ":" +
		strings.TrimSpace(req.Start) + ":" +
		strings.TrimSpace(req.End)
}

// klineCacheTTL returns how long a K-line response should be cached.
func klineCacheTTL(interval string) time.Duration {
	switch strings.ToLower(strings.TrimSpace(interval)) {
	case "1m", "5m", "15m", "30m", "1h":
		return 15 * time.Second
	default:
		return 2 * time.Minute
	}
}
