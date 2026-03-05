"use client";

/**
 * Strategy Templates Page — 我的策略模板
 *
 * Lists saved templates with load-into-backtest and delete actions.
 * Templates are created from the backtest result page ("save as template").
 */

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { listStrategyTemplates, deleteStrategyTemplate, type StrategyTemplate } from "@/modules/strategy_template/api";
import { useToast } from "@/components/Toast";

function formatDate(unix: number): string {
    if (!unix) return "-";
    return new Date(unix * 1000).toLocaleString("zh-CN", {
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit",
    });
}

export default function StrategyTemplatesPage() {
    const router = useRouter();
    const toast = useToast();
    const [templates, setTemplates] = useState<StrategyTemplate[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;
        setLoading(true);
        listStrategyTemplates(50)
            .then((data) => active && setTemplates(data.items ?? []))
            .catch((err: unknown) => active && setError(err instanceof Error ? err.message : "加载失败"))
            .finally(() => active && setLoading(false));
        return () => { active = false; };
    }, []);

    const handleDelete = async (id: string) => {
        if (!confirm("确定删除此策略模板？")) return;
        const prev = [...templates];
        setTemplates(templates.filter((t) => t.id !== id));
        try {
            await deleteStrategyTemplate(id);
            toast.success("模板已删除");
        } catch (err) {
            toast.error(`删除失败: ${err instanceof Error ? err.message : String(err)}`);
            setTemplates(prev);
        }
    };

    const handleUseTemplate = (t: StrategyTemplate) => {
        // Store template in sessionStorage so CreateTaskForm can pick it up
        sessionStorage.setItem("template_preset", JSON.stringify({
            preset_id: t.preset_id,
            strategy_text: t.strategy_text,
            symbols: t.symbols,
            interval: t.interval,
            params: t.params,
        }));
        router.push("/quant/tasks/new");
        toast.success(`已加载模板: ${t.name}`);
    };

    return (
        <div className="animate-fade-in" style={{ display: "grid", gap: 16 }}>
            {/* Header */}
            <section className="card" style={{ background: "linear-gradient(135deg, #1a1a3e 0%, #2d1f4e 100%)" }}>
                <div style={{ fontSize: 11, opacity: 0.7, textTransform: "uppercase", letterSpacing: 2 }}>Templates</div>
                <h2 style={{ marginTop: 8, fontSize: 26, fontWeight: 800 }}>📑 我的策略模板</h2>
                <p style={{ marginTop: 6, color: "var(--text-secondary)" }}>
                    保存成功的策略配置，一键复用到新的回测任务
                </p>
            </section>

            {/* Content */}
            {loading ? (
                <div className="card" style={{ textAlign: "center", padding: 60, color: "var(--text-muted)" }}>
                    <div className="spinner" style={{ margin: "0 auto 16px" }} />
                    加载中...
                </div>
            ) : error ? (
                <div className="card" style={{ textAlign: "center", padding: 40, color: "var(--accent-red)" }}>
                    ❌ {error}
                </div>
            ) : templates.length === 0 ? (
                <div className="card" style={{ textAlign: "center", padding: 60 }}>
                    <div style={{ fontSize: 48, marginBottom: 16 }}>📭</div>
                    <h3 style={{ fontSize: 18, fontWeight: 700 }}>暂无保存的模板</h3>
                    <p style={{ marginTop: 8, color: "var(--text-muted)", fontSize: 14 }}>
                        在回测结果页面点击「保存为模板」来创建你的第一个策略模板
                    </p>
                    <button
                        className="btn btn-primary"
                        style={{ marginTop: 20, padding: "10px 20px" }}
                        onClick={() => router.push("/quant/tasks/new")}
                    >
                        🚀 创建新回测
                    </button>
                </div>
            ) : (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 12 }}>
                    {templates.map((t) => (
                        <div key={t.id} className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                                <div>
                                    <h4 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>{t.name}</h4>
                                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
                                        {formatDate(t.updated_at)}
                                    </div>
                                </div>
                                {t.preset_id && (
                                    <span className="tag" style={{ fontSize: 10 }}>{t.preset_id}</span>
                                )}
                            </div>

                            {t.strategy_text && (
                                <p style={{ fontSize: 13, color: "var(--text-secondary)", lineHeight: 1.5, margin: 0 }}>
                                    {t.strategy_text.length > 100 ? t.strategy_text.slice(0, 100) + "..." : t.strategy_text}
                                </p>
                            )}

                            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                                {t.symbols?.slice(0, 5).map((s) => (
                                    <span key={s} className="tag" style={{ fontSize: 11 }}>{s}</span>
                                ))}
                                {(t.symbols?.length ?? 0) > 5 && (
                                    <span className="tag" style={{ fontSize: 11, opacity: 0.6 }}>+{t.symbols!.length - 5}</span>
                                )}
                                {t.interval && <span className="tag" style={{ fontSize: 11, background: "rgba(20,184,166,0.15)" }}>{t.interval}</span>}
                            </div>

                            <div style={{ display: "flex", gap: 8, marginTop: "auto" }}>
                                <button
                                    className="btn btn-primary"
                                    style={{ flex: 1, padding: "8px 12px", fontSize: 13 }}
                                    onClick={() => handleUseTemplate(t)}
                                >
                                    使用此模板
                                </button>
                                <button
                                    className="btn btn-secondary"
                                    style={{ padding: "8px 12px", fontSize: 13, color: "var(--accent-red)" }}
                                    onClick={() => handleDelete(t.id)}
                                >
                                    删除
                                </button>
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
