import type { KLineData, MarketInterval, MarketKLineResponse, MarketOverviewItem, MarketOverviewResponse, SectorInfo, SectorListResponse, StockSymbol, SymbolListResponse } from "./types";
import { API_BASE, fetchWithAuth } from "@/lib/fetch";

async function extractError(response: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const payload = await response.json() as { error?: string };
    if (payload.error) message = payload.error;
  } catch { }
  throw new Error(message);
}

export async function fetchKLines(symbol: string, interval: MarketInterval): Promise<KLineData[]> {
  const endpoint = `${API_BASE}/api/v1/market_data/klines?symbol=${encodeURIComponent(symbol)}&interval=${encodeURIComponent(interval)}`;
  const response = await fetchWithAuth(endpoint, { cache: "no-store" });

  if (!response.ok) {
    await extractError(response, `fetch klines failed with ${response.status}`);
  }

  const payload = (await response.json()) as MarketKLineResponse;
  return payload.data.items;
}

export async function fetchSymbols(keyword: string, limit = 200, industry = ""): Promise<StockSymbol[]> {
  let endpoint = `${API_BASE}/api/v1/market_data/symbols?keyword=${encodeURIComponent(keyword)}&limit=${limit}`;
  if (industry) {
    endpoint += `&industry=${encodeURIComponent(industry)}`;
  }
  const response = await fetchWithAuth(endpoint, { cache: "no-store" });

  if (!response.ok) {
    await extractError(response, `fetch symbols failed with ${response.status}`);
  }

  const payload = (await response.json()) as SymbolListResponse;
  return payload.data.items;
}

export async function fetchSectors(): Promise<SectorInfo[]> {
  const endpoint = `${API_BASE}/api/v1/market_data/sectors`;
  const response = await fetchWithAuth(endpoint, { cache: "no-store" });

  if (!response.ok) {
    await extractError(response, `fetch sectors failed with ${response.status}`);
  }

  const payload = (await response.json()) as SectorListResponse;
  return payload.data.items;
}

export async function fetchMarketOverview(): Promise<MarketOverviewItem[]> {
  const endpoint = `${API_BASE}/api/v1/market_data/overview`;
  const response = await fetchWithAuth(endpoint, { cache: "no-store" });

  if (!response.ok) {
    await extractError(response, `fetch market overview failed with ${response.status}`);
  }

  const payload = (await response.json()) as MarketOverviewResponse;
  return payload.data.items;
}
