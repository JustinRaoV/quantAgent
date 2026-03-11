"use client";

/**
 * AI Agent 页面
 *
 * 提供三大 AI 能力:
 * 1. 🧠 智能对话 — 量化投资 Q&A
 * 2. 🎯 策略解析 — 自然语言 → 回测策略
 * 3. 📊 个股分析 — 多 Agent 深度研报
 */

import { useState, useRef, useEffect } from "react";
import { useRouter } from "next/navigation";
import { resolveStrategy, analyzeStock, agentChat } from "@/modules/agent/api";
import type { StrategyResult, AnalysisResult, ChatMessage } from "@/modules/agent/api";

type Tab = "chat" | "strategy" | "analysis";

export default function AgentPage() {
    const [tab, setTab] = useState<Tab>("chat");

    return (
        <div style={{ maxWidth: 900, margin: "0 auto", padding: "24px 16px" }}>
            <div style={{ marginBottom: 24 }}>
                <h1 style={{ fontSize: 24, fontWeight: 700, color: "var(--text-primary)", marginBottom: 4 }}>
                    🧠 AI Agent
                </h1>
                <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
                    基于大模型的智能量化助手 — LangChain + LangGraph 多 Agent 架构
                </p>
            </div>

            {/* Tab switcher */}
            <div style={{ display: "flex", gap: 4, marginBottom: 20, background: "var(--bg-secondary)", borderRadius: 8, padding: 4 }}>
                {([
                    { key: "chat" as Tab, label: "💬 智能对话", desc: "量化投资 Q&A" },
                    { key: "strategy" as Tab, label: "🎯 策略解析", desc: "自然语言 → 策略" },
                    { key: "analysis" as Tab, label: "📊 个股分析", desc: "多 Agent 研报" },
                ]).map((t) => (
                    <button
                        key={t.key}
                        onClick={() => setTab(t.key)}
                        style={{
                            flex: 1, padding: "10px 12px", borderRadius: 6, border: "none",
                            background: tab === t.key ? "var(--accent-blue)" : "transparent",
                            color: tab === t.key ? "#fff" : "var(--text-secondary)",
                            cursor: "pointer", fontWeight: 600, fontSize: 13,
                            transition: "all 0.2s",
                        }}
                    >
                        <div>{t.label}</div>
                        <div style={{ fontSize: 11, opacity: 0.8, marginTop: 2 }}>{t.desc}</div>
                    </button>
                ))}
            </div>

            {tab === "chat" && <ChatTab />}
            {tab === "strategy" && <StrategyTab />}
            {tab === "analysis" && <AnalysisTab />}
        </div>
    );
}

// ─────────────────── Chat Tab ───────────────────

