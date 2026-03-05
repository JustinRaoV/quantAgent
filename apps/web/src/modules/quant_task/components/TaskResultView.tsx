"use client";

/**
 * TaskResultView — 单标的回测结果展示
 *
 * 展示回测指标、资金曲线、K线买卖标记、交易明细表。
 */

import { useState } from "react";
import Link from "next/link";
import type { TaskResult } from "../types";
import type { KLineData } from "@/modules/market_data/types";
import { KLineChart } from "@/modules/market_data/components/KLineChart";
import { EquityCurve } from "./EquityCurve";
import { formatChangePct, changeClass } from "@/lib/format";
import { saveStrategyTemplate } from "@/modules/strategy_template/api";
import { useToast } from "@/components/Toast";

function formatPct(value: number): string {
    return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function formatMoney(value: number): string {
    if (!Number.isFinite(value)) return "¥0";
    const abs = Math.abs(value);
    const sign = value < 0 ? "-" : "";
    if (abs >= 1e8) return `${sign}¥${(abs / 1e8).toFixed(2)}亿`;
    if (abs >= 1e4) return `${sign}¥${(abs / 1e4).toFixed(2)}万`;
    return `${sign}¥${abs.toFixed(2)}`;
}

const shanghaiDateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
    hour12: false,
});

function formatDateTime(ts: number): string {
    return shanghaiDateTimeFormatter.format(new Date(ts * 1000));
}

interface TaskResultViewProps {
    result: TaskResult;
    chartData: KLineData[] | null;
}

export function TaskResultView({ result, chartData }: TaskResultViewProps) {
    const [showTrades, setShowTrades] = useState(false);
    const [saving, setSaving] = useState(false);
    const toast = useToast();

    const equityCurve = result.equity_curve ?? [];
    const finalEquity = equityCurve.length > 0 ? equityCurve[equityCurve.length - 1].value : null;
    const trades = result.trades ?? [];

    const handleSaveTemplate = async () => {
        const name = prompt("模板名称:", result.strategy_name || "我的策略");
        if (!name?.trim()) return;
        setSaving(true);
        try {
            await saveStrategyTemplate({
                name: name.trim(),
                preset_id: result.strategy_name,
                strategy_text: result.summary,
                symbols: result.symbol ? [result.symbol] : [],
                interval: result.interval,
            });
            toast.success("已保存为策略模板");
        } catch (err) {
            toast.error(`保存失败: ${err instanceof Error ? err.message : String(err)}`);
        } finally {
            setSaving(false);
        }
    };

    return (
        <>
            {/* Metrics summary header */}
            <section className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <h3 style={{ fontSize: 18, fontWeight: 700 }}>📊 回测结果</h3>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                        {result.strategy_name && <span className="tag tag-teal">{result.strategy_name}</span>}
                        <button
                            className="btn btn-secondary"
                            style={{ padding: "6px 14px", fontSize: 12 }}
                            disabled={saving}
                            onClick={handleSaveTemplate}
                        >
                            {saving ? "保存中..." : "📑 保存为模板"}
                        </button>
                    </div>
                </div>
                <p style={{ marginTop: 6, color: "var(--text-secondary)", fontSize: 13 }}>{result.summary}</p>

                <div className="grid-auto" style={{ marginTop: 14 }}>
                    {[
                        { label: "总收益", value: formatPct(result.metrics.total_return_pct), cls: result.metrics.total_return_pct >= 0 ? "change-up" : "change-down" },
                        { label: "年化收益", value: formatPct(result.metrics.annualized_return_pct), cls: result.metrics.annualized_return_pct >= 0 ? "change-up" : "change-down" },
                        { label: "最大回撤", value: `${result.metrics.max_drawdown_pct.toFixed(2)}%`, cls: "" },
                        { label: "夏普比率", value: result.metrics.sharpe_ratio.toFixed(3), cls: "" },
                        { label: "胜率", value: `${result.metrics.win_rate_pct.toFixed(2)}%`, cls: "" },
                        { label: "交易次数", value: `${result.metrics.trade_count}`, cls: "" },
                        { label: "期末净值", value: finalEquity === null ? "-" : formatMoney(finalEquity), cls: "" },
                    ].map((card) => (
                        <div key={card.label} className="stat-card">
                            <div className="stat-label">{card.label}</div>
                            <div className={`stat-value ${card.cls}`}>{card.value}</div>
                        </div>
                    ))}
                </div>
            </section>

            {/* Equity curve */}
            <section className="card" style={{ padding: 12 }}>
                <EquityCurve equity={equityCurve} benchmark={result.benchmark_curve ?? []} />
            </section>

            {/* K-line chart with trade markers */}
            {chartData && chartData.length > 0 && (
                <section className="card" style={{ padding: 12 }}>
                    <div style={{ marginBottom: 12, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <h3 style={{ fontSize: 16, fontWeight: 700 }}>📈 K线标记 (Buy/Sell)</h3>
                        <span className="tag">{result.symbol}</span>
                    </div>
                    <KLineChart data={chartData} trades={trades} />
                </section>
            )}

            {/* Trade detail table */}
            {trades.length > 0 && (
                <section className="card">
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                        <h3 style={{ fontSize: 16, fontWeight: 700 }}>📋 交易明细 ({trades.length})</h3>
                        <button type="button" className="btn btn-secondary" style={{ padding: "6px 14px", fontSize: 12 }} onClick={() => setShowTrades(!showTrades)}>
                            {showTrades ? "收起" : "展开"}
                        </button>
                    </div>
                    {showTrades && (
                        <div style={{ marginTop: 12, overflowX: "auto" }}>
                            <table className="data-table">
                                <thead>
                                    <tr>
                                        <th>时间</th><th>操作</th>
                                        <th style={{ textAlign: "right" }}>价格</th>
                                        <th style={{ textAlign: "right" }}>数量</th>
                                        <th style={{ textAlign: "right" }}>金额</th>
                                        <th style={{ textAlign: "right" }}>盈亏</th>
                                        <th>原因</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {trades.map((trade, i) => (
                                        <tr key={i}>
                                            <td style={{ fontFamily: "monospace", fontSize: 12 }}>{formatDateTime(trade.time)}</td>
                                            <td><span className={`tag ${trade.action === "buy" ? "tag-red" : "tag-green"}`}>{trade.action === "buy" ? "买入" : "卖出"}</span></td>
                                            <td style={{ textAlign: "right", fontWeight: 600 }}>{trade.price.toFixed(2)}</td>
                                            <td style={{ textAlign: "right" }}>{trade.shares.toFixed(2)}</td>
                                            <td style={{ textAlign: "right" }}>{formatMoney(trade.amount)}</td>
                                            <td style={{ textAlign: "right", fontWeight: 600 }} className={trade.pnl > 0 ? "change-up" : trade.pnl < 0 ? "change-down" : ""}>
                                                {trade.pnl !== 0 ? `${trade.pnl > 0 ? "+" : ""}${formatMoney(trade.pnl)}` : "-"}
                                            </td>
                                            <td style={{ color: "var(--text-muted)", fontSize: 12 }}>{trade.reason}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                </section>
            )}
        </>
    );
}
