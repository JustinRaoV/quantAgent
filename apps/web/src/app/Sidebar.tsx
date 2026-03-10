"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { clearToken } from "@/lib/fetch";
import { GlobalSearch } from "@/components/GlobalSearch";

const NAV_ITEMS = [
    { href: "/", label: "概览", icon: "📊", exact: true },
    { href: "/market/600519.SH?interval=1d", label: "行情中心", icon: "📈", match: "/market" },
    { href: "/quant/tasks/new", label: "AI 量化", icon: "🤖", match: "/quant/tasks/new" },
    { href: "/agent", label: "AI Agent", icon: "🧠", match: "/agent" },
    { href: "/quant/tasks", label: "我的回测", icon: "📋", match: "/quant/tasks", exact: false },
    { href: "/quant/templates", label: "策略模板", icon: "📑", match: "/quant/templates" },
    { href: "/settings", label: "配置中心", icon: "⚙️", match: "/settings" },
];

export function Sidebar() {
    const pathname = usePathname();
    const router = useRouter();
    const [username, setUsername] = useState<string>("");

    useEffect(() => {
        try {
            const raw = localStorage.getItem("user");
            if (raw) {
                const parsed = JSON.parse(raw) as { username?: string };
                setUsername(parsed.username ?? "");
            }
        } catch {
            // ignore malformed data
        }
    }, []);

    function handleLogout() {
        clearToken();
        router.push("/login");
    }

    return (
        <aside className="sidebar">
            {/* Brand */}
            <div className="sidebar-brand">
                <h1>QuantAgent</h1>
                <p>智能量化平台</p>
            </div>

            <div style={{ padding: "0 16px 16px" }}>
                <GlobalSearch />
            </div>

            {/* Navigation */}
            <nav className="sidebar-nav">
                {NAV_ITEMS.map((item) => {
                    const base = item.href.split("?")[0];
                    const isActive = item.exact ? pathname === "/" : pathname.startsWith(item.match ?? base);
                    return (
                        <Link
                            key={item.href}
                            href={item.href}
                            className={`sidebar-link${isActive ? " active" : ""}`}
                        >
                            <span className="sidebar-link-icon">{item.icon}</span>
                            {item.label}
                        </Link>
                    );
                })}
            </nav>

            {/* User info + logout */}
            <div style={{ padding: "16px 20px", borderTop: "1px solid var(--border-primary)", marginTop: "auto" }}>
                {username && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
                        <div
                            style={{
                                width: 28, height: 28, borderRadius: "50%",
                                background: "var(--accent-cyan)", color: "#0f172a",
                                display: "flex", alignItems: "center", justifyContent: "center",
                                fontWeight: 700, fontSize: 13, flexShrink: 0,
                            }}
                        >
                            {username[0].toUpperCase()}
                        </div>
                        <div>
                            <div style={{ fontSize: 13, fontWeight: 600, color: "var(--text-primary)" }}>{username}</div>
                            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>已登录</div>
                        </div>
                    </div>
                )}
                <button
                    onClick={handleLogout}
                    style={{
                        width: "100%", padding: "6px 0", background: "transparent",
                        border: "1px solid var(--border-primary)", borderRadius: 6,
                        color: "var(--text-muted)", fontSize: 12, cursor: "pointer",
                        transition: "color 0.2s, border-color 0.2s",
                    }}
                    onMouseOver={(e) => {
                        (e.currentTarget as HTMLButtonElement).style.color = "var(--accent-red)";
                        (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--accent-red)";
                    }}
                    onMouseOut={(e) => {
                        (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)";
                        (e.currentTarget as HTMLButtonElement).style.borderColor = "var(--border-primary)";
                    }}
                >
                    退出登录
                </button>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 8, textAlign: "center" }}>
                    QuantAgent v3.0
                </div>
            </div>
        </aside>
    );
}
