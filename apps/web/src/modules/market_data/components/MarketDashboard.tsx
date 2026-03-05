"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { fetchKLines, fetchSymbols } from "../api";
import type { KLineData, MACDPoint, MarketInterval, StockSymbol } from "../types";
import { KLineChart } from "./KLineChart";
import { MACDChart } from "./MACDChart";
import { WatchlistPanel } from "./WatchlistPanel";
import { getWatchlist, toggleWatchSymbol } from "../watchlist";
import { ErrorBanner, friendlyError } from "@/components/ErrorBanner";
import { formatVolume, formatChangePct, changeClass } from "@/lib/format";

type Props = {
  symbol: string;
  initialInterval: MarketInterval;
};

const INTERVALS: MarketInterval[] = ["1mo", "1w", "1d", "1h", "30m", "15m", "5m", "1m"];
const INTERVAL_LABELS: Record<MarketInterval, string> = {
  "1m": "1分钟",
  "5m": "5分钟",
  "15m": "15分钟",
  "30m": "30分钟",
  "1h": "1小时",
  "1d": "日K",
  "1w": "周K",
  "1mo": "月K"
};
const UNIVERSE_FETCH_LIMIT = 12000;
const CHART_WINDOW_OPTIONS = [
  { label: "近120根", value: 120 },
  { label: "近240根", value: 240 },
  { label: "近480根", value: 480 },
  { label: "近960根", value: 960 },
  { label: "全部", value: 0 }
] as const;

function calcSMA(data: KLineData[], window: number): Array<number | null> {
  const out: Array<number | null> = new Array(data.length).fill(null);
  if (window <= 0 || data.length < window) return out;
  let sum = 0;
  for (let i = 0; i < data.length; i += 1) {
    sum += data[i].close;
    if (i >= window) sum -= data[i - window].close;
    if (i >= window - 1) out[i] = sum / window;
  }
  return out;
}

function calcEMA(values: number[], period: number): number[] {
  if (values.length === 0) return [];
  const factor = 2 / (period + 1);
  const out = [values[0]];
  for (let i = 1; i < values.length; i += 1) {
    out.push((values[i] - out[i - 1]) * factor + out[i - 1]);
  }
  return out;
}

function calcMACD(data: KLineData[]): MACDPoint[] {
  const closes = data.map((item) => item.close);
  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  const dif = ema12.map((value, index) => value - ema26[index]);
  const dea = calcEMA(dif, 9);
  return data.map((item, index) => ({
    time: item.time,
    dif: dif[index],
    dea: dea[index],
    hist: (dif[index] - dea[index]) * 2
  }));
}

function formatMA(v: number | null): string {
  if (v === null || Number.isNaN(v)) return "-";
  return v.toFixed(2);
}

