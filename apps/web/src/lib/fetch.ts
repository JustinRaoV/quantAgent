/**
 * Shared fetch helper. Single-user mode — no auth token logic.
 * Stage 1.6 will add an env-token middleware on the gateway.
 */
const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8080";

export { API_BASE };

export async function fetchWithAuth(url: string, options: RequestInit = {}): Promise<Response> {
    return fetch(url, options);
}
