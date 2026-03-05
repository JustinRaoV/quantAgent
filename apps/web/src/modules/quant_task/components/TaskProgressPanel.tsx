"use client";

/**
 * TaskProgressPanel — 回测任务路由协调器
 *
 * 根据 taskID 分发到创建表单或结果展示组件:
 *   - taskID === "new" → CreateTaskForm
 *   - 否则 → 拉取任务状态 → 展示进度 + 结果
 *
 * V7.1 重构: 从 830 行瘦身为 ~120 行的路由协调器。
 * 具体 UI 委托给 CreateTaskForm / TaskResultView / BatchResultView。
 */

import { useEffect, useMemo, useState } from "react";
import { fetchKLines } from "@/modules/market_data/api";
import type { KLineData } from "@/modules/market_data/types";
import type { TaskResult, TaskStatus } from "../types";
import { useTaskProgress } from "../hooks/useTaskProgress";
import { CreateTaskForm } from "./CreateTaskForm";
import { TaskResultView } from "./TaskResultView";
import { BatchResultView } from "./BatchResultView";

const shanghaiDateTimeFormatter = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
  hour12: false,
});

function formatDateTime(ts: number): string {
  return shanghaiDateTimeFormatter.format(new Date(ts * 1000));
}

export function TaskProgressPanel({ taskID }: { taskID: string }) {
  const [chartData, setChartData] = useState<KLineData[] | null>(null);

  const isNew = taskID === "new";
  const { status, result, error } = useTaskProgress(isNew ? null : taskID);

  // ---------- Fetch K-line data for single-result chart ----------

  useEffect(() => {
    if (!result || result.screener_matches || result.batch_results?.length || !result.symbol) return;
    let active = true;
    fetchKLines(result.symbol, result.interval)
      .then((data) => { if (active) setChartData(data); })
      .catch(() => { });
    return () => { active = false; };
  }, [result]);

  // ---------- Derived ----------

  const progress = useMemo(() => Math.max(0, Math.min(100, status?.progress ?? 0)), [status]);
  const isBatchResult = Boolean(result?.batch_results && result.batch_results.length > 0);
  const isScreenerResult = Boolean(result?.screener_matches && result.screener_matches.length > 0);

  // ---------- Route: taskID === "new" → creation form ----------

  if (isNew) return <CreateTaskForm />;

  // ---------- Route: task in progress / completed ----------

  return (
    <div className="animate-fade-in" style={{ display: "grid", gap: 16 }}>
      {/* Progress section */}
      <section className="card">
        <h2 style={{ fontSize: 20, fontWeight: 700 }}>任务进度</h2>
        <p style={{ marginTop: 6, color: "var(--text-secondary)", fontSize: 13 }}>
          {status?.message ?? "正在拉取任务状态..."}
        </p>

        <div className="progress-bar" style={{ marginTop: 14 }}>
          <div className={`progress-fill${progress === 100 ? " done" : ""}`} style={{ width: `${progress}%` }} />
        </div>

        <div className="grid-cols-4" style={{ marginTop: 14 }}>
          {[
            { label: "状态", value: status?.status ?? "loading" },
            { label: "进度", value: `${progress}%` },
            { label: "阶段", value: status?.stage ?? "-" },
            { label: "更新时间", value: status?.updated_at ? formatDateTime(status.updated_at) : "-" },
          ].map((item) => (
            <div key={item.label} className="stat-card">
              <div className="stat-label">{item.label}</div>
              <div style={{ marginTop: 6, fontSize: 16, fontWeight: 600 }}>{item.value}</div>
            </div>
          ))}
        </div>

        {status?.status === "failed" && (
          <div style={{ marginTop: 12, color: "var(--accent-red)", fontSize: 13 }}>
            任务失败: {status.message}
          </div>
        )}
      </section>

      {/* Result display — delegate to sub-components */}
      {result && !isBatchResult && !isScreenerResult && (
        <TaskResultView result={result} chartData={chartData} />
      )}

      {result && (isBatchResult || isScreenerResult) && (
        <BatchResultView
          batchResults={result.batch_results}
          screenerMatches={result.screener_matches}
          strategyName={result.strategy_name}
          summary={result.summary}
        />
      )}

      {error && <p style={{ color: "var(--accent-red)" }}>Error: {error}</p>}
    </div>
  );
}
