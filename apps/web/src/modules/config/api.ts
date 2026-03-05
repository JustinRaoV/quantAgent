import type { ConfigItem, GetConfigsResponse, SetConfigsRequest } from "./types";
import { API_BASE, fetchWithAuth } from "@/lib/fetch";

async function extractError(response: Response, fallback: string): Promise<never> {
    let message = fallback;
    try {
        const payload = await response.json() as { error?: string };
        if (payload.error) message = payload.error;
    } catch { }
    throw new Error(message);
}

export async function fetchAllConfigs(): Promise<ConfigItem[]> {
    const response = await fetchWithAuth(`${API_BASE}/api/v1/config`, {
        cache: "no-store",
    });

    if (!response.ok) {
        await extractError(response, `fetch configs failed: ${response.status}`);
    }

    const body = (await response.json()) as GetConfigsResponse;
    return body.data.configs;
}

export async function setConfigs(configs: ConfigItem[]): Promise<void> {
    const payload: SetConfigsRequest = { configs };
    const response = await fetchWithAuth(`${API_BASE}/api/v1/config`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
        },
        body: JSON.stringify(payload)
    });

    if (!response.ok) {
        await extractError(response, `set configs failed: ${response.status}`);
    }
}
