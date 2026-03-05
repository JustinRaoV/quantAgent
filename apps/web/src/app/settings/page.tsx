"use client";

import { useState, useEffect } from "react";
import { fetchAllConfigs, setConfigs } from "@/modules/config/api";
import type { ConfigItem } from "@/modules/config/types";

/** Grouped config schema — add new keys here to surface them in the UI. */
const CONFIG_SCHEMA: Array<{
    group: string;
    icon: string;
    description: string;
    fields: Array<{ key: string; label: string; placeholder: string; secret?: boolean; type?: string }>;
}> = [
        {
            group: "AI 模型配置",
            icon: "🤖",
            description: "配置 Doubao / ARK API，用于将自然语言策略描述映射到回测策略。",
            fields: [
                { key: "ARK_API_KEY", label: "API Key", placeholder: "输入您的 ARK API Key", secret: true },
                { key: "ARK_BASE_URL", label: "Base URL", placeholder: "https://ark.cn-beijing.volces.com/api/v3" },
                { key: "ARK_MODEL", label: "模型 Endpoint", placeholder: "ep-xxxx 或 doubao-pro 系列型号" },
            ],
        },
        {
            group: "回测默认参数",
            icon: "⚙️",
            description: "全局默认的资金、手续费等参数，在创建任务时可以覆盖。",
            fields: [
                { key: "DEFAULT_INITIAL_CASH", label: "初始资金 (¥)", placeholder: "1000000", type: "number" },
                { key: "DEFAULT_COMMISSION_RATE", label: "手续费率", placeholder: "0.0003", type: "number" },
                { key: "DEFAULT_SLIPPAGE_BP", label: "滑点 (BP)", placeholder: "2", type: "number" },
            ],
        },
        {
            group: "系统参数",
            icon: "🔧",
            description: "平台内部运行配置，一般不需要修改。",
            fields: [
                { key: "STAGE_SLEEP_MS", label: "阶段间隔 (ms)", placeholder: "1200", type: "number" },
            ],
        },
    ];

export default function SettingsPage() {
    const [configs, setConfigsState] = useState<ConfigItem[]>(() =>
        CONFIG_SCHEMA.flatMap((g) => g.fields.map((f) => ({ key: f.key, value: "" })))
    );
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState("");

    useEffect(() => {
        async function load() {
            try {
                const data = await fetchAllConfigs();
                if (data && data.length > 0) {
                    setConfigsState((prev) => {
                        const next = [...prev];
                        data.forEach((d) => {
                            const idx = next.findIndex((n) => n.key === d.key);
                            if (idx >= 0) next[idx] = { ...next[idx], value: d.value };
                            else next.push(d);
                        });
                        return next;
                    });
                }
            } catch (err: unknown) {
                console.error("fetch configs error", err);
            } finally {
                setLoading(false);
            }
        }
        load();
    }, []);

    const getValue = (key: string) => configs.find((c) => c.key === key)?.value ?? "";

    const handleChange = (key: string, value: string) =>
        setConfigsState((prev) => prev.map((c) => (c.key === key ? { ...c, value } : c)));

    const handleSave = async () => {
        setSaving(true);
        setMessage("");
        try {
            await setConfigs(configs.filter((c) => c.value.trim() !== ""));
            setMessage("✅ 配置保存成功！");
        } catch (err: unknown) {
            setMessage(`❌ ${err instanceof Error ? err.message : "保存失败"}`);
        } finally {
            setSaving(false);
        }
    };

    if (loading) {
        return (
            <div style={{ display: "grid", gap: 16 }}>
                {[1, 2, 3].map((i) => <div key={i} className="skeleton" style={{ height: 160, borderRadius: 12 }} />)}
            </div>
        );
    }

    return (
        <div className="animate-fade-in" style={{ display: "grid", gap: 20, maxWidth: 720 }}>
            <div>
                <h1 style={{ fontSize: 26, fontWeight: 800 }}>⚙️ 配置中心</h1>
                <p style={{ color: "var(--text-secondary)", marginTop: 6 }}>
                    管理平台配置与 AI 模型 API 密钥。所有配置均加密存储于后端数据库。
                </p>
            </div>

            {CONFIG_SCHEMA.map((group) => (
                <div key={group.group} className="glass-panel" style={{ padding: "20px 24px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 4 }}>
                        <span style={{ fontSize: 20 }}>{group.icon}</span>
                        <h2 style={{ fontSize: 16, fontWeight: 700 }}>{group.group}</h2>
                    </div>
                    <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 16 }}>{group.description}</p>

                    <div style={{ display: "grid", gap: 12 }}>
                        {group.fields.map((field) => (
                            <label key={field.key} className="label">
                                <span className="label-text">{field.label}</span>
                                <input
                                    type={field.secret ? "password" : (field.type ?? "text")}
                                    value={getValue(field.key)}
                                    onChange={(e) => handleChange(field.key, e.target.value)}
                                    placeholder={field.placeholder}
                                    className="input"
                                    style={{ maxWidth: 400 }}
                                    autoComplete="off"
                                />
                            </label>
                        ))}
                    </div>
                </div>
            ))}

            <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
                <button onClick={handleSave} disabled={saving} className="btn btn-primary" style={{ padding: "10px 24px" }}>
                    {saving ? "保存中..." : "💾 保存配置"}
                </button>
                {message && (
                    <span style={{ fontSize: 13, color: message.startsWith("✅") ? "var(--accent-green)" : "var(--accent-red)" }}>
                        {message}
                    </span>
                )}
            </div>
        </div>
    );
}