function ChatTab() {
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [input, setInput] = useState("");
    const [loading, setLoading] = useState(false);
    const bottomRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        bottomRef.current?.scrollIntoView({ behavior: "smooth" });
    }, [messages]);

    async function handleSend() {
        const text = input.trim();
        if (!text || loading) return;
        setInput("");

        const userMsg: ChatMessage = { role: "user", content: text };
        const newMessages = [...messages, userMsg];
        setMessages(newMessages);
        setLoading(true);

        try {
            const result = await agentChat(newMessages);
            setMessages([...newMessages, { role: "assistant", content: result.reply }]);
        } catch (err: unknown) {
            setMessages([...newMessages, { role: "assistant", content: `❌ 错误: ${err instanceof Error ? err.message : String(err)}` }]);
        } finally {
            setLoading(false);
        }
    }

    return (
        <div style={{ display: "flex", flexDirection: "column", height: "60vh" }}>
            <div style={{
                flex: 1, overflowY: "auto", padding: 16, background: "var(--bg-secondary)",
                borderRadius: "12px 12px 0 0", border: "1px solid var(--border-primary)", borderBottom: "none",
            }}>
                {messages.length === 0 && (
                    <div style={{ textAlign: "center", color: "var(--text-muted)", padding: 40, fontSize: 14 }}>
                        <div style={{ fontSize: 48, marginBottom: 16 }}>🧠</div>
                        <div>输入你的量化投资问题，AI Agent 为你解答</div>
                        <div style={{ fontSize: 12, marginTop: 8 }}>试试: &quot;什么是 MACD 金叉？&quot; 或 &quot;帮我分析一下双均线策略的优缺点&quot;</div>
                    </div>
                )}
                {messages.map((m, i) => (
                    <div key={i} style={{
                        display: "flex", justifyContent: m.role === "user" ? "flex-end" : "flex-start",
                        marginBottom: 12,
                    }}>
                        <div style={{
                            maxWidth: "75%", padding: "10px 14px", borderRadius: 12,
                            background: m.role === "user" ? "var(--accent-blue)" : "var(--bg-card)",
                            color: m.role === "user" ? "#fff" : "var(--text-primary)",
                            fontSize: 14, lineHeight: 1.6, whiteSpace: "pre-wrap",
                            border: m.role === "assistant" ? "1px solid var(--border-primary)" : "none",
                        }}>
                            {m.content}
                        </div>
                    </div>
                ))}
                {loading && (
                    <div style={{ display: "flex", justifyContent: "flex-start", marginBottom: 12 }}>
                        <div style={{
                            padding: "10px 14px", borderRadius: 12, background: "var(--bg-card)",
                            border: "1px solid var(--border-primary)", fontSize: 14, color: "var(--text-muted)",
                        }}>
                            🤔 思考中...
                        </div>
                    </div>
                )}
                <div ref={bottomRef} />
            </div>
            <div style={{
                display: "flex", gap: 8, padding: 12, background: "var(--bg-card)",
                borderRadius: "0 0 12px 12px", border: "1px solid var(--border-primary)",
            }}>
                <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && handleSend()}
                    placeholder="输入你的问题..."
                    disabled={loading}
                    style={{
                        flex: 1, padding: "10px 14px", borderRadius: 8, border: "1px solid var(--border-primary)",
                        background: "var(--bg-secondary)", color: "var(--text-primary)", fontSize: 14,
                        outline: "none",
                    }}
                />
                <button
                    onClick={handleSend}
                    disabled={loading || !input.trim()}
                    style={{
                        padding: "10px 20px", borderRadius: 8, border: "none",
                        background: loading || !input.trim() ? "var(--bg-secondary)" : "var(--accent-blue)",
                        color: loading || !input.trim() ? "var(--text-muted)" : "#fff",
                        fontWeight: 600, cursor: loading ? "not-allowed" : "pointer", fontSize: 14,
                    }}
                >
                    发送
                </button>
            </div>
        </div>
    );
}

// ─────────────────── Strategy Tab ───────────────────

