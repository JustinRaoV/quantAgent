import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { fetchSymbols } from "@/modules/market_data/api";
import type { StockSymbol } from "@/modules/market_data/types";

// A simple useDebounce hook
function useDebounce<T>(value: T, delay: number): T {
    const [debouncedValue, setDebouncedValue] = useState<T>(value);
    useEffect(() => {
        const handler = setTimeout(() => {
            setDebouncedValue(value);
        }, delay);
        return () => clearTimeout(handler);
    }, [value, delay]);
    return debouncedValue;
}

export function GlobalSearch() {
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<StockSymbol[]>([]);
    const [isFocused, setIsFocused] = useState(false);
    const [loading, setLoading] = useState(false);

    const debouncedQuery = useDebounce(query, 300);
    const containerRef = useRef<HTMLDivElement>(null);
    const router = useRouter();

    useEffect(() => {
        let active = true;
        if (!debouncedQuery.trim()) {
            setResults([]);
            return;
        }

        setLoading(true);
        fetchSymbols(debouncedQuery.trim(), 5)
            .then(data => {
                if (active) setResults(data || []);
            })
            .catch(err => console.error("Search error:", err))
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => { active = false; };
    }, [debouncedQuery]);

    // Handle clicking outside to close the dropdown
    useEffect(() => {
        function handleClickOutside(event: MouseEvent) {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setIsFocused(false);
            }
        }
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, []);

    const handleSelect = (symbol: string) => {
        setQuery("");
        setIsFocused(false);
        router.push(`/market/${symbol}?interval=1d`);
    };

    return (
        <div ref={containerRef} style={{ position: "relative", width: "100%", zIndex: 50 }}>
            <div style={{ position: "relative" }}>
                <span style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", opacity: 0.5, fontSize: 14 }}>
                    🔍
                </span>
                <input
                    type="text"
                    placeholder="搜索股票代码 / 名称..."
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    onFocus={() => setIsFocused(true)}
                    style={{
                        width: "100%",
                        padding: "10px 12px 10px 36px",
                        background: "rgba(255,255,255,0.05)",
                        border: "1px solid var(--border-primary)",
                        borderRadius: "var(--radius-md)",
                        color: "var(--text-primary)",
                        fontSize: 13,
                        outline: "none",
                        transition: "all 0.2s ease"
                    }}
                />
            </div>

            {isFocused && (query.trim() || results.length > 0) && (
                <div style={{
                    position: "absolute",
                    top: "100%",
                    left: 0,
                    right: 0,
                    marginTop: 8,
                    background: "var(--bg-card)",
                    border: "1px solid var(--border-primary)",
                    borderRadius: "var(--radius-md)",
                    boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
                    overflow: "hidden"
                }}>
                    {loading && (
                        <div style={{ padding: 12, textAlign: "center", fontSize: 12, color: "var(--text-muted)" }}>
                            搜索中...
                        </div>
                    )}

                    {!loading && results.length === 0 && query.trim() && (
                        <div style={{ padding: 12, textAlign: "center", fontSize: 12, color: "var(--text-muted)" }}>
                            未找到结果
                        </div>
                    )}

                    {!loading && results.length > 0 && (
                        <div style={{ display: "flex", flexDirection: "column" }}>
                            {results.map(r => (
                                <button
                                    key={r.symbol}
                                    onClick={() => handleSelect(r.symbol)}
                                    style={{
                                        display: "flex",
                                        justifyContent: "space-between",
                                        alignItems: "center",
                                        padding: "10px 12px",
                                        background: "transparent",
                                        border: "none",
                                        borderBottom: "1px solid var(--border-primary)",
                                        color: "var(--text-primary)",
                                        textAlign: "left",
                                        cursor: "pointer",
                                        transition: "background 0.2s"
                                    }}
                                    onMouseEnter={(e) => e.currentTarget.style.background = "rgba(255,255,255,0.05)"}
                                    onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}
                                >
                                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                                        <span style={{ fontWeight: 600, fontSize: 14 }}>{r.name}</span>
                                        <span style={{ fontSize: 12, color: "var(--text-secondary)" }}>{r.symbol}</span>
                                    </div>
                                    <span style={{ fontSize: 11, color: "var(--text-muted)", background: "rgba(255,255,255,0.05)", padding: "2px 6px", borderRadius: 4 }}>
                                        {r.industry || "—"}
                                    </span>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
