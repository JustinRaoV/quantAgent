"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchMarketOverview, fetchSectors, fetchSymbols } from "@/modules/market_data/api";
import type { MarketOverviewItem, SectorInfo, StockSymbol } from "@/modules/market_data/types";
import { formatChangePct, changeClass } from "@/lib/format";
import { ErrorBanner, friendlyError } from "@/components/ErrorBanner";

function formatCap(value: number): string {
  if (!value || value <= 0) return "-";
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)}万亿`;
  if (value >= 1e8) return `${(value / 1e8).toFixed(1)}亿`;
  return `${(value / 1e4).toFixed(0)}万`;
}

function formatTurnover(value: number): string {
  if (!value || value <= 0) return "-";
  if (value >= 1e12) return `${(value / 1e12).toFixed(2)}万亿`;
  if (value >= 1e8) return `${(value / 1e8).toFixed(1)}亿`;
  return `${(value / 1e4).toFixed(0)}万`;
}

// ──────────── Skeleton helpers ────────────

function SkeletonCards({ count, height = 88 }: { count: number; height?: number }) {
  return (
    <div className="grid-cols-4">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height }} />
      ))}
    </div>
  );
}

function SkeletonTable({ rows = 5 }: { rows?: number }) {
  return (
    <div className="card" style={{ padding: 0, overflow: "hidden" }}>
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ height: 48, borderRadius: 0, marginBottom: 1 }} />
      ))}
    </div>
  );
}

// ──────────── Health probe ────────────

type HealthStatus = "checking" | "online" | "offline";

function useGatewayHealth(): HealthStatus {
  const [status, setStatus] = useState<HealthStatus>("checking");
  useEffect(() => {
    const apiBase = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8080";
    fetch(`${apiBase}/healthz`, { signal: AbortSignal.timeout?.(3000) })
      .then((r) => setStatus(r.ok ? "online" : "offline"))
      .catch(() => setStatus("offline"));
  }, []);
  return status;
}

const HEALTH_ICON: Record<HealthStatus, string> = {
  checking: "⏳",
  online: "🟢",
  offline: "🔴",
};

// ──────────── Page ────────────

export default function HomePage() {
  const [hotStocks, setHotStocks] = useState<StockSymbol[]>([]);
  const [sectors, setSectors] = useState<SectorInfo[]>([]);
  const [overview, setOverview] = useState<MarketOverviewItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const health = useGatewayHealth();

  useEffect(() => {
    let active = true;
    Promise.all([fetchSymbols("", 60), fetchSectors(), fetchMarketOverview()])
      .then(([symbols, secs, overviewItems]) => {
        if (!active) return;
        const tradable = symbols.filter((item) => item.latest_price > 0);
        const sorted = [...tradable].sort((a, b) => Math.abs(b.change_percent) - Math.abs(a.change_percent));
        setHotStocks(sorted.slice(0, 12));
        setSectors(secs.slice(0, 12));
        setOverview(overviewItems);
      })
      .catch((err: unknown) => active && setError(err instanceof Error ? err.message : "加载失败"))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, []);

  return (
    <div className="animate-fade-in" style={{ display: "grid", gap: 20 }}>
      {/* Hero */}
      <section className="card" style={{ background: "var(--gradient-hero)", padding: "32px 28px" }}>
        <div style={{ fontSize: 11, letterSpacing: 2, textTransform: "uppercase", color: "var(--accent-cyan)", fontWeight: 700 }}>
          QuantAgent V3.0
        </div>
        <h1 style={{ marginTop: 10, fontSize: 32, fontWeight: 800, lineHeight: 1.2, letterSpacing: -0.5 }}>
          A股智能量化回测与行情平台
        </h1>
        <p style={{ marginTop: 10, maxWidth: 680, color: "var(--text-secondary)", fontSize: 15 }}>
          全市场股票行情检索 · 真实 K 线指标展示 · 6 种预设回测策略 · AI 自然语言策略生成 · 收益与风险分析
        </p>
        <div style={{ display: "flex", gap: 10, marginTop: 18 }}>
          <Link href="/market/600519.SH?interval=1d" className="btn btn-primary">📈 行情中心</Link>
          <Link href="/quant/tasks/new" className="btn btn-secondary">🤖 创建回测</Link>
        </div>
      </section>

      {/* Quick Stats */}
      <section className="grid-cols-4">
        {[
          { label: "可交易股票池", value: loading ? "..." : hotStocks.length > 0 ? "A股实时" : "等待加载", icon: "📊" },
          { label: "预设策略", value: "6 种", icon: "🧠" },
          { label: "数据源", value: "EastMoney+", icon: "🌐" },
          { label: "回测引擎", value: "实时", icon: "⚡" },
        ].map((s) => (
          <div key={s.label} className="stat-card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span className="stat-label">{s.label}</span>
              <span style={{ fontSize: 20 }}>{s.icon}</span>
            </div>
            <div className="stat-value">{s.value}</div>
          </div>
        ))}
      </section>

      {/* Market Overview */}
      <section>
        <h2 className="section-title">📌 大盘概览</h2>
        {loading ? (
          <SkeletonCards count={4} height={90} />
        ) : error || overview.length === 0 ? (
          <ErrorBanner
            message={error ? friendlyError(error) : "大盘数据暂未加载，请稍后刷新"}
            detail={error}
            icon="📡"
            onRetry={() => window.location.reload()}
          />
        ) : (
          <div className="grid-cols-4">
            {overview.map((item) => (
              <div key={item.symbol} className="stat-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 700 }}>{item.name}</span>
                  <span className={`tag ${item.change_percent >= 0 ? "tag-red" : "tag-green"}`}>
                    {formatChangePct(item.change_percent)}
                  </span>
                </div>
                <div style={{ marginTop: 8, fontSize: 22, fontWeight: 700 }} className={changeClass(item.change_percent)}>
                  {item.last_price.toFixed(2)}
                </div>
                <div style={{ marginTop: 8, display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--text-muted)" }}>
                  <span>{item.symbol}</span>
                  <span>成交额 {formatTurnover(item.turnover)}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Sectors */}
      <section>
        <h2 className="section-title">🏭 行业板块</h2>
        {loading ? (
          <SkeletonCards count={8} height={72} />
        ) : sectors.length === 0 ? (
          <ErrorBanner
            message="行业板块数据暂未加载"
            icon="🏭"
            onRetry={() => window.location.reload()}
          />
        ) : (
          <div className="grid-cols-4">
            {sectors.map((sec) => (
              <div key={sec.code} className="stat-card">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <span style={{ fontWeight: 600, fontSize: 14 }}>{sec.name}</span>
                  <span className={`tag ${sec.change_percent >= 0 ? "tag-red" : "tag-green"}`}>
                    {formatChangePct(sec.change_percent)}
                  </span>
                </div>
                <div style={{ marginTop: 8, display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--text-muted)" }}>
                  <span>{sec.stock_count} 只</span>
                  {sec.leader_name && <span>龙头: {sec.leader_name}</span>}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Hot Stocks */}
      <section>
        <h2 className="section-title">🔥 热门个股</h2>
        {loading ? (
          <SkeletonTable rows={6} />
        ) : hotStocks.length === 0 ? (
          <ErrorBanner
            message="热门个股暂未加载，请刷新页面重试"
            icon="🔥"
            onRetry={() => window.location.reload()}
          />
        ) : (
          <div className="card" style={{ padding: 0, overflow: "hidden" }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>代码</th>
                  <th>名称</th>
                  <th>行业</th>
                  <th style={{ textAlign: "right" }}>最新价</th>
                  <th style={{ textAlign: "right" }}>涨跌幅</th>
                  <th style={{ textAlign: "right" }}>市值</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {hotStocks.map((stock) => (
                  <tr key={stock.symbol}>
                    <td style={{ fontWeight: 600, fontFamily: "monospace" }}>{stock.symbol}</td>
                    <td>{stock.name}</td>
                    <td>
                      {stock.industry ? (
                        <span className="tag tag-blue">{stock.industry}</span>
                      ) : (
                        <span style={{ color: "var(--text-muted)" }}>-</span>
                      )}
                    </td>
                    <td style={{ textAlign: "right", fontWeight: 600 }}>
                      {stock.latest_price ? stock.latest_price.toFixed(2) : "-"}
                    </td>
                    <td style={{ textAlign: "right", fontWeight: 600 }} className={changeClass(stock.change_percent)}>
                      {formatChangePct(stock.change_percent)}
                    </td>
                    <td style={{ textAlign: "right", color: "var(--text-secondary)" }}>{formatCap(stock.market_cap)}</td>
                    <td style={{ textAlign: "right" }}>
                      <Link href={`/market/${encodeURIComponent(stock.symbol)}?interval=1d`} className="btn btn-secondary" style={{ padding: "4px 10px", fontSize: 12 }}>
                        查看
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Quick Links */}
      <section className="grid-cols-3">
        <Link href="/market/600519.SH?interval=1d" className="card card-clickable" style={{ borderLeft: "3px solid var(--accent-blue)" }}>
          <div style={{ fontSize: 12, color: "var(--accent-blue)", fontWeight: 700, textTransform: "uppercase" }}>Market Data</div>
          <h3 style={{ marginTop: 8, fontSize: 18 }}>行情中心</h3>
          <p style={{ marginTop: 6, fontSize: 13, color: "var(--text-secondary)" }}>
            全市场股票检索，K线/MA/MACD/成交量实时图表
          </p>
        </Link>

        <Link href="/quant/tasks/new" className="card card-clickable" style={{ borderLeft: "3px solid var(--accent-teal)" }}>
          <div style={{ fontSize: 12, color: "var(--accent-teal)", fontWeight: 700, textTransform: "uppercase" }}>AI Quant Engine</div>
          <h3 style={{ marginTop: 8, fontSize: 18 }}>AI量化引擎</h3>
          <p style={{ marginTop: 6, fontSize: 13, color: "var(--text-secondary)" }}>
            6种预设策略一键回测，自然语言策略描述
          </p>
        </Link>

        {/* Live system status */}
        <div className="card" style={{ borderLeft: "3px solid var(--accent-purple)" }}>
          <div style={{ fontSize: 12, color: "var(--accent-purple)", fontWeight: 700, textTransform: "uppercase" }}>System Status</div>
          <h3 style={{ marginTop: 8, fontSize: 18 }}>系统状态</h3>
          <div style={{ marginTop: 8, display: "grid", gap: 6, fontSize: 13 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span>{HEALTH_ICON[health]}</span>
              <span style={{ color: health === "online" ? "var(--accent-green)" : health === "offline" ? "var(--accent-red)" : "var(--text-muted)" }}>
                Gateway {health === "checking" ? "检测中..." : health === "online" ? "在线" : "离线"}
              </span>
              {health === "offline" && (
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  → <code style={{ fontSize: 11 }}>go run cmd/gateway/main.go</code>
                </span>
              )}
            </div>
            <a href="http://localhost:8080/healthz" target="_blank" rel="noreferrer"
              style={{ fontSize: 11, color: "var(--text-muted)" }}>
              查看健康检查 →
            </a>
          </div>
        </div>
      </section>
    </div>
  );
}
