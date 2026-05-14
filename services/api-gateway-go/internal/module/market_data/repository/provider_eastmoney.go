package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"
	"time"

	"quantagent/services/api-gateway-go/internal/module/market_data/dto"
)

var errKLineMalformed = errors.New("malformed kline line")

type Provider interface {
	Name() string
	FetchKLines(ctx context.Context, req dto.GetKLinesRequest) ([]dto.KLineData, error)
	FetchSymbols(ctx context.Context) ([]dto.StockSymbol, error)
	FetchSectors(ctx context.Context) ([]dto.SectorInfo, error)
	FetchMarketOverview(ctx context.Context) ([]dto.MarketIndexOverview, error)
}

type eastMoneyProvider struct {
	client  *http.Client
	baseURL string
}

func NewEastMoneyProvider(client *http.Client, baseURL string) Provider {
	if client == nil {
		client = &http.Client{Timeout: 30 * time.Second}
	}
	if strings.TrimSpace(baseURL) == "" {
		baseURL = "https://push2his.eastmoney.com"
	}

	return &eastMoneyProvider{
		client:  client,
		baseURL: strings.TrimRight(baseURL, "/"),
	}
}

func (p *eastMoneyProvider) Name() string {
	return "eastmoney+sina+tencent"
}

func (p *eastMoneyProvider) FetchKLines(ctx context.Context, req dto.GetKLinesRequest) ([]dto.KLineData, error) {
	interval := strings.ToLower(strings.TrimSpace(req.Interval))
	attemptErrors := make([]string, 0, 4)

	if isIntradayInterval(interval) {
		intradayItems, intradayErr := p.fetchFromSina(ctx, req)
		if intradayErr == nil && len(intradayItems) > 0 {
			return intradayItems, nil
		}
		if intradayErr != nil {
			attemptErrors = append(attemptErrors, fmt.Sprintf("sina failed: %v", intradayErr))
		}
	}

	items, err := p.fetchFromEastMoney(ctx, req)
	if err == nil && len(items) > 0 {
		return items, nil
	}
	if err != nil {
		attemptErrors = append(attemptErrors, fmt.Sprintf("eastmoney failed: %v", err))
	}

	fallbackItems, fallbackErr := p.fetchFromTencent(ctx, req)
	if fallbackErr == nil && len(fallbackItems) > 0 {
		return fallbackItems, nil
	}
	if fallbackErr != nil {
		attemptErrors = append(attemptErrors, fmt.Sprintf("tencent failed: %v", fallbackErr))
	}

	// If intraday provider is unavailable, fall back to daily bars to keep UI usable.
	if isIntradayInterval(interval) {
		dayReq := req
		dayReq.Interval = "1d"
		dayItems, dayErr := p.fetchFromTencent(ctx, dayReq)
		if dayErr == nil && len(dayItems) > 0 {
			return dayItems, nil
		}
		if dayErr != nil {
			attemptErrors = append(attemptErrors, fmt.Sprintf("daily fallback failed: %v", dayErr))
		}
	}

	if len(attemptErrors) > 0 {
		return nil, errors.New(strings.Join(attemptErrors, "; "))
	}

	return []dto.KLineData{}, nil
}

// FetchSymbols returns the A-share universe. Tries Sina first because the
// Eastmoney 82.push2 cluster is intermittently blocked at the network layer
// (TLS-then-EOF pattern) from some egress IPs. Eastmoney is kept as a fallback.
func (p *eastMoneyProvider) FetchSymbols(ctx context.Context) ([]dto.StockSymbol, error) {
	if symbols, err := p.fetchSymbolsFromSina(ctx); err == nil && len(symbols) > 0 {
		return symbols, nil
	}
	return p.fetchSymbolsFromEastMoney(ctx)
}

