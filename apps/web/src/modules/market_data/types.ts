export type MarketInterval = "1mo" | "1w" | "1d" | "1h" | "30m" | "15m" | "5m" | "1m";

export type KLineData = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
};

export type MarketKLineResponse = {
  data: {
    symbol: string;
    interval: string;
    items: KLineData[];
  };
};

export type StockSymbol = {
  symbol: string;
  name: string;
  market: string;
  industry: string;
  latest_price: number;
  change_percent: number;
  market_cap: number;
};

export type SymbolListResponse = {
  data: {
    items: StockSymbol[];
    total: number;
  };
};

export type SectorInfo = {
  name: string;
  code: string;
  change_percent: number;
  stock_count: number;
  leader_symbol: string;
  leader_name: string;
};

export type SectorListResponse = {
  data: {
    items: SectorInfo[];
    total: number;
  };
};

export type MarketOverviewItem = {
  symbol: string;
  name: string;
  last_price: number;
  change_percent: number;
  change_amount: number;
  turnover: number;
};

export type MarketOverviewResponse = {
  data: {
    items: MarketOverviewItem[];
    total: number;
  };
};

export type MACDPoint = {
  time: number;
  dif: number;
  dea: number;
  hist: number;
};
