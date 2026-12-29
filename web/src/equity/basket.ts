import { appendWeight } from "../weights"
import { fmt } from "../core/format"
import { type Decimal } from "../data"
import type { Point } from "../lab/model"
import { equal, fit, presets, validate, type Assets, type Edition, type Result, type Study } from "./model"

export interface Sleeve {
  study: Study
  weight: Decimal
}
export interface Basket extends Pick<Study, "capital" | "name" | "start" | "end" | "benchmark"> {
  sleeves: Sleeve[]
}
export interface SavedBasket {
  id: string
  version: number
  updated: string
  study: Basket
}
export interface BasketRevisit {
  study: Basket
  fingerprints: { [key: string]: string }
}
export interface BasketResult extends Pick<
  Result,
  | "start"
  | "end"
  | "engine"
  | "fingerprint"
  | "run_id"
  | "curve"
  | "benchmark"
  | "stats"
  | "sessions"
  | "months"
> {
  members: {
    study: Study
    stats: Result["stats"]
    run_id: string
    curve: (Point & { cash: string; receivable: string })[]
    contribution: number
  }[]
  positions: (Result["positions"][number] & { members: { index: number; value: string; shares: number }[] })[]
  correlations: (number | null)[][]
  skipped: Record<string, number>
  conflicts: { day: string; symbol: string; sold: number; bought: number }[]
}
export interface BasketSnapshot {
  study: Basket
  result: BasketResult
  summary: Edition
}

export function exampleBasket(edition: Edition): Basket {
  const [, one, , two] = presets(edition)
  return {
    name: "红利选股 + 股基等权",
    start: one.start,
    end: one.end,
    capital: one.capital,
    benchmark: one.benchmark,
    sleeves: [
      { study: one, weight: 60 },
      { study: two, weight: 40 },
    ],
  }
}

export function rebudget(items: Sleeve[], even = false) {
  const fixed = items.map((r) => ({ weight: r.weight, symbol: r.study.name }))
  const divided = even ? equal(fixed.map((r) => r.symbol)) : fit(fixed, 100)
  return items.map((s, i) => ({ ...s, weight: divided[i].weight }))
}
export function addSleeve(items: Sleeve[], study: Study) {
  if (items.some((a) => a.study.name === study.name))
    return items.map((a) => (a.study.name === study.name ? { ...a, study } : a))
  return appendWeight(items, { study, weight: 0 })
}
export const totalWeight = (s: Basket) => Math.round(s.sleeves.reduce((v, t) => v + +t.weight, 0) * 100) / 100

export function basketIssue(s: Basket, e: Edition, assets: Assets) {
  if (s.sleeves.length < 2 || s.sleeves.length > 8) return "请选择 2 至 8 条不同策略"
  if (
    s.sleeves.some(
      (v) =>
        !(+v.weight > 0 && +v.weight <= 100) ||
        Math.abs(+v.weight * 100 - Math.round(+v.weight * 100)) > 1e-6,
    )
  )
    return "子策略比例须大于 0 且最多两位小数"
  if (totalWeight(s) !== 100) return "合计应为 100%，当前为 " + fmt(totalWeight(s), 2, 0) + "%"
  for (const v of s.sleeves) {
    const error = validate(
      { ...v.study, start: s.start, end: s.end, benchmark: s.benchmark, capital: s.capital },
      e,
      assets,
    )
    if (error) return error
  }
  return ""
}