export function MarketDashboard({ symbol, initialInterval }: Props) {
  const router = useRouter();

  const [selectedSymbol, setSelectedSymbol] = useState(symbol);
  const [symbolInput, setSymbolInput] = useState(symbol);
  const [interval, setSelectedInterval] = useState<MarketInterval>(initialInterval);

  const [symbolsLoading, setSymbolsLoading] = useState(true);
  const [symbolsError, setSymbolsError] = useState("");
  const [symbolUniverse, setSymbolUniverse] = useState<StockSymbol[]>([]);
  const [watchlist, setWatchlist] = useState<string[]>([]);

  const [items, setItems] = useState<KLineData[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [refreshIndex, setRefreshIndex] = useState(0);

  const [showMA5, setShowMA5] = useState(true);
  const [showMA10, setShowMA10] = useState(true);
  const [showMA20, setShowMA20] = useState(true);
  const [showMA60, setShowMA60] = useState(false);
  const [indicatorGuideLinesVisible, setIndicatorGuideLinesVisible] = useState(false);
  const [crosshairGuideLinesVisible, setCrosshairGuideLinesVisible] = useState(false);
  const [gridLinesVisible, setGridLinesVisible] = useState(false);
  const [visibleBars, setVisibleBars] = useState<number>(240);

  const onNavigate = (nextSymbol: string, nextInterval: MarketInterval): void => {
    router.push(`/market/${encodeURIComponent(nextSymbol)}?interval=${nextInterval}`);
  };

  useEffect(() => {
    setSelectedSymbol(symbol);
    setSymbolInput(symbol);
  }, [symbol]);

  useEffect(() => {
    setWatchlist(getWatchlist());
    const handler = (): void => setWatchlist(getWatchlist());
    window.addEventListener("storage", handler);
    return () => window.removeEventListener("storage", handler);
  }, []);

  useEffect(() => {
    let active = true;
    setSymbolsLoading(true);
    fetchSymbols("", UNIVERSE_FETCH_LIMIT)
      .then((next) => active && setSymbolUniverse(next))
      .catch((err: unknown) => active && setSymbolsError(err instanceof Error ? err.message : "load symbols failed"))
      .finally(() => active && setSymbolsLoading(false));
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    fetchKLines(selectedSymbol, interval)
      .then((next) => active && setItems(next))
      .catch((err: unknown) => active && setError(err instanceof Error ? err.message : "unknown error"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [selectedSymbol, interval, refreshIndex]);

  useEffect(() => {
    if (!autoRefresh) return;
    const timer = setInterval(() => setRefreshIndex((v) => v + 1), 15000);
    return () => clearInterval(timer);
  }, [autoRefresh]);

  const tradableUniverse = useMemo(() => symbolUniverse.filter((item) => item.latest_price > 0), [symbolUniverse]);

  const tradableItems = useMemo(
    () => items.filter((item) => item.open > 0 && item.high > 0 && item.low > 0 && item.close > 0),
    [items]
  );

  const windowStart = useMemo(() => {
    if (visibleBars <= 0) return 0;
    return Math.max(0, tradableItems.length - visibleBars);
  }, [tradableItems.length, visibleBars]);

  const displayItems = useMemo(() => tradableItems.slice(windowStart), [tradableItems, windowStart]);

  const ma5Full = useMemo(() => showMA5 ? calcSMA(tradableItems, 5) : [], [tradableItems, showMA5]);
  const ma10Full = useMemo(() => showMA10 ? calcSMA(tradableItems, 10) : [], [tradableItems, showMA10]);
  const ma20Full = useMemo(() => showMA20 ? calcSMA(tradableItems, 20) : [], [tradableItems, showMA20]);
  const ma60Full = useMemo(() => showMA60 ? calcSMA(tradableItems, 60) : [], [tradableItems, showMA60]);

  const ma5 = useMemo(() => ma5Full.slice(windowStart), [ma5Full, windowStart]);
  const ma10 = useMemo(() => ma10Full.slice(windowStart), [ma10Full, windowStart]);
  const ma20 = useMemo(() => ma20Full.slice(windowStart), [ma20Full, windowStart]);
  const ma60 = useMemo(() => ma60Full.slice(windowStart), [ma60Full, windowStart]);
  const macd = useMemo(() => calcMACD(displayItems), [displayItems]);

  const latest = useMemo(() => tradableItems[tradableItems.length - 1], [tradableItems]);
  const previous = useMemo(() => (tradableItems.length > 1 ? tradableItems[tradableItems.length - 2] : null), [tradableItems]);
  const latestMACD = useMemo(() => macd[macd.length - 1], [macd]);

  const latestMA5 = useMemo(() => ma5Full[ma5Full.length - 1] ?? null, [ma5Full]);
  const latestMA10 = useMemo(() => ma10Full[ma10Full.length - 1] ?? null, [ma10Full]);
  const latestMA20 = useMemo(() => ma20Full[ma20Full.length - 1] ?? null, [ma20Full]);
  const latestMA60 = useMemo(() => ma60Full[ma60Full.length - 1] ?? null, [ma60Full]);

  const dayChangePct = useMemo(() => {
    if (!latest || !previous || previous.close === 0) return 0;
    return ((latest.close - previous.close) / previous.close) * 100;
  }, [latest, previous]);

  const selectedInfo = useMemo(
    () => tradableUniverse.find((item) => item.symbol === selectedSymbol) || symbolUniverse.find((item) => item.symbol === selectedSymbol),
    [selectedSymbol, tradableUniverse, symbolUniverse]
  );

  const visibleSymbols = useMemo(() => {
    if (symbolUniverse.length === 0) return [];
    const keyword = symbolInput.trim().toUpperCase();
    if (keyword === "") return tradableUniverse.slice(0, 300);
    return tradableUniverse
      .filter((item) => item.symbol.includes(keyword) || item.name.replace(/\s+/g, "").toUpperCase().includes(keyword))
      .slice(0, 400);
  }, [symbolInput, symbolUniverse, tradableUniverse]);

  const watchSymbols = useMemo(
    () => watchlist.map((code) => tradableUniverse.find((item) => item.symbol === code)).filter(Boolean) as StockSymbol[],
    [watchlist, tradableUniverse]
  );

  const isInWatchlist = useMemo(() => watchlist.includes(selectedSymbol), [watchlist, selectedSymbol]);

  const applySymbol = (): void => {
    const normalized = symbolInput.trim().toUpperCase();
    if (!normalized) return;
    setSelectedSymbol(normalized);
    onNavigate(normalized, interval);
  };

  const toggleCurrentWatch = (): void => {
    const next = toggleWatchSymbol(selectedSymbol);
    setWatchlist(next);
  };

  const pickFromWatchlist = (nextSymbol: string): void => {
    setSelectedSymbol(nextSymbol);
    setSymbolInput(nextSymbol);
    onNavigate(nextSymbol, interval);
  };

  return (
    <div className="animate-fade-in" style={{ display: "grid", gap: 16 }}>
      <section className="glass-panel" style={{ padding: "16px 20px", width: "100%", marginBottom: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
          <div style={{ display: "flex", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
            <span style={{ fontSize: 24, fontWeight: 800, letterSpacing: -0.5, color: "#fff" }}>{selectedSymbol}</span>
            <span style={{ fontSize: 16, color: "var(--accent-cyan)", fontWeight: 600 }}>
              {selectedInfo?.name || "Loading..."}
            </span>
            {selectedInfo?.industry && (
              <span className="tag" style={{ background: "rgba(59,130,246,0.15)", color: "var(--accent-blue)", border: "1px solid rgba(59,130,246,0.3)" }}>
                {selectedInfo.industry}
              </span>
            )}
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginLeft: 8 }}>
              {symbolsLoading ? "Loading Universe..." : `Tradable A-share: ${tradableUniverse.length} / Raw: ${symbolUniverse.length}`}
            </div>
          </div>

          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <input
              list="qa-market-symbols"
              value={symbolInput}
              onChange={(e) => setSymbolInput(e.target.value)}
              placeholder="Code / Name"
              className="glass-input"
              style={{ padding: "8px 12px", width: 170, fontSize: 14 }}
            />
            <datalist id="qa-market-symbols">
              {visibleSymbols.map((item) => (
                <option key={item.symbol} value={item.symbol}>{item.symbol} {item.name}</option>
              ))}
            </datalist>

            <select
              value={interval}
              onChange={(e) => {
                const next = e.target.value as MarketInterval;
                setSelectedInterval(next);
                onNavigate(selectedSymbol, next);
              }}
              className="glass-input"
              style={{ padding: "8px 12px", width: 100, fontSize: 14 }}
            >
              {INTERVALS.map((value) => (
                <option key={value} value={value}>{INTERVAL_LABELS[value]}</option>
              ))}
            </select>

            <button type="button" onClick={applySymbol} className="glass-btn" style={{ padding: "8px 16px", fontSize: 14, width: "auto" }}>
              Search
            </button>
            <button
              type="button"
              onClick={toggleCurrentWatch}
              className="glass-btn"
              style={{ padding: "8px 14px", fontSize: 13, width: "auto", background: isInWatchlist ? "rgba(20,184,166,0.2)" : "rgba(255,255,255,0.05)" }}
            >
              {isInWatchlist ? "★ 已自选" : "☆ 加入自选"}
            </button>
            <button type="button" onClick={() => setRefreshIndex((v) => v + 1)} className="glass-btn" style={{ padding: "8px 16px", fontSize: 14, width: "auto", background: "rgba(255,255,255,0.05)" }}>
              ↻
            </button>
          </div>
        </div>

        {watchSymbols.length > 0 && (
          <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>自选:</span>
            {watchSymbols.map((item) => (
              <button
                key={item.symbol}
                type="button"
                className="tag"
                style={{ border: "1px solid var(--border-primary)", cursor: "pointer", background: selectedSymbol === item.symbol ? "rgba(59,130,246,0.2)" : "transparent" }}
                onClick={() => pickFromWatchlist(item.symbol)}
              >
                {item.symbol} {item.name}
              </button>
            ))}
          </div>
        )}
      </section>

      {symbolsError && (
        <ErrorBanner
          message={friendlyError(symbolsError)}
          detail={symbolsError}
          onRetry={() => window.location.reload()}
        />
      )}

      {latest && (
        <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 10 }}>
          {[
            { label: "最新价", value: latest.close.toFixed(2), cls: "" },
            { label: "涨跌幅", value: formatChangePct(dayChangePct), cls: changeClass(dayChangePct) },
            { label: "最高价", value: latest.high.toFixed(2), cls: "" },
            { label: "最低价", value: latest.low.toFixed(2), cls: "" },
            { label: "成交量", value: formatVolume(latest.volume), cls: "" },
            { label: "MACD", value: latestMACD ? `${latestMACD.dif.toFixed(2)}/${latestMACD.dea.toFixed(2)}` : "–", cls: "" },
            { label: "MA5", value: formatMA(latestMA5), cls: "" },
            { label: "MA10", value: formatMA(latestMA10), cls: "" },
            { label: "MA20", value: formatMA(latestMA20), cls: "" },
            { label: "MA60", value: formatMA(latestMA60), cls: "" },
          ].map((card) => (
            <div key={card.label} className="glass-panel" style={{ padding: "12px 16px", width: "auto" }}>
              <div style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 600, letterSpacing: 0.5 }}>{card.label}</div>
              <div className={card.cls} style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{card.value}</div>
            </div>
          ))}
        </section>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", color: "var(--text-muted)" }}>
          <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} />
          Auto-refresh (15s)
        </label>
        {loading && <span className="animate-pulse" style={{ color: "var(--accent-blue)" }}>Live syncing...</span>}
        {error && <span style={{ color: "var(--accent-red)" }}>{error}</span>}
      </div>

      {!loading && !error && displayItems.length > 0 && (
        <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
          {/* Charts column */}
          <div style={{ flex: 1, display: "grid", gap: 16, minWidth: 0 }}>
            <div className="glass-panel" style={{ padding: 16, width: "auto" }}>
              <div style={{ display: "flex", gap: 16, marginBottom: 16, fontSize: 12, fontWeight: 600, color: "var(--text-secondary)", flexWrap: "wrap" }}>
                <label style={{ cursor: "pointer" }}><input type="checkbox" checked={showMA5} onChange={(e) => setShowMA5(e.target.checked)} /> MA5</label>
                <label style={{ cursor: "pointer" }}><input type="checkbox" checked={showMA10} onChange={(e) => setShowMA10(e.target.checked)} /> MA10</label>
                <label style={{ cursor: "pointer" }}><input type="checkbox" checked={showMA20} onChange={(e) => setShowMA20(e.target.checked)} /> MA20</label>
                <label style={{ cursor: "pointer" }}><input type="checkbox" checked={showMA60} onChange={(e) => setShowMA60(e.target.checked)} /> MA60</label>
                <label style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={indicatorGuideLinesVisible}
                    onChange={(e) => setIndicatorGuideLinesVisible(e.target.checked)}
                  /> 指标虚线
                </label>
                <label style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={crosshairGuideLinesVisible}
                    onChange={(e) => setCrosshairGuideLinesVisible(e.target.checked)}
                  /> 光标虚线
                </label>
                <label style={{ cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={gridLinesVisible}
                    onChange={(e) => setGridLinesVisible(e.target.checked)}
                  /> 网格线
                </label>
                <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                  显示窗口
                  <select
                    value={visibleBars}
                    onChange={(e) => setVisibleBars(Number(e.target.value))}
                    className="glass-input"
                    style={{ padding: "4px 8px", fontSize: 12, width: 110 }}
                  >
                    {CHART_WINDOW_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div style={{ height: 420 }}>
                <KLineChart
                  height={420}
                  data={displayItems}
                  ma5={showMA5 ? ma5 : []}
                  ma10={showMA10 ? ma10 : []}
                  ma20={showMA20 ? ma20 : []}
                  ma60={showMA60 ? ma60 : []}
                  indicatorGuideLinesVisible={indicatorGuideLinesVisible}
                  crosshairGuideLinesVisible={crosshairGuideLinesVisible}
                  gridLinesVisible={gridLinesVisible}
                />
              </div>
            </div>
            <div className="glass-panel" style={{ padding: 16, width: "auto" }}>
              <div style={{ height: 220 }}>
                <MACDChart points={macd} />
              </div>
            </div>
          </div>

          {/* Watchlist sidebar */}
          <div style={{ flexShrink: 0, width: 190 }}>
            <WatchlistPanel
              universe={tradableUniverse}
              selectedSymbol={selectedSymbol}
              onSelect={(sym) => {
                setSelectedSymbol(sym);
                setSymbolInput(sym);
                onNavigate(sym, interval);
              }}
            />
          </div>
        </div>
      )}

      {!loading && !error && displayItems.length === 0 && (
        <div style={{ color: "var(--text-muted)" }}>
          当前标的缺少可交易K线数据，请切换股票或周期。
        </div>
      )}
    </div>
  );
}
