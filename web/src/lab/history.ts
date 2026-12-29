import { api, err, Locked } from "../core/http"
import type { Source } from "./model"

export interface SyncIssue {
  symbol: string
  reason: string
}

export type HistoryProgress = Partial<Record<string, "获取中" | "已获取" | "未成功">>

// Download public data only after a click. Keep successful symbols even if one source is offline.
export async function updateHistory(
  codes: string[],
  progress: (text: string, state: HistoryProgress) => void,
) {
  const symbols = Array.from(new Set(codes))
  const state: HistoryProgress = {}
  const updated: Source[] = []
  const failed: SyncIssue[] = []
  const report = () =>
    progress("已处理 " + (updated.length + failed.length) + " / " + symbols.length, { ...state })
  async function fetchOne(symbol: string) {
    try {
      updated.push(await api<Source>("lab/history", { symbol }))
      state[symbol] = "已获取"
    } catch (error) {
      if (error instanceof Locked) throw error
      failed.push({ symbol, reason: err(error) })
      state[symbol] = "未成功"
    }
    report()
  }
  for (let i = 0; i < symbols.length; i += 2) {
    const pair = symbols.slice(i, i + 2)
    for (const symbol of pair) state[symbol] = "获取中"
    report()
    const results = await Promise.allSettled(pair.map(fetchOne))
    for (const result of results) if (result.status === "rejected") throw result.reason
  }
  return { updated, failed }
}

export function describeFailures(issues: SyncIssue[]) {
  return issues.map((item) => item.symbol + " · " + item.reason).join("。")
}
