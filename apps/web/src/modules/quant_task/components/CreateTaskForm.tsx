"use client";

/**
 * CreateTaskForm — 回测任务创建表单
 *
 * 从 TaskProgressPanel 中抽取的独立组件，
 * 负责策略选择、参数配置、股票筛选和任务提交。
 */

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { fetchSymbols } from "@/modules/market_data/api";
import type { StockSymbol } from "@/modules/market_data/types";
import { getWatchlist, setWatchlist } from "@/modules/market_data/watchlist";
import { createQuantTask, fetchPresetStrategies } from "../api";
import type { PresetStrategy } from "../types";
import { Tooltip } from "@/components/Tooltip";

const intervals = ["1d", "1h", "30m", "15m", "5m", "1m"] as const;
const SYMBOL_FETCH_LIMIT = 12000;

const categoryIcons: Record<string, string> = {
    "趋势跟踪": "📈",
    "震荡反转": "🔄",
    "突破策略": "💥",
};

function normalizeSymbol(raw: string): string {
    return raw.trim().toUpperCase();
}

function formatInteger(value: number): string {
    if (!Number.isFinite(value)) return "0";
    const integer = Math.round(value).toString();
    return integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

export function CreateTaskForm() {
    const router = useRouter();
    const [screenerMode, setScreenerMode] = useState(false);
    const [batchMode, setBatchMode] = useState(false);

    const [strategyText, setStrategyText] = useState("5日均线上穿20日均线买入，下穿卖出");
    const [selectedPreset, setSelectedPreset] = useState<string>("ma_crossover");
    const [presets, setPresets] = useState<PresetStrategy[]>([]);
    const [strategyParams, setStrategyParams] = useState<Record<string, any>>({});

    const [symbolInput, setSymbolInput] = useState("600519.SH");
    const [interval, setSelectedInterval] = useState<(typeof intervals)[number]>("1d");
    const [startDate, setStartDate] = useState("2024-01-01");
    const [endDate, setEndDate] = useState("");
    const [initialCash, setInitialCash] = useState(1_000_000);
    const [commissionRate, setCommissionRate] = useState(0.0003);
    const [slippageBP, setSlippageBP] = useState(2);
    const [takeProfitPct, setTakeProfitPct] = useState(0);
    const [stopLossPct, setStopLossPct] = useState(0);
    const [maxPositionPct, setMaxPositionPct] = useState(0);

    const [symbolUniverse, setSymbolUniverse] = useState<StockSymbol[]>([]);
    const [symbolsLoading, setSymbolsLoading] = useState(true);
    const [watchlist, setWatchlistState] = useState<string[]>([]);
    const [selectedSymbols, setSelectedSymbols] = useState<string[]>([]);

    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");

    // ---------- Effects ----------

    useEffect(() => {
        if (!endDate) setEndDate(new Date().toISOString().slice(0, 10));
    }, [endDate]);

    useEffect(() => {
        let active = true;
        setSymbolsLoading(true);
        Promise.all([fetchSymbols("", SYMBOL_FETCH_LIMIT), fetchPresetStrategies()])
            .then(([items, presetItems]) => {
                if (!active) return;
                setSymbolUniverse(items);
                if (presetItems.length > 0) {
                    setPresets(presetItems);
                    const defaultPreset = presetItems.find((p) => p.id === "ma_crossover");
                    if (defaultPreset?.parameters) setStrategyParams(defaultPreset.parameters);
                }
            })
            .catch(() => { })
            .finally(() => active && setSymbolsLoading(false));
        const watch = getWatchlist();
        if (active) setWatchlistState(watch);
        return () => { active = false; };
    }, []);

    // Auto-load from template (sessionStorage, set by templates page)
    useEffect(() => {
        try {
            const raw = sessionStorage.getItem("template_preset");
            if (!raw) return;
            sessionStorage.removeItem("template_preset");
            const tmpl = JSON.parse(raw) as {
                preset_id?: string; strategy_text?: string;
                symbols?: string[]; interval?: string;
                params?: Record<string, unknown>;
            };
            if (tmpl.preset_id) setSelectedPreset(tmpl.preset_id);
            if (tmpl.strategy_text) setStrategyText(tmpl.strategy_text);
            if (tmpl.symbols?.length) {
                setSelectedSymbols(tmpl.symbols);
                if (tmpl.symbols.length > 1) setBatchMode(true);
                else setSymbolInput(tmpl.symbols[0]);
            }
            if (tmpl.interval) setSelectedInterval(tmpl.interval as (typeof intervals)[number]);
            if (tmpl.params && Object.keys(tmpl.params).length > 0) setStrategyParams(tmpl.params as Record<string, any>);
        } catch { /* ignore */ }
    }, []);

    // ---------- Memos ----------

    const tradableUniverse = useMemo(
        () => symbolUniverse.filter((item) => item.latest_price > 0),
        [symbolUniverse]
    );

    const visibleSymbols = useMemo(() => {
        if (tradableUniverse.length === 0) return [];
        const keyword = symbolInput.trim().toUpperCase();
        if (keyword === "") return tradableUniverse.slice(0, 300);
        return tradableUniverse
            .filter((item) => item.symbol.includes(keyword) || item.name.replace(/\s+/g, "").toUpperCase().includes(keyword))
            .slice(0, 500);
    }, [symbolInput, tradableUniverse]);

    const selectedWatchSymbols = useMemo(
        () => watchlist.map((code) => tradableUniverse.find((item) => item.symbol === code)).filter(Boolean) as StockSymbol[],
        [watchlist, tradableUniverse]
    );

    const selectedBasketSymbols = useMemo(
        () => selectedSymbols.map((code) => tradableUniverse.find((item) => item.symbol === code) ?? { symbol: code, name: code, market: "", industry: "", latest_price: 0, change_percent: 0, market_cap: 0 }),
        [selectedSymbols, tradableUniverse]
    );

    // ---------- Actions ----------

    const addCurrentToBatch = (): void => {
        const normalized = normalizeSymbol(symbolInput);
        if (!normalized) return;
        setSelectedSymbols((prev) => prev.includes(normalized) ? prev : [...prev, normalized]);
    };

    const removeBatchSymbol = (symbol: string): void => {
        setSelectedSymbols((prev) => prev.filter((item) => item !== symbol));
    };

    const addCurrentToWatchlist = (): void => {
        const normalized = normalizeSymbol(symbolInput);
        if (!normalized) return;
        const next = [...watchlist];
        if (!next.includes(normalized)) next.push(normalized);
        setWatchlist(next);
        setWatchlistState(next);
    };

    const applyWatchlistToBatch = (): void => {
        setSelectedSymbols(watchlist);
    };

    const onSubmit = async (): Promise<void> => {
        const normalizedSymbol = normalizeSymbol(symbolInput);
        if (!normalizedSymbol && !screenerMode && !batchMode) { setError("请输入股票代码"); return; }
        setError(""); setSubmitting(true);
        const symbols = screenerMode ? [] : batchMode ? selectedSymbols : [normalizedSymbol];
        const effectiveEndDate = endDate || new Date().toISOString().slice(0, 10);
        try {
            const created = await createQuantTask({
                strategy_text: strategyText,
                preset_id: selectedPreset,
                symbols,
                timeframe: { start: startDate, end: effectiveEndDate, interval },
                backtest_params: {
                    initial_cash: initialCash,
                    commission_rate: commissionRate,
                    slippage_bp: slippageBP,
                    take_profit_pct: takeProfitPct,
                    stop_loss_pct: stopLossPct,
                    max_position_pct: maxPositionPct,
                },
                screener_mode: screenerMode,
                batch_mode: batchMode,
                natural_language_rule: strategyText,
                params: Object.keys(strategyParams).length > 0
                    ? Object.fromEntries(
                        Object.entries(strategyParams).map(([k, v]) => [
                            k,
                            typeof v === "object" && v !== null && "value" in v ? (v as any).value : v
                        ])
                    )
                    : undefined
            });
            router.push(`/quant/tasks/${created.task_id}`);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : "unknown error");
        } finally {
            setSubmitting(false);
        }
    };

    // ---------- Render ----------

    return (
        <div className="animate-fade-in" style={{ display: "grid", gap: 16 }}>
            <section className="card" style={{ background: "linear-gradient(135deg, #0d2818 0%, #1a3a2a 50%, #0d2818 100%)" }}>
                <div style={{ fontSize: 11, opacity: 0.7, textTransform: "uppercase", letterSpacing: 2 }}>AI Quant Engine</div>
                <h2 style={{ marginTop: 8, fontSize: 26, fontWeight: 800 }}>创建回测任务</h2>
                <p style={{ marginTop: 6, color: "var(--text-secondary)" }}>
                    股票池已{symbolsLoading ? "加载中" : `加载 ${formatInteger(tradableUniverse.length)} 只可交易A股`}，支持代码/名称检索
                </p>
            </section>

            {presets.length > 0 && (
                <section>
                    <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 8 }}>🎯 预设策略</h3>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
                        {presets.map((p) => (
                            <div
                                key={p.id}
                                className="card"
                                style={{
                                    cursor: "pointer", padding: "14px 16px",
                                    border: selectedPreset === p.id ? "2px solid var(--accent-teal)" : "1px solid var(--border-primary)",
                                    transition: "border-color 0.15s, box-shadow 0.15s",
                                    boxShadow: selectedPreset === p.id ? "0 0 12px rgba(20,184,166,0.15)" : "none",
                                }}
                                onClick={() => { setSelectedPreset(p.id); setStrategyText(p.description); if (p.parameters) setStrategyParams(p.parameters); else setStrategyParams({}); }}
                            >
                                <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                                    <span style={{ fontSize: 16 }}>{categoryIcons[p.category] ?? "📊"}</span>
                                    <span className="tag" style={{ fontSize: 10, opacity: 0.8 }}>{p.category}</span>
                                </div>
                                <h4 style={{ marginTop: 10, fontSize: 15, fontWeight: 700 }}>{p.name}</h4>
                                <p style={{ marginTop: 6, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>{p.description}</p>
                            </div>
                        ))}
                    </div>
                </section>
            )}

            <section className="card" style={{ display: "grid", gap: 14 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700 }}>📝 参数配置</h3>
                    <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
                        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 14, fontWeight: 600, color: "var(--accent-teal)" }}>
                            <span>批量回测</span>
                            <input type="checkbox" checked={batchMode} onChange={(e) => { const checked = e.target.checked; setBatchMode(checked); if (checked) setScreenerMode(false); }} />
                        </label>
                        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 14, fontWeight: 600, color: "var(--accent-teal)" }}>
                            <span>全市场筛选 (Screener)</span>
                            <input type="checkbox" checked={screenerMode} onChange={(e) => { const checked = e.target.checked; setScreenerMode(checked); if (checked) setBatchMode(false); }} />
                        </label>
                    </div>
                </div>

                <label className="label">
                    <span className="label-text">策略描述（自然语言或选择预设）</span>
                    <textarea value={strategyText} onChange={(e) => setStrategyText(e.target.value)} rows={4} className="textarea" style={{ resize: "vertical" }} />
                </label>

                {Object.keys(strategyParams).length > 0 && (
                    <div style={{ padding: "12px 16px", background: "rgba(255,255,255,0.03)", borderRadius: 8 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: "var(--accent-teal)", marginBottom: 12 }}>🚀 策略参数调整</div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 12 }}>
                            {Object.entries(strategyParams).map(([k, v]) => {
                                const isRich = typeof v === "object" && v !== null && "value" in v;
                                const displayLabel = isRich ? (v as any).label || k : k;
                                const currentValue = isRich ? (v as any).value : v;
                                const minVal = isRich ? (v as any).min : undefined;
                                const maxVal = isRich ? (v as any).max : undefined;
                                return (
                                    <label key={k} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                                        <span style={{ fontSize: 12, color: "var(--text-secondary)", display: "flex", alignItems: "center", gap: 4 }}>
                                            {displayLabel}
                                            {minVal !== undefined && maxVal !== undefined && (
                                                <span style={{ fontSize: 10, color: "var(--text-muted)" }}>({minVal}–{maxVal})</span>
                                            )}
                                        </span>
                                        <input type="number" value={currentValue as number} min={minVal} max={maxVal}
                                            onChange={(e) => { const num = Number(e.target.value); setStrategyParams((prev) => ({ ...prev, [k]: isRich ? { ...(prev[k] as any), value: num } : num })); }}
                                            className="input" style={{ padding: "6px 10px", fontSize: 13 }} />
                                    </label>
                                );
                            })}
                        </div>
                    </div>
                )}

                <div className="grid-cols-4">
                    <label className="label" style={{ gridColumn: "span 2" }}>
                        <span className="label-text">股票代码/名称</span>
                        <input list="qa-quant-symbols" value={screenerMode ? "ALL (全市场可交易A股)" : symbolInput}
                            onChange={(e) => { if (!screenerMode) setSymbolInput(e.target.value); }}
                            disabled={screenerMode} placeholder="例如 600519.SH" className="input" style={{ opacity: screenerMode ? 0.6 : 1 }} />
                        <datalist id="qa-quant-symbols">
                            {visibleSymbols.map((item) => (<option key={item.symbol} value={item.symbol}>{item.symbol} {item.name}</option>))}
                        </datalist>
                    </label>
                    <label className="label">
                        <span className="label-text">周期</span>
                        <select value={interval} onChange={(e) => setSelectedInterval(e.target.value as (typeof intervals)[number])} className="select">
                            {intervals.map((v) => <option key={v} value={v}>{v}</option>)}
                        </select>
                    </label>
                    <div className="label" style={{ justifyContent: "flex-end", gap: 8 }}>
                        {!screenerMode && (
                            <>
                                <button type="button" className="btn btn-secondary" onClick={addCurrentToWatchlist}>加入自选</button>
                                {batchMode && (<button type="button" className="btn btn-secondary" onClick={addCurrentToBatch}>加入批量篮子</button>)}
                            </>
                        )}
                    </div>
                </div>

                {batchMode && (
                    <div style={{ display: "grid", gap: 10 }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <span style={{ fontSize: 13, color: "var(--text-secondary)" }}>批量篮子 ({selectedSymbols.length})</span>
                            <div style={{ display: "flex", gap: 8 }}>
                                <button type="button" className="btn btn-secondary" style={{ padding: "6px 12px", fontSize: 12 }} onClick={applyWatchlistToBatch}>使用自选列表</button>
                                <button type="button" className="btn btn-secondary" style={{ padding: "6px 12px", fontSize: 12 }} onClick={() => setSelectedSymbols([])}>清空</button>
                            </div>
                        </div>
                        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                            {selectedBasketSymbols.length === 0 && (<span style={{ color: "var(--text-muted)", fontSize: 12 }}>请从搜索框添加股票，或使用自选列表导入</span>)}
                            {selectedBasketSymbols.map((item) => (
                                <span key={item.symbol} className="tag" style={{ border: "1px solid var(--border-primary)", display: "inline-flex", alignItems: "center", gap: 6 }}>
                                    {item.symbol} {item.name}
                                    <button type="button" style={{ border: "none", background: "transparent", color: "var(--text-muted)", cursor: "pointer" }} onClick={() => removeBatchSymbol(item.symbol)}>×</button>
                                </span>
                            ))}
                        </div>
                        {selectedWatchSymbols.length > 0 && (
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginTop: 4 }}>
                                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>自选:</span>
                                {selectedWatchSymbols.map((item) => (
                                    <button key={item.symbol} type="button" className="tag"
                                        style={{ border: "1px solid var(--border-primary)", cursor: "pointer", background: selectedSymbols.includes(item.symbol) ? "rgba(20,184,166,0.16)" : "transparent" }}
                                        onClick={() => { setSelectedSymbols((prev) => prev.includes(item.symbol) ? prev.filter((code) => code !== item.symbol) : [...prev, item.symbol]); }}>
                                        {item.symbol}
                                    </button>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                <div className="grid-cols-2">
                    <label className="label">
                        <span className="label-text">起始日期</span>
                        <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="input" />
                    </label>
                    <label className="label">
                        <span className="label-text">结束日期</span>
                        <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="input" />
                    </label>
                </div>

                <div className="grid-cols-3">
                    <label className="label">
                        <span className="label-text">初始资金 <Tooltip text="回测模拟的起始本金，单位为人民币元" /></span>
                        <input type="number" value={initialCash} onChange={(e) => setInitialCash(Number(e.target.value))} className="input" />
                    </label>
                    <label className="label">
                        <span className="label-text">手续费率 <Tooltip text="每笔交易扣除的佣金比例，如 0.0003 表示万三" /></span>
                        <input type="number" step="0.0001" value={commissionRate} onChange={(e) => setCommissionRate(Number(e.target.value))} className="input" />
                    </label>
                    <label className="label">
                        <span className="label-text">滑点 (BP) <Tooltip text="基点(Basis Point)，1 BP = 0.01%。模拟真实交易中价格偏离的成本" /></span>
                        <input type="number" value={slippageBP} onChange={(e) => setSlippageBP(Number(e.target.value))} className="input" />
                    </label>
                </div>

                {/* Risk controls */}
                <div style={{ marginTop: 8 }}>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", fontWeight: 600, letterSpacing: 1, textTransform: "uppercase", marginBottom: 8 }}>风险控制参数</div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 10 }}>
                        <label className="label">
                            <span className="label-text">止盈 % <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>(0=关闭)</span></span>
                            <input type="number" min={0} step={1} value={takeProfitPct} onChange={(e) => setTakeProfitPct(Number(e.target.value))} className="input" placeholder="e.g. 15" />
                        </label>
                        <label className="label">
                            <span className="label-text">止损 % <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>(0=关闭)</span></span>
                            <input type="number" min={0} step={1} value={stopLossPct} onChange={(e) => setStopLossPct(Number(e.target.value))} className="input" placeholder="e.g. 8" />
                        </label>
                        <label className="label">
                            <span className="label-text">最大仓位 % <span style={{ color: "var(--text-muted)", fontWeight: 400 }}>(0=全仓)</span></span>
                            <input type="number" min={0} max={100} step={5} value={maxPositionPct} onChange={(e) => setMaxPositionPct(Number(e.target.value))} className="input" placeholder="e.g. 50" />
                        </label>
                    </div>
                </div>

                <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 4, flexWrap: "wrap" }}>
                    <button type="button" onClick={() => { void onSubmit(); }} disabled={submitting} className="btn btn-primary" style={{ padding: "12px 24px" }}>
                        {submitting ? "提交中..." : "🚀 创建回测任务"}
                    </button>
                    <span style={{ color: "var(--text-muted)", fontSize: 13 }}>
                        模式: {screenerMode ? "全市场筛选" : batchMode ? "批量回测" : "单标的回测"}
                    </span>
                </div>

                {error && <p style={{ color: "var(--accent-red)", margin: 0 }}>Error: {error}</p>}
            </section>
        </div>
    );
}
