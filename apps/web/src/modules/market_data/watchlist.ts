const WATCHLIST_KEY = "qa_watchlist_v1";

function normalize(symbol: string): string {
  return symbol.trim().toUpperCase();
}

export function getWatchlist(): string[] {
  if (typeof window === "undefined") return [];
  const raw = localStorage.getItem(WATCHLIST_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as string[];
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => normalize(item)).filter(Boolean);
  } catch {
    return [];
  }
}

export function setWatchlist(symbols: string[]): void {
  if (typeof window === "undefined") return;
  const seen = new Set<string>();
  const clean = symbols.map((item) => normalize(item)).filter((item) => {
    if (!item || seen.has(item)) return false;
    seen.add(item);
    return true;
  });
  localStorage.setItem(WATCHLIST_KEY, JSON.stringify(clean));
}

export function addWatchSymbol(symbol: string): string[] {
  const normalized = normalize(symbol);
  if (!normalized) return getWatchlist();
  const current = getWatchlist();
  if (current.includes(normalized)) return current;
  const next = [...current, normalized];
  setWatchlist(next);
  return next;
}

export function removeWatchSymbol(symbol: string): string[] {
  const normalized = normalize(symbol);
  const next = getWatchlist().filter((item) => item !== normalized);
  setWatchlist(next);
  return next;
}

export function toggleWatchSymbol(symbol: string): string[] {
  const normalized = normalize(symbol);
  if (!normalized) return getWatchlist();
  const current = getWatchlist();
  if (current.includes(normalized)) {
    return removeWatchSymbol(normalized);
  }
  return addWatchSymbol(normalized);
}
