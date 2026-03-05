"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { login } from "@/modules/auth/api";
import { setToken } from "@/lib/fetch";

export default function LoginPage() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");
        setLoading(true);

        try {
            const data = await login(username, password);
            setToken(data.token);
            localStorage.setItem("user", JSON.stringify(data.user));
            const redirect = searchParams.get("redirect") || "/";
            router.push(redirect);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : "Login failed");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="login-container">
            {/* Animated Background Blobs */}
            <div className="blob blob-1"></div>
            <div className="blob blob-2"></div>
            <div className="blob blob-3"></div>

            <div className="glass-panel animate-slide-up">
                <div className="login-header">
                    <div className="login-logo">
                        <span className="logo-icon">Q</span>
                    </div>
                    <h2>Welcome Back</h2>
                    <p>QuantAgent v3 Platform</p>
                </div>

                <form onSubmit={handleSubmit} className="login-form">
                    <div className="input-group">
                        <label>Username</label>
                        <input
                            type="text"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            className="glass-input"
                            placeholder="Enter your username"
                            required
                        />
                    </div>
                    <div className="input-group" style={{ marginTop: 20 }}>
                        <label>Password</label>
                        <input
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="glass-input"
                            placeholder="Enter your password"
                            required
                        />
                    </div>

                    {error && (
                        <div className="login-error animate-fade-in">
                            <span className="error-icon">⚠️</span> {error}
                        </div>
                    )}

                    <button
                        type="submit"
                        className={`glass-btn ${loading ? 'loading' : ''}`}
                        disabled={loading}
                        style={{ marginTop: 32 }}
                    >
                        {loading ? (
                            <span className="spinner"></span>
                        ) : (
                            "Sign In"
                        )}
                    </button>

                    <p style={{ textAlign: "center", marginTop: 16, color: "var(--text-secondary)", fontSize: 14 }}>
                        Don&apos;t have an account?{" "}
                        <Link href="/register" style={{ color: "var(--primary)", textDecoration: "none" }}>
                            Create Account
                        </Link>
                    </p>
                </form>
            </div>
        </div>
    );
}
