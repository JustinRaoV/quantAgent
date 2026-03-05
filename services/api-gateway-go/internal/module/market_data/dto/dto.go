package dto

// KLineData is the canonical market data candle schema.
type KLineData struct {
	Time   int64   `json:"time"`
	Open   float64 `json:"open"`
	High   float64 `json:"high"`
	Low    float64 `json:"low"`
	Close  float64 `json:"close"`
	Volume float64 `json:"volume"`
}

type GetKLinesRequest struct {
	Symbol   string
	Interval string
	Start    string
	End      string
}

type GetKLinesResponse struct {
	Symbol   string      `json:"symbol"`
	Interval string      `json:"interval"`
	Items    []KLineData `json:"items"`
}

type StockSymbol struct {
	Symbol        string  `json:"symbol"`
	Name          string  `json:"name"`
	Market        string  `json:"market"`
	Industry      string  `json:"industry"`
	LatestPrice   float64 `json:"latest_price"`
	ChangePercent float64 `json:"change_percent"`
	MarketCap     float64 `json:"market_cap"`
}

type ListSymbolsRequest struct {
	Keyword  string
	Limit    int
	Industry string
}

type ListSymbolsResponse struct {
	Items []StockSymbol `json:"items"`
	Total int           `json:"total"`
}

type SectorInfo struct {
	Name          string  `json:"name"`
	Code          string  `json:"code"`
	ChangePercent float64 `json:"change_percent"`
	StockCount    int     `json:"stock_count"`
	LeaderSymbol  string  `json:"leader_symbol"`
	LeaderName    string  `json:"leader_name"`
}

type ListSectorsResponse struct {
	Items []SectorInfo `json:"items"`
	Total int          `json:"total"`
}

type MarketIndexOverview struct {
	Symbol        string  `json:"symbol"`
	Name          string  `json:"name"`
	LastPrice     float64 `json:"last_price"`
	ChangePercent float64 `json:"change_percent"`
	ChangeAmount  float64 `json:"change_amount"`
	Turnover      float64 `json:"turnover"`
}

type MarketOverviewResponse struct {
	Items []MarketIndexOverview `json:"items"`
	Total int                   `json:"total"`
}
