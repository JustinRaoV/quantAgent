"use client";

/**
 * ErrorBanner — 用户友好的错误提示组件
 *
 * 将原始技术错误转换为散户能理解的中文消息，
 * 同时将原始错误保留在 console 中供开发者排查。
 */

interface ErrorBannerProps {
    /** 用户可见的友好错误消息 */
    message: string;
    /** 原始技术错误（仅 console.warn，不展示给用户） */
    detail?: string;
    /** 可选重试回调 */
    onRetry?: () => void;
    /** 图标，默认 ⚠️ */
    icon?: string;
}

/** 将常见后端错误翻译为用户友好消息 */
export function friendlyError(raw: string): string {
    if (!raw) return "发生未知错误，请稍后重试";
    const lower = raw.toLowerCase();
    if (lower.includes("eof") || lower.includes("connection refused") || lower.includes("network"))
        return "数据源连接异常，请稍后重试或检查网络";
    if (lower.includes("timeout"))
        return "数据加载超时，请稍后刷新页面";
    if (lower.includes("api limit") || lower.includes("rate limit") || lower.includes("429"))
        return "请求过于频繁，请稍等片刻再试";
    if (lower.includes("404") || lower.includes("not found"))
        return "未找到请求的数据";
    if (lower.includes("401") || lower.includes("unauthorized") || lower.includes("token"))
        return "登录已过期，请重新登录";
    if (lower.includes("500") || lower.includes("internal server"))
        return "服务器内部错误，请稍后重试";
    // 如果没有匹配到模式，但消息包含 URL 或技术路径，则隐藏
    if (raw.includes("http://") || raw.includes("https://"))
        return "数据加载失败，请刷新页面重试";
    return raw;
}

export function ErrorBanner({ message, detail, onRetry, icon = "⚠️" }: ErrorBannerProps) {
    // 将原始技术细节输出到控制台
    if (detail) {
        console.warn("[QuantAgent Error Detail]", detail);
    }

    return (
        <div
            style={{
                padding: "16px 20px",
                background: "rgba(239, 68, 68, 0.06)",
                border: "1px solid rgba(239, 68, 68, 0.2)",
                borderRadius: 10,
                display: "flex",
                alignItems: "center",
                gap: 12,
            }}
        >
            <span style={{ fontSize: 22, flexShrink: 0 }}>{icon}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5 }}>
                    {message}
                </div>
            </div>
            {onRetry && (
                <button
                    onClick={onRetry}
                    className="btn"
                    style={{
                        fontSize: 12,
                        padding: "6px 16px",
                        background: "rgba(6,182,212,0.1)",
                        color: "var(--accent-cyan)",
                        border: "1px solid rgba(6,182,212,0.3)",
                        borderRadius: 6,
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                        flexShrink: 0,
                    }}
                >
                    🔄 重试
                </button>
            )}
        </div>
    );
}
