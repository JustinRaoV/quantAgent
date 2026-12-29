import { type Position } from "../data"

export type OrderField = "name" | "day" | "value" | "return_pct" | "weight"

export type HoldingOrder = { key: OrderField; asc: boolean }

export function byHolding(a: Position, b: Position, { key, asc }: HoldingOrder) {
  if (key === "name") return (asc ? 1 : -1) * a.name.localeCompare(b.name, "zh-CN")
  const x = key === "day" ? a.quote?.day : a[key],
    y = key === "day" ? b.quote?.day : b[key]
  if (x == null || y == null) return Number(x == null) - Number(y == null)
  return (asc ? 1 : -1) * (key === "day" ? String(x).localeCompare(String(y)) : Number(x) - Number(y))
}
