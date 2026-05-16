"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV_ITEMS = [
    { href: "/", label: "概览", icon: "📊", exact: true },
    { href: "/decisions", label: "决策日志", icon: "🧠", match: "/decisions" },
    { href: "/portfolio", label: "组合持仓", icon: "💼", match: "/portfolio" },
];

export function Sidebar() {
    const pathname = usePathname();

    return (
        <aside className="sidebar">
            {/* Brand */}
            <div className="sidebar-brand">
                <h1>QuantAgent</h1>
                <p>智能量化平台</p>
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

            <div style={{ padding: "16px 20px", borderTop: "1px solid var(--border-primary)", marginTop: "auto" }}>
                <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center" }}>
                    QuantAgent v3.0
                </div>
            </div>
        </aside>
    );
}
