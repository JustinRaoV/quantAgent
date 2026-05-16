"use client";

import { useEffect, useState } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8080";

type Position = {
  symbol: string;
  target_weight: number;
  current_weight: number;
};

type PortfolioResponse = { positions: Position[]; cycle_id: string | null };

function authHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const t = localStorage.getItem("quant_token") ?? "";
  return t ? { Authorization: `Bearer ${t}` } : {};
}

function fmtPct(v: number): string {
  return `${(v * 100).toFixed(2)}%`;
}

export default function PortfolioPage() {
  const [positions, setPositions] = useState<Position[]>([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    fetch(`${API_BASE}/api/v1/portfolio`, { headers: authHeaders() })
      .then((r) => (r.ok ? (r.json() as Promise<PortfolioResponse>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j) => alive && setPositions(j.positions ?? []))
      .catch((e: unknown) => alive && setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);

  return (
    <div className="animate-fade-in" style={{ display: "grid", gap: 16 }}>
      <header>
        <h1 style={{ fontSize: 22, fontWeight: 700 }}>组合持仓</h1>
        <p style={{ marginTop: 4, color: "var(--text-secondary)", fontSize: 13 }}>
          展示当前周期的目标权重与实际持仓权重。
        </p>
      </header>

      <div className="card" style={{ padding: 16, borderLeft: "3px solid var(--accent-amber)" }}>
        <div style={{ fontSize: 12, color: "var(--accent-amber)", fontWeight: 700, textTransform: "uppercase" }}>
          🚧 Phase 3 broker integration required
        </div>
        <p style={{ marginTop: 6, fontSize: 13, color: "var(--text-secondary)" }}>
          实际仓位（current_weight）依赖 Phase 3 接入券商 API。当前仅展示 Phase 1 决策给出的 target_weight 占位。
        </p>
      </div>

      {loading ? (
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ height: 44, borderRadius: 0, marginBottom: 1 }} />
          ))}
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>标的</th>
                <th style={{ textAlign: "right" }}>目标权重</th>
                <th style={{ textAlign: "right" }}>当前权重</th>
                <th style={{ textAlign: "right" }}>偏离</th>
              </tr>
            </thead>
            <tbody>
              {positions.length === 0 ? (
                <tr>
                  <td colSpan={4} style={{ textAlign: "center", color: "var(--text-muted)", padding: 24 }}>
                    {err ? `📭 暂无持仓数据 — 后端接口尚未启用（${err}）。` : "📭 暂无持仓。"}
                  </td>
                </tr>
              ) : (
                positions.map((p) => (
                  <tr key={p.symbol}>
                    <td style={{ fontWeight: 600, fontFamily: "monospace" }}>{p.symbol}</td>
                    <td style={{ textAlign: "right" }}>{fmtPct(p.target_weight)}</td>
                    <td style={{ textAlign: "right", color: "var(--text-secondary)" }}>{fmtPct(p.current_weight)}</td>
                    <td style={{ textAlign: "right" }}>{fmtPct(p.target_weight - p.current_weight)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