function StrategyTab() {
    const router = useRouter();
    const [prompt, setPrompt] = useState("");
    const [result, setResult] = useState<StrategyResult | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function handleResolve() {
        if (!prompt.trim() || loading) return;
        setLoading(true);
        setError("");
        setResult(null);

        try {
            const r = await resolveStrategy(prompt);
            setResult(r);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
        }
    }

    function handleExecute() {
        if (!result) return;
        // Store in sessionStorage and navigate to create task form
        sessionStorage.setItem("agent_strategy", JSON.stringify(result));
        router.push("/quant/tasks/new");
    }

    return (
        <div>
            <div style={{
                padding: 20, background: "var(--bg-secondary)", borderRadius: 12,
                border: "1px solid var(--border-primary)", marginBottom: 16,
            }}>
                <label style={{ fontSize: 13, fontWeight: 600, color: "var(--text-secondary)", display: "block", marginBottom: 8 }}>
                    📝 用自然语言描述你的交易策略
                </label>
                <textarea
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    placeholder="例如: 帮我用 MACD 策略回测贵州茅台最近一年的日线数据"
                    rows={4}
                    style={{
                        width: "100%", padding: 12, borderRadius: 8, border: "1px solid var(--border-primary)",
                        background: "var(--bg-card)", color: "var(--text-primary)", fontSize: 14,
                        resize: "vertical", outline: "none", fontFamily: "inherit",
                    }}
                />
                <button
                    onClick={handleResolve}
                    disabled={loading || !prompt.trim()}
                    style={{
                        marginTop: 12, padding: "10px 24px", borderRadius: 8, border: "none",
                        background: loading ? "var(--bg-secondary)" : "var(--accent-blue)",
                        color: loading ? "var(--text-muted)" : "#fff",
                        fontWeight: 600, cursor: loading ? "not-allowed" : "pointer", fontSize: 14,
                    }}
                >
                    {loading ? "🤔 AI 解析中..." : "🎯 解析策略"}
                </button>
            </div>

            {error && (
                <div style={{ padding: 12, background: "rgba(239,68,68,0.1)", borderRadius: 8, color: "var(--accent-red)", fontSize: 13, marginBottom: 16 }}>
                    ❌ {error}
                </div>
            )}

            {result && (
                <div style={{ padding: 20, background: "var(--bg-card)", borderRadius: 12, border: "1px solid var(--border-primary)" }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text-primary)", marginBottom: 12 }}>
                        ✅ 策略解析结果
                    </h3>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, marginBottom: 16 }}>
                        <InfoCard label="策略 ID" value={result.preset_id} />
                        <InfoCard label="策略名称" value={result.strategy_name} />
                        <InfoCard label="K 线周期" value={result.interval} />
                        <InfoCard label="标的" value={result.symbols.join(", ") || "未指定"} />
                    </div>
                    <div style={{ padding: 12, background: "var(--bg-secondary)", borderRadius: 8, fontSize: 13, color: "var(--text-secondary)", marginBottom: 16 }}>
                        💡 {result.explanation}
                    </div>
                    {Object.keys(result.params).length > 0 && (
                        <div style={{ marginBottom: 16 }}>
                            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 6 }}>参数</div>
                            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                                {Object.entries(result.params).map(([k, v]) => (
                                    <span key={k} style={{
                                        padding: "4px 10px", borderRadius: 6, background: "var(--bg-secondary)",
                                        fontSize: 12, color: "var(--text-secondary)",
                                    }}>
                                        {k}: {String(v)}
                                    </span>
                                ))}
                            </div>
                        </div>
                    )}
                    <button
                        onClick={handleExecute}
                        style={{
                            padding: "10px 24px", borderRadius: 8, border: "none",
                            background: "var(--accent-green)", color: "#fff",
                            fontWeight: 600, cursor: "pointer", fontSize: 14,
                        }}
                    >
                        🚀 立即执行回测
                    </button>
                </div>
            )}
        </div>
    );
}

// ─────────────────── Analysis Tab ───────────────────

const REPORT_LABELS: Record<string, string> = {
    financial: "📊 财报分析师", news: "📰 新闻研究员", technical: "📈 技术分析师",
    bull: "🟢 乐观分析师", bear: "🔴 悲观分析师",
    risk_officer: "🛡️ 首席风险官", portfolio_manager: "💼 投资经理",
};