// fetchSymbolsFromSina paginates Sina's hs_a node (~5000 symbols) and maps
// rows to dto.StockSymbol. Sina returns a flat array; we filter by
// isTradableAShare and dedup by canonical symbol.
func (p *eastMoneyProvider) fetchSymbolsFromSina(ctx context.Context) ([]dto.StockSymbol, error) {
	const pageSize = 100
	const maxPages = 80

	symbols := make([]dto.StockSymbol, 0, 6000)
	seen := make(map[string]struct{}, 6000)

	for page := 1; page <= maxPages; page++ {
		query := url.Values{}
		query.Set("node", "hs_a")
		query.Set("num", strconv.Itoa(pageSize))
		query.Set("page", strconv.Itoa(page))
		endpoint := "https://vip.stock.finance.sina.com.cn/quotes_service/api/json_v2.php/Market_Center.getHQNodeData?" + query.Encode()

		httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return nil, err
		}
		httpReq.Header.Set("User-Agent", "QuantAgent/0.1 (+https://quantagent.local)")

		resp, err := p.client.Do(httpReq)
		if err != nil {
			return nil, err
		}
		body, readErr := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		if readErr != nil {
			return nil, readErr
		}
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("sina symbols status code=%d", resp.StatusCode)
		}

		text := strings.TrimSpace(string(body))
		if text == "" || text == "null" || text == "[]" {
			break
		}

		var rows []struct {
			Symbol        string      `json:"symbol"`
			Code          string      `json:"code"`
			Name          string      `json:"name"`
			Trade         string      `json:"trade"`
			ChangePercent interface{} `json:"changepercent"`
			MarketCap     interface{} `json:"mktcap"` // unit: 万元
		}
		if err := json.Unmarshal(body, &rows); err != nil {
			return nil, fmt.Errorf("sina symbols parse: %w", err)
		}
		if len(rows) == 0 {
			break
		}

		for _, row := range rows {
			code, market, ok := sinaSymbolToCanonical(row.Symbol)
			if !ok {
				continue
			}
			name := strings.TrimSpace(row.Name)
			latestPrice, _ := strconv.ParseFloat(strings.TrimSpace(row.Trade), 64)
			if !isTradableAShare(code, market, name, latestPrice) {
				continue
			}
			canonical := code + "." + market
			if _, dup := seen[canonical]; dup {
				continue
			}
			seen[canonical] = struct{}{}
			// Sina's mktcap is in 万元; multiply by 1e4 to match Eastmoney's 元.
			marketCapYuan := toFloat64(row.MarketCap) * 1e4
			symbols = append(symbols, dto.StockSymbol{
				Symbol:        canonical,
				Name:          name,
				Market:        market,
				Industry:      "", // Sina hs_a node doesn't expose industry; left empty.
				LatestPrice:   latestPrice,
				ChangePercent: toFloat64(row.ChangePercent),
				MarketCap:     marketCapYuan,
			})
		}

		// Sina returns fewer than pageSize when at end-of-list.
		if len(rows) < pageSize {
			break
		}
	}

	sort.Slice(symbols, func(i, j int) bool { return symbols[i].Symbol < symbols[j].Symbol })

	if len(symbols) == 0 {
		return nil, errors.New("empty symbol universe fetched from sina")
	}
	return symbols, nil
}

// sinaSymbolToCanonical converts e.g. "sh600519" / "sz000001" / "bj920992"
// to ("600519", "SH"). Returns ok=false on malformed input.
func sinaSymbolToCanonical(sym string) (code, market string, ok bool) {
	sym = strings.ToLower(strings.TrimSpace(sym))
	if len(sym) != 8 {
		return "", "", false
	}
	switch sym[:2] {
	case "sh":
		market = "SH"
	case "sz":
		market = "SZ"
	case "bj":
		market = "BJ"
	default:
		return "", "", false
	}
	code = sym[2:]
	for _, ch := range code {
		if ch < '0' || ch > '9' {
			return "", "", false
		}
	}
	return code, market, true
}

