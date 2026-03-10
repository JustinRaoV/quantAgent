import { API_BASE, getToken } from "@/lib/fetch";

function authHeaders(): Record<string, string> {
    const token = getToken();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    return headers;
}

/* ---- Strategy Agent ---- */
export interface StrategyResult {
    preset_id: string;
    strategy_name: string;
    explanation: string;
    params: Record<string, unknown>;
    symbols: string[];
    interval: string;
    auto_execute: boolean;
}

export async function resolveStrategy(userPrompt: string, symbol?: string): Promise<StrategyResult> {
    const res = await fetch(`${API_BASE}/api/v1/agent/strategy`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ user_prompt: userPrompt, symbol: symbol || "", interval: "1d" }),
    });
    if (!res.ok) throw new Error(`Strategy agent error: ${res.status}`);
    const data = await res.json();
    return data.data ?? data;
}

/* ---- Stock Analysis Agent ---- */
export interface AgentStep {
    agent: string;
    task: string;
    output: string;
    latency_ms: number;
}

export interface AnalysisResult {
    symbol: string;
    research_report: string;
    technical_report: string;
    final_report: string;
    agents: AgentStep[];
}

export async function analyzeStock(symbol: string, question?: string): Promise<AnalysisResult> {
    const res = await fetch(`${API_BASE}/api/v1/agent/analyze`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ symbol, question: question || "" }),
    });
    if (!res.ok) throw new Error(`Analysis agent error: ${res.status}`);
    const data = await res.json();
    return data.data ?? data;
}

/* ---- Chat Agent ---- */
export interface ChatMessage {
    role: "user" | "assistant" | "system";
    content: string;
}

export interface ChatAction {
    type: string;
    label: string;
    data: Record<string, string>;
}

export interface ChatResult {
    reply: string;
    actions?: ChatAction[];
}

export async function agentChat(messages: ChatMessage[]): Promise<ChatResult> {
    const res = await fetch(`${API_BASE}/api/v1/agent/chat`, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ messages, mode: "chat" }),
    });
    if (!res.ok) throw new Error(`Chat agent error: ${res.status}`);
    const data = await res.json();
    return data.data ?? data;
}
