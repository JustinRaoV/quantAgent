import type { FundedYear, StudyReport } from "./model"

export const criteria = {
  gain: "过去一年收益最高",
  defensive: "过去一年回撤最小",
  capped: "回撤不超 10% 再看收益",
} as const
export type Criterion = keyof typeof criteria
export const rules = Object.keys(criteria) as Criterion[]
type Past = Pick<FundedYear, "ending" | "max_drawdown">
export function decide(past: Record<string, Past>, rule: Criterion) {
  // No forward observations, full-history ranks or current holdings in this interface.
  let best: string | null = null
  let top = -Infinity
  let eligible = 0
  let tied: string[] = []
  for (const id of Object.keys(past).sort()) {
    const r = past[id]
    if (rule === "capped" && Math.abs(r.max_drawdown) > 10) continue
    eligible++
    const score = rule === "defensive" ? -Math.abs(r.max_drawdown) : r.ending
    if (score > top) {
      top = score
      best = id
      tied = [id]
    } else if (score === top) tied.push(id)
  }
  return { best, eligible, tied }
}
function month(day: string) {
  if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(day)) return NaN
  return +day.slice(0, 4) * 12 + +day.slice(5, 7)
}
export type Walk = {
  rule: Criterion
  annual: boolean
  eligible: number
  tied: string[]
  range: [number, number]
  best: string | null
  from: string
  until: string
  training: FundedYear | null
  next: FundedYear | null
  base: FundedYear
  rank: number | null
  gap: number
}
// A row describes one independent 100,000 CNY restart. It is not a continuously traded fund.
export function walk(report: StudyReport, reference: string) {
  const rows = report.sensitivities?.rows
  const dates = rows?.[reference]?.first_year
  const ids = Object.keys(report.rows).sort()
  if (!rows || !dates || dates.length < 14 || !ids.includes(reference)) return []
  const funded = new Map<string, FundedYear[]>()
  for (const id of ids) {
    const years = rows[id]?.first_year
    if (
      !years ||
      years.length !== dates.length ||
      years.some(
        (v, i) =>
          v.start !== dates[i].start ||
          v.end !== dates[i].end ||
          month(v.start) !== month(dates[0].start) + i ||
          month(v.end) !== month(v.start) + 11 ||
          !Number.isFinite(v.ending) ||
          !Number.isFinite(v.return_pct) ||
          !Number.isFinite(v.max_drawdown) ||
          v.max_drawdown > 0 ||
          Math.abs(v.return_pct - (v.ending - 100000) / 1000) > 0.000001,
      )
    )
      return []
    funded.set(id, years)
  }
  const results: Walk[] = []
  for (let t = 13; t < dates.length; t++) {
    const earlier = t - 13
    const past = Object.fromEntries(ids.map((id) => [id, funded.get(id)![earlier]]))
    const base = dates[t]
    if (month(base.start) - month(dates[earlier].end) !== 2) return []
    for (const rule of rules) {
      const choice = decide(past, rule)
      const best = choice.best
      const next = best ? funded.get(best)![t] : null
      const outcomes = choice.tied.map((id) => funded.get(id)![t].ending)
      results.push({
        rule,
        annual: (dates.length - 1 - t) % 12 === 0,
        ...choice,
        range: outcomes.length ? [Math.min(...outcomes), Math.max(...outcomes)] : [100000, 100000],
        from: dates[earlier].start,
        until: dates[earlier].end,
        training: best ? past[best] : null,
        next,
        base,
        rank: next ? 1 + ids.filter((id) => funded.get(id)![t].ending > next.ending).length : null,
        gap: Math.round(((next?.ending ?? 100000) - base.ending) * 100) / 100,
      })
    }
  }
  return results
}
export function selectionTable(results: Walk[]) {
  return [
    [
      "规则",
      "四个不重叠窗口",
      "选取起始日",
      "选取截止日",
      "满足条件数",
      "首位并列数",
      "同分方案",
      "同分验证最低期末元",
      "同分验证最高期末元",
      "选中方案",
      "前期收益%",
      "前期最大回撤%",
      "验证起始日",
      "验证截止日",
      "验证收益%",
      "验证最大回撤%",
      "验证期末元",
      "同期四等份收益%",
      "同期四等份期末元",
      "期末差额元",
      "验证收益排名",
      "选取指纹",
      "验证指纹",
      "参照指纹",
    ],
    ...results.map((r) => [
      criteria[r.rule],
      r.annual ? "是" : "否",
      r.from,
      r.until,
      r.eligible,
      r.tied.length,
      r.tied.join(" "),
      ...r.range,
      r.best ?? "现金",
      r.training?.return_pct ?? null,
      r.training?.max_drawdown ?? null,
      r.base.start,
      r.base.end,
      r.next?.return_pct ?? 0,
      r.next?.max_drawdown ?? 0,
      r.next?.ending ?? 100000,
      r.base.return_pct,
      r.base.ending,
      r.gap,
      r.rank,
      r.training?.run_id ?? null,
      r.next?.run_id ?? null,
      r.base.run_id,
    ]),
  ]
}