func (p *eastMoneyProvider) fetchSymbolsFromEastMoney(ctx context.Context) ([]dto.StockSymbol, error) {
	endpoint := "https://82.push2.eastmoney.com/api/qt/clist/get"

	const pageSize = 5000
	const maxPages = 300

	symbols := make([]dto.StockSymbol, 0, 6000)
	seen := make(map[string]struct{}, 6000)
	pageCount := maxPages

	for page := 1; page <= pageCount; page++ {
		query := url.Values{}
		query.Set("pn", strconv.Itoa(page))
		query.Set("pz", strconv.Itoa(pageSize))
		query.Set("po", "1")
		query.Set("np", "1")
		query.Set("fltt", "2")
		query.Set("invt", "2")
		query.Set("fid", "f3")
		query.Set("fs", "m:0+t:6,m:0+t:80,m:0+t:81,m:1+t:2,m:1+t:23")
		query.Set("fields", "f2,f3,f12,f13,f14,f20,f100")

		httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil)
		if err != nil {
			return nil, err
		}
		httpReq.Header.Set("User-Agent", "QuantAgent/0.1 (+https://quantagent.local)")

		resp, err := p.client.Do(httpReq)
		if err != nil {
			return nil, err
		}

		var payload struct {
			RC   int `json:"rc"`
			Data struct {
				Total int `json:"total"`
				Diff  []struct {
					Code          string      `json:"f12"`
					Name          string      `json:"f14"`
					Market        int         `json:"f13"`
					LatestPrice   interface{} `json:"f2"`
					ChangePercent interface{} `json:"f3"`
					MarketCap     interface{} `json:"f20"`
					Industry      interface{} `json:"f100"`
				} `json:"diff"`
			} `json:"data"`
		}

		decodeErr := json.NewDecoder(resp.Body).Decode(&payload)
		_ = resp.Body.Close()
		if decodeErr != nil {
			return nil, decodeErr
		}
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("eastmoney symbols status code=%d", resp.StatusCode)
		}
		if payload.RC != 0 {
			return nil, fmt.Errorf("eastmoney symbols rc=%d", payload.RC)
		}
		if len(payload.Data.Diff) == 0 {
			break
		}
		if page == 1 && payload.Data.Total > 0 {
			perPage := len(payload.Data.Diff)
			if perPage > 0 {
				estimatedPages := payload.Data.Total / perPage
				if payload.Data.Total%perPage != 0 {
					estimatedPages++
				}
				if estimatedPages < pageCount {
					pageCount = estimatedPages
				}
			}
		}

		for _, row := range payload.Data.Diff {
			symbol, market, ok := normalizeUniverseSymbol(row.Code, row.Market)
			if !ok || strings.TrimSpace(row.Name) == "" {
				continue
			}
			latestPrice := toFloat64(row.LatestPrice)
			if !isTradableAShare(row.Code, market, row.Name, latestPrice) {
				continue
			}
			if _, exists := seen[symbol]; exists {
				continue
			}
			seen[symbol] = struct{}{}
			industry := toStr(row.Industry)
			if industry == "-" {
				industry = ""
			}
			symbols = append(symbols, dto.StockSymbol{
				Symbol:        symbol,
				Name:          strings.TrimSpace(row.Name),
				Market:        market,
				Industry:      industry,
				LatestPrice:   latestPrice,
				ChangePercent: toFloat64(row.ChangePercent),
				MarketCap:     toFloat64(row.MarketCap),
			})
		}

		if payload.Data.Total > 0 && len(symbols) >= payload.Data.Total {
			break
		}
	}

	sort.Slice(symbols, func(i, j int) bool {
		return symbols[i].Symbol < symbols[j].Symbol
	})

	if len(symbols) == 0 {
		return nil, errors.New("empty symbol universe fetched from eastmoney")
	}
	return symbols, nil
}

func toFloat64(v interface{}) float64 {
	switch val := v.(type) {
	case float64:
		return val
	case int:
		return float64(val)
	case string:
		f, _ := strconv.ParseFloat(val, 64)
		return f
	default:
		return 0
	}
}

func toStr(v interface{}) string {
	switch val := v.(type) {
	case string:
		return strings.TrimSpace(val)
	default:
		return ""
	}
}

