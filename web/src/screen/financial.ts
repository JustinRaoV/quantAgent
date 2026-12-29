import type { Report } from "./model"

const quarterEnds = ["03-31", "06-30", "09-30", "12-31"]
const offset = (period: string) => Number(period.slice(0, 4)) * 4 + quarterEnds.indexOf(period.slice(5))
const day = (n: number) => String(Math.floor(n / 4)) + "-" + quarterEnds[n % 4]
export const caption = (d: string) => d.slice(2, 4) + "Q" + ((offset(d) % 4) + 1)
export const reportFields = {
  qProfit: "单季归母净利",
  qSales: "单季营收",
  profitGrowth: "归母净利同比",
  salesGrowth: "营收同比",
  roe: "加权 ROE",
  grossMargin: "毛利率",
  profit: "累计归母净利",
  sales: "累计营收",
  eps: "基本每股收益",
  cashPerShare: "每股经营现金流",
}
export type Field = keyof typeof reportFields
export const reportKeys = Object.keys(reportFields) as Field[]
export const unit = (k: Field) =>
  ["qProfit", "qSales", "profit", "sales"].includes(k)
    ? "亿元"
    : k === "eps" || k === "cashPerShare"
      ? "元"
      : "%"
export type Reports = Map<string, Report>
export function reportValue(series: Reports, period: string, k: Field) {
  const row = series.get(period)
  if (!row) return null
  if (k === "qSales" || k === "qProfit") {
    const key = k === "qSales" ? "sales" : "profit"
    const v = row[key]
    const prev = offset(period) % 4 === 0 ? 0 : series.get(day(offset(period) - 1))?.[key]
    if (v == null || prev == null) return null
    return (v - prev) / 1e8
  }
  const raw = row[k]
  return raw == null ? null : raw / (unit(k) === "亿元" ? 1e8 : 1)
}
export const scopes = ["近 16 期", "历年同期", "年报"] as const
export type Scope = (typeof scopes)[number]
export function reportWindow(series: Reports[], scope: Scope) {
  const all = series.flatMap((x) => [...x.keys()]).sort()
  if (!all.length) return []
  const end = offset(all.at(-1)!)
  const start = Math.max(offset(all[0]), end - 15)
  return Array.from({ length: end - start + 1 }, (_, i) => start + i)
    .filter((n) => scope === "近 16 期" || n % 4 === (scope === "年报" ? 3 : end % 4))
    .map(day)
}
