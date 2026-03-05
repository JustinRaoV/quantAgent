"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { fetchTaskList, deleteTask } from "@/modules/quant_task/api";
import type { TaskSummary } from "@/modules/quant_task/types";
import { formatChangePct, changeClass, formatDateTime } from "@/lib/format";
import { useToast } from "@/components/Toast";

const MODE_LABEL: Record<string, string> = {
    single: "单标的",
    batch: "批量",
    screener: "选股",
};

const STATUS_ICON: Record<string, string> = {
    queued: "⏳",
    running: "🔄",
    done: "✅",
    failed: "❌",
};

export default function TaskListPage() {
    const [tasks, setTasks] = useState<TaskSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [compareIds, setCompareIds] = useState<string[]>([]);
    const toast = useToast();

    useEffect(() => {
        let active = true;
        setLoading(true);
        fetchTaskList(50)
            .then((data) => active && setTasks(data.items ?? []))
            .catch((err: unknown) => active && setError(err instanceof Error ? err.message : "加载失败"))
            .finally(() => active && setLoading(false));
        return () => { active = false; };
    }, []);

    const handleDelete = async (taskID: string) => {
        if (!confirm("确定要删除此回测记录吗？")) return;

        // Optimistic UI update
        const previousTasks = [...tasks];
        setTasks(tasks.filter(t => t.task_id !== taskID));

        try {
            await deleteTask(taskID);
            toast.success("回测记录已删除");
        } catch (err) {
            toast.error(`删除失败: ${err instanceof Error ? err.message : String(err)}`);
            setTasks(previousTasks); // Revert on failure
        }
    };

    return (
        <div className="animate-fade-in" style={{ display: "grid", gap: 16 }}>
            {/* Header */}
            <section className="card" style={{ background: "linear-gradient(135deg, #0d1f2d 0%, #1a3a52 100%)" }}>
                <div style={{ fontSize: 11, opacity: 0.7, textTransform: "uppercase", letterSpacing: 2 }}>历史记录</div>
                <h2 style={{ marginTop: 8, fontSize: 26, fontWeight: 800 }}>我的回测任务</h2>
                <p style={{ marginTop: 6, color: "var(--text-secondary)" }}>
                    查看所有历史回测与选股任务，点击任务查看详细结果。
                </p>
                <div style={{ marginTop: 12, display: "flex", gap: 12, alignItems: "center" }}>
                    <Link href="/quant/tasks/new" className="btn btn-primary" style={{ padding: "10px 20px", display: "inline-block" }}>
                        🚀 创建新任务
                    </Link>
                    {compareIds.length >= 2 && (
                        <button
                            className="btn btn-secondary"
                            style={{ padding: "10px 20px", fontSize: 13 }}
                            onClick={() => {
                                const url = `/quant/tasks/${compareIds[0]}?compare=${compareIds.slice(1).join(",")}`;
                                window.open(url, "_blank");
                            }}
                        >
                            📊 对比选中 ({compareIds.length}) 个任务
                        </button>
                    )}
                </div>
            </section>

            {/* Task table */}
            <section className="glass-panel" style={{ padding: 0, overflow: "hidden" }}>
                {loading && (
                    <div style={{ display: "grid", gap: 1 }}>
                        {[1, 2, 3, 4, 5].map((i) => (
                            <div key={i} className="skeleton" style={{ height: 58, borderRadius: 0 }} />
                        ))}
                    </div>
                )}

                {!loading && error && (
                    <div style={{ padding: 24, color: "var(--text-muted)", textAlign: "center" }}>
                        <div style={{ fontSize: 28, marginBottom: 8 }}>📡</div>
                        <div>后端未连接：{error}</div>
                        <div style={{ fontSize: 12, marginTop: 4, color: "var(--text-muted)" }}>
                            启动网关后刷新页面即可看到历史任务
                        </div>
                    </div>
                )}

                {!loading && !error && tasks.length === 0 && (
                    <div style={{ padding: 40, textAlign: "center", color: "var(--text-muted)" }}>
                        <div style={{ fontSize: 36, marginBottom: 12 }}>📋</div>
                        <div style={{ marginBottom: 16 }}>暂无历史任务</div>
                        <Link
                            href="/quant/tasks/new"
                            className="btn btn-primary"
                            style={{ padding: "10px 24px", display: "inline-block", fontSize: 14 }}
                        >
                            🚀 立即创建第一个回测
                        </Link>
                        <div style={{ marginTop: 10, fontSize: 12, color: "var(--text-muted)" }}>
                            试试 "双均线交叉" 策略搭配贵州茅台 (600519.SH)
                        </div>
                    </div>
                )}

                {!loading && !error && tasks.length > 0 && (
                    <table style={{ width: "100%", borderCollapse: "collapse" }}>
                        <thead>
                            <tr style={{ borderBottom: "1px solid var(--border-primary)", background: "rgba(255,255,255,0.03)" }}>
                                {["", "状态", "策略", "标的", "周期", "模式", "总收益", "创建时间", "操作"].map((h) => (
                                    <th key={h} style={{ padding: "10px 14px", fontSize: 11, fontWeight: 700, letterSpacing: 0.5, color: "var(--text-muted)", textAlign: "left", textTransform: "uppercase", whiteSpace: "nowrap" }}>{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {tasks.map((t, i) => (
                                <tr
                                    key={t.task_id}
                                    style={{ borderBottom: "1px solid var(--border-primary)", background: i % 2 === 0 ? "transparent" : "rgba(255,255,255,0.01)" }}
                                >
                                    <td style={{ padding: "12px 8px 12px 14px", width: 32 }}>
                                        {t.status === "done" && (
                                            <input
                                                type="checkbox"
                                                checked={compareIds.includes(t.task_id)}
                                                onChange={(e) => {
                                                    setCompareIds((prev) =>
                                                        e.target.checked
                                                            ? [...prev, t.task_id]
                                                            : prev.filter((id) => id !== t.task_id)
                                                    );
                                                }}
                                                style={{ cursor: "pointer" }}
                                                title="选中以对比"
                                            />
                                        )}
                                    </td>
                                    <td style={{ padding: "12px 14px", whiteSpace: "nowrap" }}>
                                        <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                                            <span>{STATUS_ICON[t.status] ?? "?"}</span>
                                            <span style={{ fontSize: 12, color: t.status === "done" ? "var(--accent-green)" : t.status === "failed" ? "var(--accent-red)" : "var(--text-secondary)" }}>
                                                {t.status}
                                            </span>
                                            {t.status === "running" && (
                                                <span style={{ fontSize: 11, color: "var(--accent-cyan)" }}>{t.progress}%</span>
                                            )}
                                        </span>
                                    </td>
                                    <td style={{ padding: "12px 14px", fontSize: 13 }}>
                                        <div style={{ fontWeight: 600 }}>{t.strategy_name || t.preset_id || "—"}</div>
                                    </td>
                                    <td style={{ padding: "12px 14px", fontSize: 13, fontWeight: 600, color: "var(--accent-cyan)" }}>
                                        {t.symbol || "—"}
                                    </td>
                                    <td style={{ padding: "12px 14px", fontSize: 12, color: "var(--text-muted)" }}>{t.interval || "—"}</td>
                                    <td style={{ padding: "12px 14px" }}>
                                        <span className="tag" style={{ fontSize: 11 }}>{MODE_LABEL[t.mode] ?? t.mode}</span>
                                    </td>
                                    <td style={{ padding: "12px 14px", fontWeight: 700 }}>
                                        {t.status === "done" ? (
                                            <span className={changeClass(t.total_return)}>{formatChangePct(t.total_return)}</span>
                                        ) : <span style={{ color: "var(--text-muted)" }}>—</span>}
                                    </td>
                                    <td style={{ padding: "12px 14px", fontSize: 12, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                                        {formatDateTime(t.created_at)}
                                    </td>
                                    <td style={{ padding: "12px 14px" }}>
                                        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                                            <Link
                                                href={`/quant/tasks/${t.task_id}`}
                                                className="btn"
                                                style={{ fontSize: 12, padding: "4px 10px", background: "rgba(6,182,212,0.1)", color: "var(--accent-cyan)", border: "1px solid rgba(6,182,212,0.3)", borderRadius: 6 }}
                                            >
                                                查看详情 →
                                            </Link>
                                            <button
                                                onClick={() => handleDelete(t.task_id)}
                                                className="btn"
                                                style={{ fontSize: 12, padding: "4px 8px", background: "rgba(239,68,68,0.1)", color: "var(--accent-red)", border: "1px solid rgba(239,68,68,0.3)", borderRadius: 6, cursor: "pointer" }}
                                                title="删除记录"
                                            >
                                                🗑️
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                )}
            </section>
        </div>
    );
}