func (p *eastMoneyProvider) FetchSectors(ctx context.Context) ([]dto.SectorInfo, error) {
	endpoint := "https://82.push2.eastmoney.com/api/qt/clist/get"

	query := url.Values{}
	query.Set("pn", "1")
	query.Set("pz", "100")
	query.Set("po", "1")
	query.Set("np", "1")
	query.Set("fltt", "2")
	query.Set("invt", "2")
	query.Set("fid", "f3")
	query.Set("fs", "m:90+t:2+f:!50")
	query.Set("fields", "f2,f3,f12,f14,f104,f128,f140")

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "QuantAgent/0.1 (+https://quantagent.local)")

	resp, err := p.client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("eastmoney sectors status code=%d", resp.StatusCode)
	}

	var payload struct {
		RC   int `json:"rc"`
		Data struct {
			Diff []struct {
				Code          string  `json:"f12"`
				Name          string  `json:"f14"`
				ChangePercent float64 `json:"f3"`
				StockCount    int     `json:"f104"`
				LeaderName    string  `json:"f128"`
				LeaderCode    string  `json:"f140"`
			} `json:"diff"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}

	sectors := make([]dto.SectorInfo, 0, len(payload.Data.Diff))
	for _, row := range payload.Data.Diff {
		name := strings.TrimSpace(row.Name)
		if name == "" {
			continue
		}
		sectors = append(sectors, dto.SectorInfo{
			Name:          name,
			Code:          strings.TrimSpace(row.Code),
			ChangePercent: row.ChangePercent,
			StockCount:    row.StockCount,
			LeaderName:    strings.TrimSpace(row.LeaderName),
			LeaderSymbol:  strings.TrimSpace(row.LeaderCode),
		})
	}

	return sectors, nil
}

func (p *eastMoneyProvider) FetchMarketOverview(ctx context.Context) ([]dto.MarketIndexOverview, error) {
	endpoint := "https://push2.eastmoney.com/api/qt/ulist.np/get"
	query := url.Values{}
	query.Set("fltt", "2")
	query.Set("invt", "2")
	query.Set("fields", "f12,f13,f14,f2,f3,f4,f6")
	query.Set("secids", "1.000001,0.399001,0.399006,1.000688")

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "QuantAgent/0.1 (+https://quantagent.local)")

	resp, err := p.client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("eastmoney overview status code=%d", resp.StatusCode)
	}

	var payload struct {
		RC   int `json:"rc"`
		Data struct {
			Diff []struct {
				Code          string      `json:"f12"`
				Market        int         `json:"f13"`
				Name          string      `json:"f14"`
				LastPrice     interface{} `json:"f2"`
				ChangePercent interface{} `json:"f3"`
				ChangeAmount  interface{} `json:"f4"`
				Turnover      interface{} `json:"f6"`
			} `json:"diff"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}
	if payload.RC != 0 {
		return nil, fmt.Errorf("eastmoney overview rc=%d", payload.RC)
	}

	items := make([]dto.MarketIndexOverview, 0, len(payload.Data.Diff))
	for _, row := range payload.Data.Diff {
		suffix, ok := marketSuffix(row.Market)
		if !ok {
			continue
		}
		code := strings.TrimSpace(row.Code)
		name := strings.TrimSpace(row.Name)
		if code == "" || name == "" {
			continue
		}
		items = append(items, dto.MarketIndexOverview{
			Symbol:        code + "." + suffix,
			Name:          name,
			LastPrice:     toFloat64(row.LastPrice),
			ChangePercent: toFloat64(row.ChangePercent),
			ChangeAmount:  toFloat64(row.ChangeAmount),
			Turnover:      toFloat64(row.Turnover),
		})
	}

	sort.SliceStable(items, func(i, j int) bool {
		return overviewRank(items[i].Symbol) < overviewRank(items[j].Symbol)
	})

	return items, nil
}

func overviewRank(symbol string) int {
	switch symbol {
	case "000001.SH":
		return 1
	case "399001.SZ":
		return 2
	case "399006.SZ":
		return 3
	case "000688.SH":
		return 4
	default:
		return 100
	}
}

