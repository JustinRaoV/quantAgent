"use client";

import { createContext, useCallback, useContext, useState } from "react";

/**
 * Toast — 全局轻量级消息通知
 *
 * 用法:
 *   1. 在 layout.tsx 中包裹 <ToastProvider>
 *   2. 在任意组件中 const toast = useToast()
 *   3. toast.success("操作成功") 或 toast.error("操作失败")
 */

type ToastType = "success" | "error" | "info";

interface ToastItem {
    id: number;
    message: string;
    type: ToastType;
}

interface ToastContextValue {
    success: (message: string) => void;
    error: (message: string) => void;
    info: (message: string) => void;
}

const ToastContext = createContext<ToastContextValue>({
    success: () => { },
    error: () => { },
    info: () => { },
});

export function useToast(): ToastContextValue {
    return useContext(ToastContext);
}

let nextId = 0;

export function ToastProvider({ children }: { children: React.ReactNode }) {
    const [toasts, setToasts] = useState<ToastItem[]>([]);

    const push = useCallback((message: string, type: ToastType) => {
        const id = ++nextId;
        setToasts((prev) => [...prev, { id, message, type }]);
        setTimeout(() => {
            setToasts((prev) => prev.filter((t) => t.id !== id));
        }, 3000);
    }, []);

    const success = useCallback((m: string) => push(m, "success"), [push]);
    const error = useCallback((m: string) => push(m, "error"), [push]);
    const info = useCallback((m: string) => push(m, "info"), [push]);

    const COLORS: Record<ToastType, { bg: string; border: string; icon: string }> = {
        success: { bg: "rgba(34,197,94,0.1)", border: "rgba(34,197,94,0.3)", icon: "✅" },
        error: { bg: "rgba(239,68,68,0.1)", border: "rgba(239,68,68,0.3)", icon: "❌" },
        info: { bg: "rgba(6,182,212,0.1)", border: "rgba(6,182,212,0.3)", icon: "ℹ️" },
    };

    return (
        <ToastContext.Provider value={{ success, error, info }}>
            {children}
            {/* Toast container — fixed top-right */}
            <div
                style={{
                    position: "fixed",
                    top: 20,
                    right: 20,
                    zIndex: 9999,
                    display: "flex",
                    flexDirection: "column",
                    gap: 8,
                    pointerEvents: "none",
                }}
            >
                {toasts.map((t) => {
                    const c = COLORS[t.type];
                    return (
                        <div
                            key={t.id}
                            style={{
                                background: c.bg,
                                border: `1px solid ${c.border}`,
                                backdropFilter: "blur(12px)",
                                padding: "10px 18px",
                                borderRadius: 10,
                                fontSize: 13,
                                color: "var(--text-primary)",
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                animation: "fadeIn 0.2s ease-out",
                                pointerEvents: "auto",
                                boxShadow: "0 4px 24px rgba(0,0,0,0.3)",
                            }}
                        >
                            <span>{c.icon}</span>
                            <span>{t.message}</span>
                        </div>
                    );
                })}
            </div>
        </ToastContext.Provider>
    );
}
