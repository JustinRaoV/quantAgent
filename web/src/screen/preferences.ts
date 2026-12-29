import { priorities, trial, type Priority, type Security } from "./model"

export interface Preferences {
  budget: string
  commission: string
  minimum: string
  warning: string
  priority: Priority
  weights: number[]
}
export const defaults = (): Preferences => ({
  budget: "25000",
  commission: "2",
  minimum: "5",
  warning: "3",
  priority: "月度调仓",
  weights: [...priorities.月度调仓],
})
export function readPrefs(): Preferences {
  try {
    const x = { ...defaults(), ...JSON.parse(localStorage.getItem("qa-screener-preferences") || "null") }
    if (
      x &&
      Object.hasOwn(priorities, x.priority) &&
      Array.isArray(x.weights) &&
      x.weights.length === 4 &&
      x.weights.every((n: unknown) => Number.isInteger(n) && Number(n) >= 0 && Number(n) <= 100) &&
      x.weights.some(Boolean) &&
      validPrefs(x)
    )
      return x
  } catch {
    /* default to the user's four-way research budget */
  }
  return defaults()
}
export function validPrefs(p: Preferences) {
  return (
    [p.budget, p.commission, p.minimum, p.warning].every(
      (s) => typeof s === "string" && /^\d+(\.\d{1,2})?$/.test(s),
    ) &&
    Number(p.warning) <= 100 &&
    Number(p.budget) >= 1 &&
    Number(p.budget) <= 1e9 &&
    Number(p.commission) <= 100 &&
    Number(p.minimum) <= 1000
  )
}
export function estimate(r: Security, p: Preferences) {
  return validPrefs(p) ? trial(r, Number(p.budget), Number(p.commission), Number(p.minimum)) : null
}