func (p *eastMoneyProvider) fetchFromEastMoney(ctx context.Context, req dto.GetKLinesRequest) ([]dto.KLineData, error) {
	secID, err := resolveSecID(req.Symbol)
	if err != nil {
		return nil, err
	}

	endpoint := p.baseURL + "/api/qt/stock/kline/get"
	query := url.Values{}
	query.Set("secid", secID)
	query.Set("fields1", "f1,f2,f3,f4,f5,f6")
	query.Set("fields2", "f51,f52,f53,f54,f55,f56")
	query.Set("klt", intervalToKLT(req.Interval))
	query.Set("fqt", "1")
	query.Set("beg", normalizeDateBound(req.Start, "0"))
	query.Set("end", normalizeDateBound(req.End, "20500101"))
	query.Set("lmt", "500")

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "QuantAgent/0.1 (+https://quantagent.local)")

	resp, err := p.client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("eastmoney status code=%d", resp.StatusCode)
	}

	var payload struct {
		RC   int `json:"rc"`
		Data struct {
			KLines []string `json:"klines"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}
	if payload.RC != 0 {
		return nil, fmt.Errorf("eastmoney rc=%d", payload.RC)
	}

	items := make([]dto.KLineData, 0, len(payload.Data.KLines))
	for _, raw := range payload.Data.KLines {
		kline, parseErr := parseEastMoneyKLine(raw)
		if parseErr != nil {
			continue
		}
		items = append(items, kline)
	}
	return items, nil
}

func (p *eastMoneyProvider) fetchFromTencent(ctx context.Context, req dto.GetKLinesRequest) ([]dto.KLineData, error) {
	symbol, err := resolveTencentSymbol(req.Symbol)
	if err != nil {
		return nil, err
	}

	intervalToken := intervalToTencentInterval(req.Interval)
	endpoint := "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get"
	query := url.Values{}
	query.Set("param", fmt.Sprintf("%s,%s,,,%d,qfq", symbol, intervalToken, 500))

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "QuantAgent/0.1 (+https://quantagent.local)")

	resp, err := p.client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("tencent status code=%d", resp.StatusCode)
	}

	var payload struct {
		Code int `json:"code"`
		Data map[string]struct {
			QFQDay [][]any `json:"qfqday"`
			Day    [][]any `json:"day"`
			M1     [][]any `json:"m1"`
			M5     [][]any `json:"m5"`
			M15    [][]any `json:"m15"`
			M30    [][]any `json:"m30"`
			M60    [][]any `json:"m60"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}
	if payload.Code != 0 {
		return nil, fmt.Errorf("tencent code=%d", payload.Code)
	}

	series, ok := payload.Data[symbol]
	if !ok {
		return nil, errors.New("tencent symbol data missing")
	}

	rawItems := selectTencentSeries(series, intervalToken)
	if len(rawItems) == 0 {
		return nil, errors.New("tencent series empty")
	}

	items := make([]dto.KLineData, 0, len(rawItems))
	for _, row := range rawItems {
		kline, parseErr := parseTencentKLine(row)
		if parseErr != nil {
			continue
		}
		items = append(items, kline)
	}
	return items, nil
}

func (p *eastMoneyProvider) fetchFromSina(ctx context.Context, req dto.GetKLinesRequest) ([]dto.KLineData, error) {
	sinaSymbol, err := resolveSinaSymbol(req.Symbol)
	if err != nil {
		return nil, err
	}

	scale, ok := intervalToSinaScale(req.Interval)
	if !ok {
		return nil, errors.New("sina interval not supported")
	}

	endpoint := "https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData"
	query := url.Values{}
	query.Set("symbol", sinaSymbol)
	query.Set("scale", scale)
	query.Set("ma", "no")
	query.Set("datalen", "500")

	httpReq, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+query.Encode(), nil)
	if err != nil {
		return nil, err
	}
	httpReq.Header.Set("User-Agent", "QuantAgent/0.1 (+https://quantagent.local)")

	resp, err := p.client.Do(httpReq)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("sina status code=%d", resp.StatusCode)
	}

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return nil, err
	}
	text := strings.TrimSpace(string(body))
	if text == "" || text == "null" || text == "[]" {
		return nil, errors.New("sina series empty")
	}

	var rows []struct {
		Day    string `json:"day"`
		Open   string `json:"open"`
		High   string `json:"high"`
		Low    string `json:"low"`
		Close  string `json:"close"`
		Volume string `json:"volume"`
	}
	if err := json.Unmarshal(body, &rows); err != nil {
		return nil, err
	}
	if len(rows) == 0 {
		return nil, errors.New("sina series empty")
	}

	items := make([]dto.KLineData, 0, len(rows))
	for _, row := range rows {
		kline, parseErr := parseSinaKLine(row.Day, row.Open, row.Close, row.High, row.Low, row.Volume)
		if parseErr != nil {
			continue
		}
		items = append(items, kline)
	}
	if len(items) == 0 {
		return nil, errors.New("sina parse yielded empty series")
	}
	return items, nil
}

