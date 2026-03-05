import type { CreateTaskRequest, CreateTaskResponse, ListTasksResponse, PresetStrategiesResponse, PresetStrategy, TaskResult, TaskResultResponse, TaskStatus, TaskStatusResponse } from "./types";
import { API_BASE, fetchWithAuth } from "@/lib/fetch";

async function extractError(response: Response, fallback: string): Promise<never> {
  let message = fallback;
  try {
    const payload = await response.json() as { error?: string };
    if (payload.error) message = payload.error;
  } catch { }
  throw new Error(message);
}

export async function createQuantTask(payload: CreateTaskRequest): Promise<CreateTaskResponse["data"]> {
  const response = await fetchWithAuth(`${API_BASE}/api/v1/quant_task/tasks`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    await extractError(response, `create task failed with ${response.status}`);
  }

  const body = (await response.json()) as CreateTaskResponse;
  return body.data;
}

export async function fetchTaskStatus(taskID: string): Promise<TaskStatus> {
  const response = await fetchWithAuth(`${API_BASE}/api/v1/quant_task/tasks/${encodeURIComponent(taskID)}`, {
    cache: "no-store"
  });

  if (!response.ok) {
    await extractError(response, `fetch task status failed with ${response.status}`);
  }

  const body = (await response.json()) as TaskStatusResponse;
  return body.data;
}

export async function fetchTaskResult(taskID: string): Promise<TaskResult> {
  const response = await fetchWithAuth(`${API_BASE}/api/v1/quant_task/tasks/${encodeURIComponent(taskID)}/result`, {
    cache: "no-store"
  });

  if (!response.ok) {
    await extractError(response, `fetch task result failed with ${response.status}`);
  }

  const body = (await response.json()) as TaskResultResponse;
  return body.data;
}

export async function fetchPresetStrategies(): Promise<PresetStrategy[]> {
  const response = await fetchWithAuth(`${API_BASE}/api/v1/quant_task/preset_strategies`, {
    cache: "no-store"
  });

  if (!response.ok) {
    await extractError(response, `fetch preset strategies failed with ${response.status}`);
  }

  const body = (await response.json()) as PresetStrategiesResponse;
  return body.data.items;
}

export async function fetchTaskList(limit = 20): Promise<ListTasksResponse["data"]> {
  const url = `${API_BASE}/api/v1/quant_task/tasks?limit=${limit}`;
  const response = await fetchWithAuth(url, { cache: "no-store" });
  if (!response.ok) {
    await extractError(response, `fetch task list failed with ${response.status}`);
  }
  const body = (await response.json()) as ListTasksResponse;
  return body.data;
}

export async function deleteTask(taskID: string): Promise<void> {
  const url = `${API_BASE}/api/v1/quant_task/tasks/${encodeURIComponent(taskID)}`;
  const response = await fetchWithAuth(url, { method: "DELETE" });
  if (!response.ok) {
    await extractError(response, `delete task failed with ${response.status}`);
  }
}

export async function compareTaskResults(taskIDs: string[]): Promise<TaskResult[]> {
  const url = `${API_BASE}/api/v1/quant_task/tasks/compare?ids=${taskIDs.map(encodeURIComponent).join(",")}`;
  const response = await fetchWithAuth(url, { cache: "no-store" });
  if (!response.ok) {
    await extractError(response, `compare tasks failed with ${response.status}`);
  }
  const body = (await response.json()) as { data: { results: TaskResult[] } };
  return body.data.results;
}
