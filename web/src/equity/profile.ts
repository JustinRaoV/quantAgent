import { fmt } from "../core/format"
import { categories } from "./FactorControls"
import { features, shown, type Feature, type Selection, type Selector } from "./model"

type Dist = { valid: number; bins: number[]; quantiles: number[]; edges?: number[]; log?: boolean }

export interface Profile {
  fingerprint: string
  field: Feature
  available: boolean
  signal: string
  distribution: Dist
  counts: Partial<Record<Feature, number>>
  screen: Selection & { base: number }
  leaders: {
    symbol: string
    rank: number
    score: number
    selected: boolean
    value: number | null
    values: Partial<Record<Feature, number>>
  }[]
  candidates: { symbol: string; value: number; qualified: boolean; selected: boolean }[]
  correlations: Partial<Record<Feature, number | null>>
  median: number | null
  exposure: { field: Feature; weight: number; mean: number | null; points: number | null }[]
}

export const unit = (k: Feature) => features[k][3]

export const label = (k: Feature) => features[k][0]

export const number = (x: number | null | undefined, precision = 2) => (x == null ? "—" : fmt(x, precision))

export const figure = (k: Feature, x: number | null | undefined) => (x == null ? "—" : shown(k, x))

export const todayOrBefore = (calendar: string[], day: string) => calendar.findLast((x) => x <= day)

export const summary = (s: Selector) =>
  s.boards.length === 4
    ? "沪深全板块"
    : s.boards.length === 2 && s.boards.includes("沪市主板") && s.boards.includes("深市主板")
      ? "沪深主板"
      : s.boards.join("、")

export const color = (name: string) =>
  ["var(--brand)", "var(--cyan)", "var(--purple)", "var(--good)", "var(--gold)", "var(--rose)"][
    categories.indexOf(name)
  ]