func parseSinaKLine(day string, open string, closePrice string, high string, low string, volume string) (dto.KLineData, error) {
	ts, err := parseKLineTime(day)
	if err != nil {
		return dto.KLineData{}, err
	}

	openValue, err := strconv.ParseFloat(open, 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	closeValue, err := strconv.ParseFloat(closePrice, 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	highValue, err := strconv.ParseFloat(high, 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	lowValue, err := strconv.ParseFloat(low, 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	volumeValue, err := strconv.ParseFloat(volume, 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	if highValue < lowValue {
		return dto.KLineData{}, errKLineMalformed
	}

	return dto.KLineData{
		Time:   ts,
		Open:   openValue,
		High:   highValue,
		Low:    lowValue,
		Close:  closeValue,
		Volume: volumeValue,
	}, nil
}

func resolveSecID(symbol string) (string, error) {
	normalized := strings.ToUpper(strings.TrimSpace(symbol))
	if normalized == "" {
		return "", ErrInvalidSymbol
	}

	parts := strings.Split(normalized, ".")
	code := parts[0]
	if len(code) != 6 {
		return "", ErrInvalidSymbol
	}
	for _, ch := range code {
		if ch < '0' || ch > '9' {
			return "", ErrInvalidSymbol
		}
	}

	marketPrefix := ""
	if len(parts) == 2 {
		switch parts[1] {
		case "SH":
			marketPrefix = "1"
		case "SZ", "BJ":
			marketPrefix = "0"
		default:
			return "", ErrInvalidSymbol
		}
	} else {
		switch code[0] {
		case '5', '6', '9':
			marketPrefix = "1"
		default:
			marketPrefix = "0"
		}
	}

	return marketPrefix + "." + code, nil
}

func resolveTencentSymbol(symbol string) (string, error) {
	normalized := strings.ToUpper(strings.TrimSpace(symbol))
	if normalized == "" {
		return "", ErrInvalidSymbol
	}

	parts := strings.Split(normalized, ".")
	code := parts[0]
	if len(code) != 6 {
		return "", ErrInvalidSymbol
	}

	if len(parts) == 2 {
		switch parts[1] {
		case "SH":
			return "sh" + code, nil
		case "SZ", "BJ":
			return "sz" + code, nil
		default:
			return "", ErrInvalidSymbol
		}
	}

	if code[0] == '6' || code[0] == '5' || code[0] == '9' {
		return "sh" + code, nil
	}
	return "sz" + code, nil
}

func resolveSinaSymbol(symbol string) (string, error) {
	return resolveTencentSymbol(symbol)
}

func normalizeUniverseSymbol(code string, market int) (symbol string, marketCode string, ok bool) {
	code = strings.TrimSpace(code)
	if len(code) != 6 {
		return "", "", false
	}
	for _, ch := range code {
		if ch < '0' || ch > '9' {
			return "", "", false
		}
	}

	switch market {
	case 1:
		return code + ".SH", "SH", true
	case 0:
		if strings.HasPrefix(code, "8") || strings.HasPrefix(code, "4") {
			return code + ".BJ", "BJ", true
		}
		return code + ".SZ", "SZ", true
	case 2:
		return code + ".BJ", "BJ", true
	default:
		if strings.HasPrefix(code, "6") || strings.HasPrefix(code, "5") || strings.HasPrefix(code, "9") {
			return code + ".SH", "SH", true
		}
		if strings.HasPrefix(code, "8") || strings.HasPrefix(code, "4") {
			return code + ".BJ", "BJ", true
		}
		return code + ".SZ", "SZ", true
	}
}

func isTradableAShare(code string, marketCode string, name string, latestPrice float64) bool {
	code = strings.TrimSpace(code)
	name = strings.ReplaceAll(strings.TrimSpace(name), " ", "")
	if len(code) != 6 || name == "" {
		return false
	}
	if latestPrice <= 0 {
		return false
	}
	if strings.Contains(name, "退") || strings.HasPrefix(strings.ToUpper(name), "PT") {
		return false
	}

	switch marketCode {
	case "SH":
		return strings.HasPrefix(code, "600") ||
			strings.HasPrefix(code, "601") ||
			strings.HasPrefix(code, "603") ||
			strings.HasPrefix(code, "605") ||
			strings.HasPrefix(code, "688") ||
			strings.HasPrefix(code, "689")
	case "SZ":
		return strings.HasPrefix(code, "000") ||
			strings.HasPrefix(code, "001") ||
			strings.HasPrefix(code, "002") ||
			strings.HasPrefix(code, "003") ||
			strings.HasPrefix(code, "300") ||
			strings.HasPrefix(code, "301")
	case "BJ":
		return strings.HasPrefix(code, "4") || strings.HasPrefix(code, "8")
	default:
		return false
	}
}

func marketSuffix(market int) (string, bool) {
	switch market {
	case 1:
		return "SH", true
	case 0, 2:
		return "SZ", true
	default:
		return "", false
	}
}

func parseEastMoneyKLine(line string) (dto.KLineData, error) {
	parts := strings.Split(line, ",")
	if len(parts) < 6 {
		return dto.KLineData{}, errKLineMalformed
	}

	ts, err := parseKLineTime(parts[0])
	if err != nil {
		return dto.KLineData{}, err
	}
	open, err := strconv.ParseFloat(parts[1], 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	closePrice, err := strconv.ParseFloat(parts[2], 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	high, err := strconv.ParseFloat(parts[3], 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	low, err := strconv.ParseFloat(parts[4], 64)
	if err != nil {
		return dto.KLineData{}, err
	}
	volume, err := strconv.ParseFloat(parts[5], 64)
	if err != nil {
		return dto.KLineData{}, err
	}

	if high < low {
		return dto.KLineData{}, errKLineMalformed
	}

	return dto.KLineData{Time: ts, Open: open, High: high, Low: low, Close: closePrice, Volume: volume}, nil
}

func parseTencentKLine(parts []any) (dto.KLineData, error) {
	if len(parts) < 6 {
		return dto.KLineData{}, errKLineMalformed
	}
	line := strings.Join([]string{
		fmt.Sprint(parts[0]),
		fmt.Sprint(parts[1]),
		fmt.Sprint(parts[2]),
		fmt.Sprint(parts[3]),
		fmt.Sprint(parts[4]),
		fmt.Sprint(parts[5]),
	}, ",")
	return parseEastMoneyKLine(line)
}

func selectTencentSeries(series struct {
	QFQDay [][]any `json:"qfqday"`
	Day    [][]any `json:"day"`
	M1     [][]any `json:"m1"`
	M5     [][]any `json:"m5"`
	M15    [][]any `json:"m15"`
	M30    [][]any `json:"m30"`
	M60    [][]any `json:"m60"`
}, interval string) [][]any {
	switch interval {
	case "m1":
		return series.M1
	case "m5":
		return series.M5
	case "m15":
		return series.M15
	case "m30":
		return series.M30
	case "m60":
		return series.M60
	default:
		if len(series.QFQDay) > 0 {
			return series.QFQDay
		}
		return series.Day
	}
}

func parseKLineTime(raw string) (int64, error) {
	shanghai, err := time.LoadLocation("Asia/Shanghai")
	if err != nil {
		shanghai = time.FixedZone("CST", 8*3600)
	}

	formats := []string{"2006-01-02", "2006-01-02 15:04", "2006-01-02 15:04:05"}
	for _, layout := range formats {
		t, parseErr := time.ParseInLocation(layout, raw, shanghai)
		if parseErr == nil {
			return t.Unix(), nil
		}
	}
	return 0, fmt.Errorf("unsupported kline time format: %s", raw)
}

func normalizeDateBound(value string, fallback string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return fallback
	}

	parsed, err := time.Parse("2006-01-02", value)
	if err != nil {
		return fallback
	}
	return parsed.Format("20060102")
}

func intervalToKLT(interval string) string {
	switch strings.ToLower(strings.TrimSpace(interval)) {
	case "1m":
		return "1"
	case "5m":
		return "5"
	case "15m":
		return "15"
	case "30m":
		return "30"
	case "1h":
		return "60"
	case "1w":
		return "102"
	case "1mo":
		return "103"
	default:
		return "101"
	}
}

func intervalToTencentInterval(interval string) string {
	switch strings.ToLower(strings.TrimSpace(interval)) {
	case "1m":
		return "m1"
	case "5m":
		return "m5"
	case "15m":
		return "m15"
	case "30m":
		return "m30"
	case "1h":
		return "m60"
	case "1w":
		return "week"
	case "1mo":
		return "month"
	default:
		return "day"
	}
}

func intervalToSinaScale(interval string) (string, bool) {
	switch strings.ToLower(strings.TrimSpace(interval)) {
	case "1m":
		return "1", true
	case "5m":
		return "5", true
	case "15m":
		return "15", true
	case "30m":
		return "30", true
	case "1h":
		return "60", true
	default:
		return "", false
	}
}

func isIntradayInterval(interval string) bool {
	switch strings.ToLower(strings.TrimSpace(interval)) {
	case "1m", "5m", "15m", "30m", "1h":
		return true
	default:
		return false
	}
}
