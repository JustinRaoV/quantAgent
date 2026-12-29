import { money } from "../core/format"
import { appendWeight } from "../weights"
import {
  initial,
  required,
  ruleText,
  type Inventory,
  type Part,
  type Saved,
  type Snapshot,
  type Study,
  unique,
} from "./model"

export interface Draft {
  study: Study
  base: Study
  id?: string
  version?: number
  sample: boolean
  snapshot?: Snapshot
  other?: Snapshot
  error?: string
  available?: { start: string; end: string }
}

export const draft = (study: Study, saved?: Saved, sample = false): Draft => ({
  study,
  sample,
  base: study,
  id: saved?.id,
  version: saved?.version,
})

export const defaultDraft = (inv: Inventory, today: string, multi: boolean) => {
  const last = sessionStorage.getItem(multi ? "qa-open-combo" : "qa-open-strategy")
  const items = inv.studies.filter((x) => x.study.parts.length > 1 === multi)
  const saved = items.find((x) => x.id === last) ?? items[0]
  return draft(saved?.study ?? initial(today, multi), saved, !saved)
}

export function missingFor(study: Study, inv: Inventory) {
  return required(study).filter((s) => !inv.series.some((t) => t.symbol === s))
}

export function changed(a: Study, b: Study) {
  return JSON.stringify(a) !== JSON.stringify(b)
}

export function revised(snapshot: Snapshot, inv: Inventory) {
  return snapshot.result.sources.some(
    (t) => !inv.series.some((s) => s.symbol === t.symbol && s.fingerprint === t.fingerprint),
  )
}

export function describe(study: Study) {
  return (
    (study.parts.length > 1 ? study.parts.length + " 条子策略" : ruleText(study.parts[0])) +
    " · " +
    money(study.capital, "CNY", 0)
  )
}

export function singleChoice(s: Study): Part {
  return { ...s.parts[0], name: s.name }
}

export function nextWith(p: Part, s: Study) {
  const next = {
    ...p,
    name: unique(
      p.name,
      s.parts.map((a) => a.name),
    ),
  }
  return { ...s, parts: appendWeight(s.parts, next) }
}

// Updating a study already inside a portfolio must not add a second
// allocation for the same rule. Only the new draft is changed.
export function includesStrategy(portfolio: Study, source: Study) {
  return portfolio.parts.some((row) => row.name === source.name)
}

export function updatePortfolio(portfolio: Study, source: Study, savedNames: string[]): Study {
  const part = singleChoice(source)
  const replace = includesStrategy(portfolio, source)
  return {
    ...portfolio,
    name: unique(portfolio.name + (replace ? " · 副本" : " + " + part.name), savedNames),
    parts: replace
      ? portfolio.parts.map((row) => (row.name === part.name ? { ...part, weight: row.weight } : row))
      : appendWeight(portfolio.parts, part),
  }
}
