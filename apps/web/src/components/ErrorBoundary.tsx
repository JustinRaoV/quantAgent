"use client";

import React, { Component, type ErrorInfo, type ReactNode } from "react";

interface Props {
    children: ReactNode;
    fallback?: ReactNode;
}

interface State {
    hasError: boolean;
    error: Error | null;
}

/**
 * Global error boundary that prevents single-component crashes
 * from taking down the entire page.
 */
export class ErrorBoundary extends Component<Props, State> {
    constructor(props: Props) {
        super(props);
        this.state = { hasError: false, error: null };
    }

    static getDerivedStateFromError(error: Error): State {
        return { hasError: true, error };
    }

    componentDidCatch(error: Error, errorInfo: ErrorInfo) {
        console.error("[ErrorBoundary]", error, errorInfo);
    }

    render() {
        if (this.state.hasError) {
            if (this.props.fallback) {
                return this.props.fallback;
            }
            return (
                <div style={{
                    padding: "40px 24px",
                    textAlign: "center",
                    color: "var(--text-secondary, #898989)",
                }}>
                    <div style={{ fontSize: 48, marginBottom: 16 }}>⚠️</div>
                    <h3 style={{ color: "var(--text-primary, #e0e0e0)", margin: "0 0 8px" }}>
                        Something went wrong
                    </h3>
                    <p style={{ fontSize: 14, margin: "0 0 24px" }}>
                        {this.state.error?.message || "An unexpected error occurred"}
                    </p>
                    <button
                        onClick={() => this.setState({ hasError: false, error: null })}
                        style={{
                            padding: "8px 20px",
                            borderRadius: 8,
                            border: "1px solid var(--border-color, #333)",
                            background: "var(--card-bg, #1a1a2e)",
                            color: "var(--text-primary, #e0e0e0)",
                            cursor: "pointer",
                            fontSize: 14,
                        }}
                    >
                        Try Again
                    </button>
                </div>
            );
        }

        return this.props.children;
    }
}
