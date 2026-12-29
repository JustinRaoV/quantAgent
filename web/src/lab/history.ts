import { api, err, Locked } from "../core/http"
import type { Source } from "./model"

export interface SyncIssue {
  symbol: string
  reason: string
}

// Download public data only after a click. Keep successful symbols even if one source is offline.
export async function updateHistory(codes: string[], progress: (text: string) => void) {
  const symbols = Array.from(new Set(codes))
  const updated: Source[] = []
  const failed: SyncIssue[] = []
  for (let i = 0; i < symbols.length; i += 2) {
    const pair = symbols.slice(i, i + 2)
    progress("获取行情 " + (i + 1) + " / " + symbols.length)
    const responses = await Promise.allSettled(pair.map((symbol) => api<Source>("lab/history", { symbol })))
    responses.forEach((res, j) => {
      if (res.status === "fulfilled") {
        updated.push(res.value)
      } else {
        if (res.reason instanceof Locked) throw res.reason
        failed.push({ symbol: pair[j], reason: err(res.reason) })
      }
    })
  }
  return { updated, failed }
}

export function describeFailures(issues: SyncIssue[]) {
  return issues.map((item) => item.symbol + " · " + item.reason).join("。")
}