function AnalysisTab() {
    const [symbol, setSymbol] = useState("600519.SH");
    const [question, setQuestion] = useState("");
    const [result, setResult] = useState<AnalysisResult | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState("");

    async function handleAnalyze() {
        if (!symbol.trim() || loading) return;
        setLoading(true);
        setError("");
        setResult(null);

        try {
            const r = await analyzeStock(symbol, question);
            setResult(r);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setLoading(false);
        }
    }

    return (
        <div>
            <div style={{
                padding: 20, background: "var(--bg-secondary)", borderRadius: 12,
                border: "1px solid var(--border-primary)", marginBottom: 16,
            }}>
                <div style={{ display: "flex", gap: 12, marginBottom: 12 }}>
                    <div style={{ flex: 1 }}>
                        <label style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 4, display: "block" }}>股票代码</label>
                        <input
                            value={symbol}
                            onChange={(e) => setSymbol(e.target.value)}
                            placeholder="600519.SH"
                            style={{
                                width: "100%", padding: "8px 12px", borderRadius: 8,
                                border: "1px solid var(--border-primary)", background: "var(--bg-card)",
                                color: "var(--text-primary)", fontSize: 14, outline: "none",
                            }}
                        />
                    </div>
                    <div style={{ flex: 2 }}>
                        <label style={{ fontSize: 12, fontWeight: 600, color: "var(--text-muted)", marginBottom: 4, display: "block" }}>关注重点 (可选)</label>
                        <input
                            value={question}
                            onChange={(e) => setQuestion(e.target.value)}
                            placeholder="例如: 最近基本面有什么变化？"
                            style={{
                                width: "100%", padding: "8px 12px", borderRadius: 8,
                                border: "1px solid var(--border-primary)", background: "var(--bg-card)",
                                color: "var(--text-primary)", fontSize: 14, outline: "none",
                            }}
                        />
                    </div>
                </div>
                <button
                    onClick={handleAnalyze}
                    disabled={loading || !symbol.trim()}
                    style={{
                        padding: "10px 24px", borderRadius: 8, border: "none",
                        background: loading ? "var(--bg-secondary)" : "var(--accent-blue)",
                        color: loading ? "var(--text-muted)" : "#fff",
                        fontWeight: 600, cursor: loading ? "not-allowed" : "pointer", fontSize: 14,
                    }}
                >
                    {loading ? "🤖 7 位 Agent 并行分析中..." : "📊 开始分析"}
                </button>
            </div>

            {error && (
                <div style={{ padding: 12, background: "rgba(239,68,68,0.1)", borderRadius: 8, color: "var(--accent-red)", fontSize: 13, marginBottom: 16 }}>
                    ❌ {error}
                </div>
            )}

            {loading && (
                <div style={{ padding: 20, background: "var(--bg-card)", borderRadius: 12, border: "1px solid var(--border-primary)", textAlign: "center" }}>
                    <div style={{ fontSize: 32, marginBottom: 12 }}>🔬</div>
                    <div style={{ fontSize: 14, color: "var(--text-secondary)", marginBottom: 8 }}>7 Agent 并行图分析中</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                        📊财报 ⟂ 📰新闻 ⟂ 📈技术 → 🟢乐观 ⟂ 🔴悲观 → 🛡️风控 → 💼决策
                    </div>
                </div>
            )}

            {result && (
                <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                    {/* Agent trace */}
                    <div style={{ padding: 12, background: "var(--bg-secondary)", borderRadius: 12, border: "1px solid var(--border-primary)" }}>
                        <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-muted)", marginBottom: 8 }}>⚡ Agent 执行追踪</div>
                        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                            {result.agents.map((a, i) => (
                                <div key={i} style={{ padding: "4px 8px", borderRadius: 6, background: "var(--bg-card)", border: "1px solid var(--border-primary)", fontSize: 11 }}>
                                    <span style={{ fontWeight: 600 }}>{a.label}</span>
                                    <span style={{ color: "var(--text-muted)", marginLeft: 4 }}>{(a.latency_ms / 1000).toFixed(1)}s</span>
                                </div>
                            ))}
                        </div>
                    </div>

                    {/* Phase 1: Research (3-col) */}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12 }}>
                        {["financial", "news", "technical"].map((k) => result.reports[k] && (
                            <ReportSection key={k} title={REPORT_LABELS[k] || k} content={result.reports[k]} />
                        ))}
                    </div>

                    {/* Phase 2: Debate (2-col) */}
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                        {["bull", "bear"].map((k) => result.reports[k] && (
                            <ReportSection key={k} title={REPORT_LABELS[k] || k} content={result.reports[k]} />
                        ))}
                    </div>

                    {/* Phase 3: Risk + Decision */}
                    {result.reports.risk_officer && <ReportSection title="🛡️ 首席风险官" content={result.reports.risk_officer} />}
                    {result.reports.portfolio_manager && <ReportSection title="💼 投资经理 (最终决策)" content={result.reports.portfolio_manager} accent />}
                </div>
            )}
        </div>
    );
}

// ─────────────────── Shared Components ───────────────────

function InfoCard({ label, value }: { label: string; value: string }) {
    return (
        <div style={{ padding: "8px 12px", background: "var(--bg-secondary)", borderRadius: 8 }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 2 }}>{label}</div>
            <div style={{ fontSize: 14, fontWeight: 600, color: "var(--accent-cyan)" }}>{value}</div>
        </div>
    );
}

function ReportSection({ title, content, accent }: { title: string; content: string; accent?: boolean }) {
    return (
        <div style={{
            padding: 20, borderRadius: 12, background: "var(--bg-card)",
            border: accent ? "1px solid var(--accent-cyan)" : "1px solid var(--border-primary)",
        }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: accent ? "var(--accent-cyan)" : "var(--text-primary)", marginBottom: 12 }}>
                {title}
            </h3>
            <div style={{ fontSize: 14, lineHeight: 1.8, color: "var(--text-secondary)", whiteSpace: "pre-wrap" }}>
                {content}
            </div>
        </div>
    );
}
