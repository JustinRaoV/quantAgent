import type { Bar } from "../markets/model"
import type { ChartData } from "./model"

// Keep previews and full charts on exactly the same price, NAV and event series.
export function adapt(d: ChartData) {
  const c = d.chart
  const split = new Map(c?.splits?.map((e) => [e.day, e.ratio]))
  const dividends = new Map(c?.dividends?.map((e) => [e.ex, e.cash]))
  const approx = new Set([...Object.keys(c?.confirmed ?? {}), ...(c?.quoteDays ?? [])])
  const bars: Bar[] = (c?.rows ?? []).map(([day, op, close, hi, lo, v, total, nav]) => ({
    day,
    open: String(op),
    close: String(close),
    high: String(hi),
    low: String(lo),
    volume: String(v),
    approx_volume: approx.has(day),
    total: total ?? NaN,
    nav: nav ? String(nav) : null,
    premium: nav ? (close / nav - 1) * 100 : null,
    conversion: split.has(day),
    cash: dividends.get(day) ?? null,
    split: split.get(day) ?? null,
  }))
  return { item: d.item, bars }
}
