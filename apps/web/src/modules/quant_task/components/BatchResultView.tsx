"use client";

/**
 * BatchResultView — 批量回测 & 全市场筛选结果
 *
 * 展示批量回测的汇总比较表和筛选器匹配列表。
 */

import Link from "next/link";
import type { BatchResult, ScreenerMatch } from "../types";

function formatPct(value: number): string {
    return `${value >= 0 ? "+" : ""}${value.toFixed(2)}%`;
}

function sortBatchResults(items: BatchResult[]): BatchResult[] {
    return [...items].sort((a, b) => b.total_return_pct - a.total_return_pct);
}

interface BatchResultViewProps {
    batchResults?: BatchResult[];
    screenerMatches?: ScreenerMatch[];
    strategyName?: string;
    summary?: string;
}

export function BatchResultView({ batchResults, screenerMatches, strategyName, summary }: BatchResultViewProps) {
    const hasBatch = batchResults && batchResults.length > 0;
    const hasScreener = screenerMatches && screenerMatches.length > 0;

    if (!hasBatch && !hasScreener) return null;

    return (
        <>
            {/* Header */}
            <section className="card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <h3 style={{ fontSize: 18, fontWeight: 700 }}>📊 回测结果</h3>
                    {strategyName && <span className="tag tag-teal">{strategyName}</span>}
                </div>
                {summary && <p style={{ marginTop: 6, color: "var(--text-secondary)", fontSize: 13 }}>{summary}</p>}
            </section>

            {/* Batch results table */}
            {hasBatch && (
                <section className="card">
                    <h3 style={{ fontSize: 16, fontWeight: 700 }}>🧮 批量回测结果 ({batchResults.length})</h3>
                    <div style={{ marginTop: 12, overflowX: "auto" }}>
                        <table className="data-table">
                            <thead>
                                <tr>
                                    <th>代码</th><th>名称</th>
                                    <th style={{ textAlign: "right" }}>总收益</th>
                                    <th style={{ textAlign: "right" }}>最大回撤</th>
                                    <th style={{ textAlign: "right" }}>夏普</th>
                                    <th style={{ textAlign: "right" }}>胜率</th>
                                    <th style={{ textAlign: "right" }}>交易次数</th>
                                </tr>
                            </thead>
                            <tbody>
                                {sortBatchResults(batchResults).map((item) => (
                                    <tr key={item.symbol}>
                                        <td style={{ fontWeight: 700 }}>
                                            <Link href={`/market/${encodeURIComponent(item.symbol)}?interval=1d`} style={{ color: "var(--accent-cyan)", textDecoration: "none" }}>
                                                {item.symbol} ↗
                                            </Link>
                                        </td>
                                        <td>{item.name}</td>
                                        <td style={{ textAlign: "right" }} className={item.total_return_pct >= 0 ? "change-up" : "change-down"}>{formatPct(item.total_return_pct)}</td>
                                        <td style={{ textAlign: "right" }}>{item.max_drawdown_pct.toFixed(2)}%</td>
                                        <td style={{ textAlign: "right" }}>{item.sharpe_ratio.toFixed(3)}</td>
                                        <td style={{ textAlign: "right" }}>{item.win_rate_pct.toFixed(2)}%</td>
                                        <td style={{ textAlign: "right" }}>{item.trade_count}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}

            {/* Screener matches */}
            {hasScreener && (
                <section className="card">
                    <h3 style={{ fontSize: 16, fontWeight: 700 }}>🎯 Screener 选股结果 ({screenerMatches.length})</h3>
                    <div style={{ marginTop: 12, overflowX: "auto" }}>
                        <table className="data-table">
                            <thead>
                                <tr><th>代码</th><th>名称</th><th>触发时间</th><th>详情</th></tr>
                            </thead>
                            <tbody>
                                {screenerMatches.map((m, i) => (
                                    <tr key={i}>
                                        <td style={{ fontWeight: 600 }}>
                                            <Link href={`/market/${encodeURIComponent(m.symbol)}?interval=1d`} style={{ color: "var(--accent-cyan)", textDecoration: "none" }}>
                                                {m.symbol} ↗
                                            </Link>
                                        </td>
                                        <td>{m.name}</td>
                                        <td>{m.match_day}</td>
                                        <td style={{ color: "var(--accent-teal)" }}>{m.detail}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </section>
            )}
        </>
    );
}
