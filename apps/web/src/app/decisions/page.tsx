"use client";

import { useEffect, useState } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8080";
const PAGE_SIZE = 25;

type Decision = {
  decision_id: string;
  decision_ts: string;
  cycle_id: string;
  symbol: string;
  action: "buy" | "sell" | "hold";
  target_weight: number;
  confidence: number;
  rationale: string;
};

type DecisionsResponse = { items: Decision[]; total: number };

const ACTION_TAG: Record<Decision["action"], string> = {
  buy: "tag-red",
  sell: "tag-green",
  hold: "tag-blue",
};

function authHeaders(): HeadersInit {
  if (typeof window === "undefined") return {};
  const t = localStorage.getItem("quant_token") ?? "";
  return t ? { Authorization: `Bearer ${t}` } : {};
}

function fmtTs(ts: string): string {
  return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

function fmtPct(v: number): string {
  return `${(v * 100).toFixed(2)}%`;
}

function truncate(s: string, n: number): string {
  return s.length > n ? `${s.slice(0, n)}…` : s;
}

export default function DecisionsPage() {
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<Decision[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setErr("");
    fetch(`${API_BASE}/api/v1/decisions?page=${page}&size=${PAGE_SIZE}`, { headers: authHeaders() })
      .then((r) => (r.ok ? (r.json() as Promise<DecisionsResponse>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j) => {
        if (!alive) return;
        setItems(j.items ?? []);
        setTotal(j.total ?? 0);
      })
      .catch((e: unknown) => alive && setErr(e instanceof Error ? e.message : String(e)))
      .finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, [page]);

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="animate-fade-in" style={{ display: "grid", gap: 16 }}>
      <header style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between" }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700 }}>决策日志</h1>
          <p style={{ marginTop: 4, color: "var(--text-secondary)", fontSize: 13 }}>
            分页展示 <code>/api/v1/decisions</code> 全量记录（每页 {PAGE_SIZE} 行）。
          </p>
        </div>
        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
          {total > 0 ? `共 ${total} 条 · 第 ${page} / ${totalPages} 页` : ""}
        </div>
      </header>

      {loading ? (
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} className="skeleton" style={{ height: 44, borderRadius: 0, marginBottom: 1 }} />
          ))}
        </div>
      ) : err ? (
        <div className="card" style={{ padding: 20, color: "var(--text-muted)" }}>
          📭 暂无决策 — 后端接口尚未启用（{err}）。
        </div>
      ) : items.length === 0 ? (
        <div className="card" style={{ padding: 20, color: "var(--text-muted)" }}>
          📭 暂无决策。
        </div>
      ) : (
        <div className="card" style={{ padding: 0, overflow: "hidden" }}>
          <table className="data-table">
            <thead>
              <tr>
                <th>决策时间</th>
                <th>标的</th>
                <th>动作</th>
                <th style={{ textAlign: "right" }}>目标权重</th>
                <th style={{ textAlign: "right" }}>置信度</th>
                <th>理由</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.decision_id}>
                  <td style={{ fontFamily: "monospace", fontSize: 12, whiteSpace: "nowrap" }}>{fmtTs(d.decision_ts)}</td>
                  <td style={{ fontWeight: 600, fontFamily: "monospace" }}>{d.symbol}</td>
                  <td><span className={`tag ${ACTION_TAG[d.action]}`}>{d.action}</span></td>
                  <td style={{ textAlign: "right", fontWeight: 600 }}>{fmtPct(d.target_weight)}</td>
                  <td style={{ textAlign: "right", color: "var(--text-secondary)" }}>{fmtPct(d.confidence)}</td>
                  <td title={d.rationale} style={{ color: "var(--text-secondary)", fontSize: 13, maxWidth: 420 }}>
                    {truncate(d.rationale, 120)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
        <button
          className="btn btn-secondary"
          onClick={() => setPage((p) => Math.max(1, p - 1))}
          disabled={page <= 1 || loading}
        >
          ← 上一页
        </button>
        <button
          className="btn btn-secondary"
          onClick={() => setPage((p) => p + 1)}
          disabled={page >= totalPages || loading}
        >
          下一页 →
        </button>
      </div>
    </div>
  );
}
