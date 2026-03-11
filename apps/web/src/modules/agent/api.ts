import { API_BASE, getToken } from "@/lib/fetch";

function authHeaders(): Record<string, string> {
    const token = getToken();
    const h: Record<string, string> = { "Content-Type": "application/json" };
    if (token) h["Authorization"] = `Bearer ${token}`;
    return h;
}

/* ── Strategy Agent ── */
export interface StrategyResult {
    preset_id: string;
    strategy_name: string;
    explanation: string;
    params: Record<string, unknown>;
    symbols: string[];
    interval: string;
    auto_execute: boolean;
}

export async function resolveStrategy(prompt: string, symbol?: string): Promise<StrategyResult> {
    const res = await fetch(`${API_BASE}/api/v1/agent/strategy`, {
        method: "POST", headers: authHeaders(),
        body: JSON.stringify({ user_prompt: prompt, symbol: symbol || "", interval: "1d" }),
    });
    if (!res.ok) throw new Error(`Strategy agent error: ${res.status}`);
    return res.json();
}

/* ── Stock Analysis (Multi-Agent Parallel Graph + Debate) ── */
export interface AgentStep {
    agent: string;
    task: string;
    output: string;
    latency_ms: number;
}

export interface AnalysisResult {
    symbol: string;
    fundamental: string;       // 基本面分析
    technical: string;         // 技术面分析
    final_report: string;
    revision_count: number;    // 主持人要求修改次数
    agents: AgentStep[];
}

export async function analyzeStock(symbol: string, question?: string): Promise<AnalysisResult> {
    const res = await fetch(`${API_BASE}/api/v1/agent/analyze`, {
        method: "POST", headers: authHeaders(),
        body: JSON.stringify({ symbol, question: question || "" }),
    });
    if (!res.ok) throw new Error(`Analysis error: ${res.status}`);
    return res.json();
}

/* ── Chat ── */
export interface ChatMessage { role: "user" | "assistant"; content: string; }
export interface ChatResult { reply: string; actions?: { type: string; label: string; data: Record<string, string> }[]; }

export async function agentChat(messages: ChatMessage[]): Promise<ChatResult> {
    const res = await fetch(`${API_BASE}/api/v1/agent/chat`, {
        method: "POST", headers: authHeaders(),
        body: JSON.stringify({ messages }),
    });
    if (!res.ok) throw new Error(`Chat error: ${res.status}`);
    const data = await res.json();
    return data.data ?? data;
}
