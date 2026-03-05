"use client";

/**
 * WatchlistPanel — a compact sidebar panel showing the user's watchlist.
 *
 * - Persisted to localStorage under key "qa_watchlist"
 * - Accepts an `onSelect` callback so the parent (MarketDashboard) can
 *   switch the displayed symbol without navigating.
 * - Shows the current price / change% fetched from the symbol universe prop.
 */

import { useEffect, useRef, useState } from "react";
import type { StockSymbol } from "@/modules/market_data/types";
import { formatChangePct, changeClass } from "@/lib/format";

const STORAGE_KEY = "qa_watchlist";

interface Props {
    /** Full symbol universe so we can look up live prices. */
    universe: StockSymbol[];
    /** Currently selected symbol (to highlight it). */
    selectedSymbol: string;
    /** Called when the user clicks a watchlist entry. */
    onSelect: (symbol: string) => void;
}

function loadWatchlist(): string[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) return JSON.parse(raw) as string[];
    } catch { /* ignore */ }
    return [];
}

function saveWatchlist(symbols: string[]): void {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(symbols));
}

export function WatchlistPanel({ universe, selectedSymbol, onSelect }: Props) {
    const [watchlist, setWatchlist] = useState<string[]>([]);
    const [input, setInput] = useState("");
    const inputRef = useRef<HTMLInputElement>(null);

    // Load from storage on mount (client-only).
    useEffect(() => {
        setWatchlist(loadWatchlist());
    }, []);

    const universeMap = new Map<string, StockSymbol>(universe.map((s) => [s.symbol, s]));

    function addSymbol(sym: string) {
        const normalized = sym.trim().toUpperCase();
        if (!normalized) return;
        setWatchlist((prev) => {
            if (prev.includes(normalized)) return prev;
            const next = [normalized, ...prev];
            saveWatchlist(next);
            return next;
        });
        setInput("");
    }

    function removeSymbol(sym: string) {
        setWatchlist((prev) => {
            const next = prev.filter((s) => s !== sym);
            saveWatchlist(next);
            return next;
        });
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") addSymbol(input);
    };

    return (
        <div
            className="glass-panel"
            style={{ padding: "14px 12px", minWidth: 180, display: "flex", flexDirection: "column", gap: 8 }}
        >
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 1, color: "var(--text-muted)", textTransform: "uppercase" }}>
                ⭐ 自选股
            </div>

            {/* Input row */}
            <div style={{ display: "flex", gap: 6 }}>
                <input
                    ref={inputRef}
                    className="glass-input"
                    placeholder="代码 Enter"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={handleKeyDown}
                    style={{ flex: 1, fontSize: 12, padding: "4px 8px" }}
                />
                <button
                    onClick={() => addSymbol(input)}
                    className="btn btn-primary"
                    style={{ fontSize: 12, padding: "4px 10px", flexShrink: 0 }}
                >
                    +
                </button>
            </div>

            {/* Watchlist entries */}
            <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                {watchlist.length === 0 && (
                    <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", padding: "8px 0" }}>
                        暂无自选股
                    </div>
                )}
                {watchlist.map((sym) => {
                    const info = universeMap.get(sym);
                    const isActive = sym === selectedSymbol;
                    return (
                        <div
                            key={sym}
                            onClick={() => onSelect(sym)}
                            style={{
                                display: "flex", justifyContent: "space-between", alignItems: "center",
                                padding: "6px 8px", borderRadius: 6, cursor: "pointer",
                                background: isActive ? "rgba(6,182,212,0.12)" : "transparent",
                                border: isActive ? "1px solid rgba(6,182,212,0.3)" : "1px solid transparent",
                                transition: "background 0.15s",
                            }}
                            onMouseOver={(e) => !isActive && ((e.currentTarget as HTMLDivElement).style.background = "rgba(255,255,255,0.05)")}
                            onMouseOut={(e) => !isActive && ((e.currentTarget as HTMLDivElement).style.background = "transparent")}
                        >
                            <div>
                                <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-primary)" }}>{sym}</div>
                                {info && (
                                    <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                                        {info.name.slice(0, 6)}
                                    </div>
                                )}
                            </div>
                            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 2 }}>
                                {info && (
                                    <>
                                        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-primary)" }}>
                                            {info.latest_price > 0 ? info.latest_price.toFixed(2) : "–"}
                                        </div>
                                        <div className={changeClass(info.change_percent)} style={{ fontSize: 11 }}>
                                            {formatChangePct(info.change_percent)}
                                        </div>
                                    </>
                                )}
                                <button
                                    onClick={(e) => { e.stopPropagation(); removeSymbol(sym); }}
                                    style={{
                                        background: "none", border: "none", color: "var(--text-muted)",
                                        cursor: "pointer", fontSize: 14, lineHeight: 1, padding: "0 2px",
                                    }}
                                    title="删除"
                                >
                                    ×
                                </button>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
