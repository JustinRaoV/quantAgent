const WS_BASE = process.env.NEXT_PUBLIC_WS_BASE ?? "ws://localhost:8080";

export function createQuantTaskSocket(taskID: string): WebSocket {
  return new WebSocket(`${WS_BASE}/ws/quant_task?task_id=${encodeURIComponent(taskID)}`);
}
