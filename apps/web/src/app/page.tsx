"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8080";

type DataStatus = {
  last_sync_ts: string | null;
  universe_rows: number;
  quotes_rows: number;
  decisions_rows: number;
};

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

function authToken(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("quant_token") ?? "";
}

function authHeaders(): HeadersInit {
  const t = authToken();
  return t ? { Authorization: `Bearer ${t}` } : {};
}

function fmtTs(ts: string | null): string {
  if (!ts) return "—";
  return new Date(ts).toLocaleString("zh-CN", { hour12: false });
}

function fmtPct(v: number): string {
  return `${(v * 100).toFixed(2)}%`;
}

const ACTION_TAG: Record<Decision["action"], string> = {
  buy: "tag-red",
  sell: "tag-green",
  hold: "tag-blue",
};

export default function HomePage() {
  const [status, setStatus] = useState<DataStatus | null>(null);
  const [statusErr, setStatusErr] = useState("");
  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [decErr, setDecErr] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const headers = authHeaders();
    const fStatus = fetch(`${API_BASE}/api/v1/data/status`, { headers })
      .then((r) => (r.ok ? (r.json() as Promise<DataStatus>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j) => alive && setStatus(j))
      .catch((e: unknown) => alive && setStatusErr(e instanceof Error ? e.message : String(e)));
    const fDec = fetch(`${API_BASE}/api/v1/decisions?page=1&size=5`, { headers })
      .then((r) => (r.ok ? (r.json() as Promise<DecisionsResponse>) : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((j) => alive && setDecisions(j.items ?? []))
      .catch((e: unknown) => alive && setDecErr(e instanceof Error ? e.message : String(e)));
    Promise.allSettled([fStatus, fDec]).finally(() => alive && setLoading(false));
    return () => { alive = false; };
  }, []);

  const [running, setRunning] = useState(false);
  const [runErr, setRunErr] = useState("");

  async function triggerRun() {
    setRunning(true);
    setRunErr("");
    let cycleId = "";
    try {
      const res = await fetch(`${API_BASE}/api/v1/pipeline/run`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({}),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const j = (await res.json()) as { cycle_id: string; status: string };
      cycleId = j.cycle_id;
    } catch (e: unknown) {
      setRunErr(e instanceof Error ? e.message : String(e));
      setRunning(false);
      return;
    }

    // Poll the decisions endpoint for this cycle. Stop when rows appear or
    // 15 minutes elapse. No cleanup needed beyond the timeout.
    const deadline = Date.now() + 15 * 60 * 1000;
    const tick = async () => {
      try {
        const r = await fetch(
          `${API_BASE}/api/v1/decisions?cycle_id=${encodeURIComponent(cycleId)}&size=200`,
          { headers: authHeaders() }
        );
        if (r.ok) {
          const j = (await r.json()) as DecisionsResponse;
          if (j.total > 0) {
            setDecisions(j.items.slice(0, 5));
            setRunning(false);
            return;
          }
        }
      } catch {
        /* swallow — retry */
      }
      if (Date.now() > deadline) {
        setRunErr("未在 15 分钟内观察到新决策 — 检查 agent-py 日志");
        setRunning(false);
        return;
      }
      setTimeout(tick, 5000);
    };
    setTimeout(tick, 5000);
  }

  return (
    <div className="animate-fade-in" style={{ display: "grid", gap: 20 }}>
      <section className="card" style={{ background: "var(--gradient-hero)", padding: "28px 26px" }}>
        <div style={{ fontSize: 11, letterSpacing: 2, textTransform: "uppercase", color: "var(--accent-cyan)", fontWeight: 700 }}>
          QuantAgent · Self-Trading
        </div>
        <h1 style={{ marginTop: 8, fontSize: 26, fontWeight: 800, lineHeight: 1.2 }}>
          单用户 A 股自营研究台
        </h1>
        <p style={{ marginTop: 8, maxWidth: 640, color: "var(--text-secondary)", fontSize: 14 }}>
          数据同步 · 多智能体决策 · 历史回测 · 仓位跟踪
        </p>
        <div style={{ marginTop: 16, display: "flex", gap: 12, alignItems: "center" }}>
          <button
            type="button"
            onClick={triggerRun}
            disabled={running}
            style={{
              padding: "8px 18px",
              borderRadius: 6,
              border: "1px solid var(--accent-cyan)",
              background: running ? "transparent" : "var(--accent-cyan)",
              color: running ? "var(--accent-cyan)" : "var(--bg-primary)",
              fontWeight: 700,
              cursor: running ? "wait" : "pointer",
            }}
          >
            {running ? "运行中…" : "▶︎ 运行一次"}
          </button>
          {runErr && (
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{runErr}</span>
          )}
        </div>
      </section>

      <section>
        <h2 className="section-title">📦 数据状态</h2>
        {loading ? (
          <div className="grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 88 }} />
            ))}
          </div>
        ) : statusErr ? (
          <div className="card" style={{ padding: 16, color: "var(--text-muted)" }}>
            📡 数据状态接口不可用（{statusErr}）。请确认 gateway 在线，或等待后续 stage 实装 <code>/api/v1/data/status</code>。
          </div>
        ) : (
          <div className="grid-cols-4">
            <StatCard label="最近同步时间" value={fmtTs(status?.last_sync_ts ?? null)} icon="🕐" mono />
            <StatCard label="股票池行数" value={status ? status.universe_rows.toLocaleString() : "—"} icon="🗂️" mono />
            <StatCard label="行情行数" value={status ? status.quotes_rows.toLocaleString() : "—"} icon="📈" mono />
            <StatCard label="决策行数" value={status ? status.decisions_rows.toLocaleString() : "—"} icon="🧠" mono />
          </div>
        )}
      </section>

      <section>
        <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", marginBottom: 8 }}>
          <h2 className="section-title" style={{ marginBottom: 0 }}>🧠 最新决策</h2>
          <Link href="/decisions" style={{ fontSize: 12, color: "var(--accent-blue)" }}>查看全部 →</Link>
        </div>
        {loading ? (
          <div className="card" style={{ padding: 0, overflow: "hidden" }}>
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="skeleton" style={{ height: 44, borderRadius: 0, marginBottom: 1 }} />
            ))}
          </div>
        ) : decErr ? (
          <div className="card" style={{ padding: 16, color: "var(--text-muted)" }}>
            🧠 暂无决策记录 — 后端接口尚未启用（{decErr}）。
          </div>
        ) : decisions.length === 0 ? (
          <div className="card" style={{ padding: 16, color: "var(--text-muted)" }}>
            🧠 暂无决策记录。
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
                </tr>
              </thead>
              <tbody>
                {decisions.map((d) => (
                  <tr key={d.decision_id}>
                    <td style={{ fontFamily: "monospace", fontSize: 12 }}>{fmtTs(d.decision_ts)}</td>
                    <td style={{ fontWeight: 600, fontFamily: "monospace" }}>{d.symbol}</td>
                    <td><span className={`tag ${ACTION_TAG[d.action]}`}>{d.action}</span></td>
                    <td style={{ textAlign: "right", fontWeight: 600 }}>{fmtPct(d.target_weight)}</td>
                    <td style={{ textAlign: "right", color: "var(--text-secondary)" }}>{fmtPct(d.confidence)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function StatCard({ label, value, icon, mono }: { label: string; value: string; icon: string; mono?: boolean }) {
  return (
    <div className="stat-card">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <span className="stat-label">{label}</span>
        <span style={{ fontSize: 18 }}>{icon}</span>
      </div>
      <div className="stat-value" style={mono ? { fontFamily: "monospace", fontSize: 18 } : {}}>{value}</div>
    </div>
  );
}
