"use client";

/**
 * useTaskProgress — 任务进度追踪 hook
 *
 * 优先使用 WebSocket 接收实时推送，自动降级到 HTTP 轮询:
 * - 连接 WS → 订阅 task.<taskID> → 接收实时 progress/result
 * - WS 失败 → 回退到 HTTP 轮询 (每 2s)
 * - 任务完成/失败 → 自动停止
 */

import { useEffect, useState, useCallback, useRef } from "react";
import { fetchTaskStatus, fetchTaskResult } from "../api";
import type { TaskStatus, TaskResult } from "../types";

const WS_BASE = (process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8080").replace(/^http/, "ws");

interface TaskProgressState {
    status: TaskStatus | null;
    result: TaskResult | null;
    error: string;
}

interface WSProgressMessage {
    type: string;
    topic: string;
    task_id: string;
    ts: number;
    data: {
        status: string;
        progress: number;
        stage: string;
        message: string;
    };
}

export function useTaskProgress(taskID: string | null) {
    const [state, setState] = useState<TaskProgressState>({
        status: null,
        result: null,
        error: "",
    });
    const activeRef = useRef(true);
    const wsRef = useRef<WebSocket | null>(null);
    const fallbackToPolling = useRef(false);

    // ---------- Fetch result when task completes ----------
    const fetchResult = useCallback(async () => {
        if (!taskID || !activeRef.current) return;
        try {
            const r = await fetchTaskResult(taskID);
            if (activeRef.current) setState((prev) => ({ ...prev, result: r }));
        } catch { /* result may not be ready yet */ }
    }, [taskID]);

    // ---------- HTTP polling fallback ----------
    const fetchProgress = useCallback(async () => {
        if (!taskID || !activeRef.current) return false;
        try {
            const s = await fetchTaskStatus(taskID);
            if (!activeRef.current) return false;
            setState((prev) => ({ ...prev, status: s }));

            if (s.status === "done" || s.status === "failed") {
                if (s.status === "done") {
                    const r = await fetchTaskResult(taskID);
                    if (activeRef.current) setState((prev) => ({ ...prev, result: r }));
                }
                return false;
            }
            return true;
        } catch (err: unknown) {
            if (!activeRef.current) return false;
            setState((prev) => ({
                ...prev,
                error: err instanceof Error ? err.message : String(err),
            }));
            return false;
        }
    }, [taskID]);

    useEffect(() => {
        if (!taskID) return;
        activeRef.current = true;
        fallbackToPolling.current = false;

        // ---------- Try WebSocket first ----------
        try {
            const wsUrl = `${WS_BASE}/api/v1/quant_task/ws`;
            const socket = new WebSocket(wsUrl);
            wsRef.current = socket;

            socket.onopen = () => {
                // Subscribe to this task's topic
                socket.send(JSON.stringify({
                    action: "subscribe",
                    topic: `task.${taskID}`,
                }));
            };

            socket.onmessage = (event) => {
                if (!activeRef.current) return;
                try {
                    const msg = JSON.parse(event.data as string) as WSProgressMessage;
                    if (msg.task_id !== taskID) return;

                    const statusUpdate: TaskStatus = {
                        task_id: taskID,
                        status: msg.data.status as TaskStatus["status"],
                        progress: msg.data.progress,
                        stage: msg.data.stage,
                        message: msg.data.message,
                        updated_at: msg.ts,
                    };
                    setState((prev) => ({ ...prev, status: statusUpdate }));

                    // Fetch result when done
                    if (msg.data.status === "done") {
                        void fetchResult();
                    }
                } catch { /* ignore malformed WS messages */ }
            };

            socket.onerror = () => {
                // Fallback to polling
                fallbackToPolling.current = true;
                socket.close();
            };

            socket.onclose = () => {
                if (fallbackToPolling.current && activeRef.current) {
                    startPolling();
                }
            };
        } catch {
            // WebSocket not available, use polling
            fallbackToPolling.current = true;
            startPolling();
        }

        function startPolling() {
            let timer: ReturnType<typeof setTimeout> | null = null;
            const poll = async () => {
                const shouldContinue = await fetchProgress();
                if (shouldContinue && activeRef.current) {
                    timer = setTimeout(poll, 2000);
                }
            };
            void poll();

            // Store cleanup in ref for later
            const origCleanup = cleanupRef.current;
            cleanupRef.current = () => {
                origCleanup?.();
                if (timer) clearTimeout(timer);
            };
        }

        const cleanupRef = { current: null as (() => void) | null };

        return () => {
            activeRef.current = false;
            wsRef.current?.close();
            wsRef.current = null;
            cleanupRef.current?.();
        };
    }, [taskID, fetchProgress, fetchResult]);

    return state;
}
