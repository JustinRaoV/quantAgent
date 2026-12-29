import type { PerformanceLine } from "../charts/Performance"
import type { Decimal } from "../data"
import type { Source, Study } from "../lab/model"
import { fmt, money } from "../core/format"

export type Frequency = "monthly" | "quarterly" | "hold"
export interface Budget {
  capital: number
  weights: number[]
}
export interface Example extends Budget {
  frequency: Frequency
}
export interface CadenceLaunch extends Example {
  visit: number
}
export interface Outcome {
  key: Frequency
  name: string
  study: Study | null
  ending: Decimal
  gain: number
  drawdown: number
  cost: Decimal
  count: number
  constraints: Record<string, number>
  opening_cash: Decimal
  unfunded: string[]
  curve: [Decimal, number][]
}

export interface CadenceStudy extends Budget {
  synthetic: boolean
  missing: { symbol: string; reason: string }[]
  sources: Source[]
  years: number
  spans: number[]
  assets: { symbol: string; name: string }[]
  sessions: number
  dates: string[]
  rows: Outcome[]
}

export function participants(report: CadenceStudy) {
  return report.assets.filter((_, i) => report.weights[i] > 0)
}
export function allocationSummary(report: CadenceStudy) {
  if (report.weights.every((w) => w === 25)) return report.assets.map((a) => a.name).join("、") + "各占 25%"
  return report.assets
    .flatMap((a, i) => (report.weights[i] ? [a.name + " " + report.weights[i] + "%"] : []))
    .join("、")
}
export const colors = { monthly: "var(--line)", quarterly: "var(--purple)", hold: "var(--cyan)" }

export function paths(report: CadenceStudy, chosen: Frequency): PerformanceLine[] {
  const { rows, dates, synthetic } = report
  return [...rows]
    .sort((a, b) => Number(b.key === chosen) - Number(a.key === chosen))
    .map((row) => ({
      name: row.name,
      key: row.key,
      color: colors[row.key],
      curve: row.curve.map(([value, drawdown], index) => [
        synthetic ? "第 " + (index + 1) + " 日" : dates[index],
        Number(value),
        drawdown,
      ]),
    }))
}

export function difference(row: Outcome, baseline: Outcome) {
  const delta = Number(row.ending) - Number(baseline.ending)
  const risk = Math.abs(row.drawdown) - Math.abs(baseline.drawdown)
  const end =
    Math.abs(delta) < 0.005 ? "期末金额相同" : "期末" + (delta > 0 ? "多" : "少") + money(Math.abs(delta))
  const loss =
    Math.abs(risk) < 0.005
      ? "最大回撤相同"
      : "最大回撤" + (risk > 0 ? "多" : "少") + fmt(Math.abs(risk)) + " 个百分点"
  return "与" + baseline.name + "相比，" + end + "，" + loss + "。"
}
