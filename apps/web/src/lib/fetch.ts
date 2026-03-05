/**
 * Shared authenticated fetch helper.
 * Automatically injects JWT token from localStorage into all outgoing requests.
 * If token is missing or expired (401), redirects to /login.
 */
const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8080";

export { API_BASE };

export function getToken(): string | null {
    if (typeof window === "undefined") return null;
    return localStorage.getItem("token");
}

export function setToken(token: string): void {
    localStorage.setItem("token", token);
}

export function clearToken(): void {
    localStorage.removeItem("token");
    localStorage.removeItem("user");
}

export async function fetchWithAuth(url: string, options: RequestInit = {}): Promise<Response> {
    const token = getToken();
    const headers = new Headers(options.headers || {});

    if (token) {
        headers.set("Authorization", `Bearer ${token}`);
    }

    const response = await fetch(url, {
        ...options,
        headers,
    });

    // If unauthorized, redirect to login
    if (response.status === 401 && typeof window !== "undefined") {
        clearToken();
        window.location.href = "/login";
        throw new Error("Session expired, redirecting to login");
    }

    return response;
}
