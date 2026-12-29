import { totalFee, type Item } from "./model"

type Metric = "premium" | "cost" | "volume" | "rank" | "size"
type Rule = {
  key: Metric
  label: string
  unit: string
  sign: "≤" | "≥"
  amount: (q: Item) => number | string | null | undefined
  min: number
  max?: number
}
export const metrics: Rule[] = [
  { key: "premium", label: "同日折溢价", unit: "%", sign: "≤", min: -100, amount: (q) => q.premium?.pct },
  { key: "cost", label: "管理费＋托管费", unit: "%", sign: "≤", min: 0, max: 100, amount: totalFee },
  {
    key: "volume",
    label: "成交额",
    unit: "万元",
    sign: "≥",
    min: 0,
    amount: (q) => (q.amount == null ? null : Number(q.amount) / 10000),
  },
  { key: "rank", label: "PE 分位", unit: "%", sign: "≤", min: 0, max: 100, amount: (q) => q.ref?.pe_rank },
  { key: "size", label: "基金规模", unit: "亿元", sign: "≥", min: 0, amount: (q) => q.profile?.size },
]
export type Thresholds = Partial<Record<Metric, string>>

export function screen(thresholds: Thresholds) {
  const active = metrics.flatMap((rule) => {
    const s = thresholds[rule.key]?.trim().replace("−", "-")
    if (!s) return []
    const limit = Number(s)
    const valid =
      /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s) &&
      Number.isFinite(limit) &&
      limit >= rule.min &&
      (rule.max == null || limit <= rule.max)
    return [{ ...rule, limit, valid }]
  })
  const invalid = active.filter((r) => !r.valid)
  function allows(q: Item) {
    return active.every((rule) => {
      if (!rule.valid) return false
      const v = rule.amount(q)
      // Do not turn missing valuations into zeros. Fee sums can contain binary rounding error.
      if (v == null || v === "") return false
      const n = Number(v)
      return Number.isFinite(n) && (rule.sign === "≤" ? n <= rule.limit + 1e-10 : n >= rule.limit - 1e-10)
    })
  }
  return { active, invalid, allows }
}
