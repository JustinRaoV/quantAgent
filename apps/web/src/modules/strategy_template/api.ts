import { API_BASE, fetchWithAuth } from "@/lib/fetch";

// --------------- Strategy Template Types ---------------

export interface StrategyTemplate {
    id: string;
    user_id: string;
    name: string;
    preset_id?: string;
    strategy_text?: string;
    symbols?: string[];
    interval?: string;
    params?: Record<string, unknown>;
    created_at: number;
    updated_at: number;
}

export interface SaveTemplateRequest {
    name: string;
    preset_id?: string;
    strategy_text?: string;
    symbols?: string[];
    interval?: string;
    params?: Record<string, unknown>;
}

// --------------- API Functions ---------------

export async function saveStrategyTemplate(req: SaveTemplateRequest): Promise<StrategyTemplate> {
    const response = await fetchWithAuth(`${API_BASE}/api/v1/strategy_templates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
    });
    if (!response.ok) {
        throw new Error(`save template failed: ${response.status}`);
    }
    const body = (await response.json()) as { data: StrategyTemplate };
    return body.data;
}

export async function listStrategyTemplates(limit = 20): Promise<{ items: StrategyTemplate[]; total: number }> {
    const response = await fetchWithAuth(`${API_BASE}/api/v1/strategy_templates?limit=${limit}`, {
        cache: "no-store",
    });
    if (!response.ok) {
        throw new Error(`list templates failed: ${response.status}`);
    }
    const body = (await response.json()) as { data: { items: StrategyTemplate[]; total: number } };
    return body.data;
}

export async function deleteStrategyTemplate(templateID: string): Promise<void> {
    const response = await fetchWithAuth(`${API_BASE}/api/v1/strategy_templates/${encodeURIComponent(templateID)}`, {
        method: "DELETE",
    });
    if (!response.ok) {
        throw new Error(`delete template failed: ${response.status}`);
    }
}
