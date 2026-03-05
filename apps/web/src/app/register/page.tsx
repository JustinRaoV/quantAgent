"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { register } from "@/modules/auth/api";
import { setToken } from "@/lib/fetch";

export default function RegisterPage() {
    const router = useRouter();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(false);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setError("");

        if (password !== confirmPassword) {
            setError("Passwords do not match");
            return;
        }
        if (password.length < 6) {
            setError("Password must be at least 6 characters");
            return;
        }

        setLoading(true);
        try {
            const data = await register(username, password);
            setToken(data.token);
            localStorage.setItem("user", JSON.stringify(data.user));
            router.push("/");
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : "Registration failed");
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="login-container">
            <div className="blob blob-1"></div>
            <div className="blob blob-2"></div>
            <div className="blob blob-3"></div>

            <div className="glass-panel animate-slide-up">
                <div className="login-header">
                    <div className="login-logo">
                        <span className="logo-icon">Q</span>
                    </div>
                    <h2>Create Account</h2>
                    <p>Join QuantAgent Platform</p>
                </div>

                <form onSubmit={handleSubmit} className="login-form">
                    <div className="input-group">
                        <label>Username</label>
                        <input
                            type="text"
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            className="glass-input"
                            placeholder="Choose a username (3-50 chars)"
                            minLength={3}
                            maxLength={50}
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
                            placeholder="At least 6 characters"
                            minLength={6}
                            required
                        />
                    </div>
                    <div className="input-group" style={{ marginTop: 20 }}>
                        <label>Confirm Password</label>
                        <input
                            type="password"
                            value={confirmPassword}
                            onChange={(e) => setConfirmPassword(e.target.value)}
                            className="glass-input"
                            placeholder="Confirm your password"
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
                            "Create Account"
                        )}
                    </button>

                    <p style={{ textAlign: "center", marginTop: 16, color: "var(--text-secondary)", fontSize: 14 }}>
                        Already have an account?{" "}
                        <Link href="/login" style={{ color: "var(--primary)", textDecoration: "none" }}>
                            Sign In
                        </Link>
                    </p>
                </form>
            </div>
        </div>
    );
}
