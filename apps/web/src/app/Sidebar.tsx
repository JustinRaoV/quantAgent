"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { GlobalSearch } from "@/components/GlobalSearch";

const NAV_ITEMS = [
    { href: "/", label: "概览", icon: "📊", exact: true },
    { href: "/market/600519.SH?interval=1d", label: "行情中心", icon: "📈", match: "/market" },
    { href: "/agent", label: "AI Agent", icon: "🧠", match: "/agent" },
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

            <div style={{ padding: "16px 20px", borderTop: "1px solid var(--border-primary)", marginTop: "auto" }}>
                <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center" }}>
                    QuantAgent v3.0
                </div>
            </div>
        </aside>
    );
}
