const WS_BASE = process.env.NEXT_PUBLIC_WS_BASE ?? "ws://localhost:8080";

export function createMarketDataSocket(symbol: string): WebSocket {
  return new WebSocket(`${WS_BASE}/ws/market_data?symbol=${encodeURIComponent(symbol)}`);
}
