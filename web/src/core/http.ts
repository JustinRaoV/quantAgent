export const err = (e: unknown) => (e instanceof Error ? e.message : "发生错误，请稍后重试")

const authKey = "qa-token"
let launch: Promise<void> | undefined
export let signInIssue = ""

export function acceptSession(unlocked = false) {
  const fragment = new URLSearchParams(location.hash.slice(1))
  const ticket = fragment.get("ticket")
  if (ticket == null && !fragment.has("access")) return false
  history.replaceState(null, "", location.pathname + location.search)
  if (unlocked || !ticket) return false
  sessionStorage.removeItem(authKey)
  signInIssue = ""
  launch = signIn("ticket", ticket).catch((e) => {
    signInIssue = err(e)
  })
  return true
}

export function lockSession() {
  sessionStorage.removeItem(authKey)
  window.dispatchEvent(new Event("qa:locked"))
}

export async function signIn(kind: "ticket" | "password", value: string) {
  const response = await fetch("/api/session/login", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, value }),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || typeof result?.access !== "string" || !/^[\w-]{43}$/.test(result.access))
    throw new Error(result?.error || "未能登录，请在本机重新打开。")
  sessionStorage.setItem(authKey, result.access)
  signInIssue = ""
}

export async function deployment(signal: AbortSignal) {
  const response = await fetch("/healthz", {
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
  })
  if (!response.ok) throw new Error("本机服务未响应")
  return (await response.json()) as { container: boolean }
}

export class Locked extends Error {}
export class HistoryRange extends Error {
  constructor(
    message: string,
    readonly dates: { start: string; end: string },
  ) {
    super(message)
  }
}
async function request(path: string, body?: unknown, method?: string, confirm?: string) {
  const binary = body instanceof Blob
  if (launch) await launch
  const resp = await fetch("/api/" + path, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    cache: "no-store",
    redirect: "error",
    credentials: "omit",
    headers: {
      Authorization: "Bearer " + (sessionStorage.getItem(authKey) || ""),
      ...(body === undefined
        ? {}
        : { "Content-Type": binary ? "application/octet-stream" : "application/json" }),
      ...(confirm ? { "X-Confirm-Backup": confirm } : {}),
    },
    body: binary ? body : body === undefined ? undefined : JSON.stringify(body),
  })
  if (resp.status === 401) throw new Locked()
  if (!resp.ok) {
    const data = await resp.json().catch(() => null)
    if (path === "lab/backtest" && data?.available) throw new HistoryRange(data.error, data.available)
    throw new Error(data?.error || "本机服务未能处理此请求")
  }
  return resp
}
export async function api<T = unknown>(path: string, body?: unknown, method?: string): Promise<T> {
  return (await request(path, body, method)).json()
}
export async function checkBackup<T>(file: File, revision?: string): Promise<T> {
  return (await request(revision ? "backup/restore" : "backup/inspect", file, "POST", revision)).json()
}
export function saveBlob(data: Blob, name: string) {
  const link = document.createElement("a")
  link.href = URL.createObjectURL(data)
  link.download = name
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(link.href), 3000)
}
export async function download(path: string, name: string) {
  saveBlob(await (await request(path)).blob(), name)
}
