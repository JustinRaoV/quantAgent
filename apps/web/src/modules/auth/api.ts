import type { LoginResponse } from "./types";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8080";

export async function login(username: string, password: string): Promise<LoginResponse["data"]> {
    const response = await fetch(`${API_BASE}/api/v1/auth/login`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ username, password })
    });

    if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error || `login failed: ${response.status}`);
    }

    const body = (await response.json()) as LoginResponse;
    return body.data;
}

export async function register(username: string, password: string): Promise<LoginResponse["data"]> {
    const response = await fetch(`${API_BASE}/api/v1/auth/register`, {
        method: "POST",
        headers: {
            "Content-Type": "application/json"
        },
        body: JSON.stringify({ username, password })
    });

    if (!response.ok) {
        const body = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(body.error || `registration failed: ${response.status}`);
    }

    const body = (await response.json()) as LoginResponse;
    return body.data;
}

