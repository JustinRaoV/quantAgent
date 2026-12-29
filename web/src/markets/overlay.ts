import { overlays, type PriceRule } from "../extensions/indicators"
import type { Bar } from "./model"
import type { Line } from "./plot"

type Quote = Pick<Bar, "close" | "conversion" | "split">

// Use the full history for warm-up even when zoomed into a few trading days.
// Invalid data and known changes of unit break a window; never fill from later days.
export function trailing(quotes: readonly Quote[], end: number, rule: PriceRule) {
  const n = rule.window
  if (!Number.isInteger(n) || n < 1 || end < n - 1 || end >= quotes.length) return null
  const start = end - n + 1
  const prices: number[] = []
  for (let i = start; i <= end; i++) {
    const bar = quotes[i]
    const v = Number(bar.close)
    if ((i > start && (bar.split || bar.conversion)) || !Number.isFinite(v) || v <= 0) return null
    prices.push(v)
  }
  const result = rule.value(prices)
  return result != null && Number.isFinite(result) ? result : null
}

export function priceOverlay(bars: Bar[], days: string[], id: string, withNAV: boolean): Line[] {
  const overlay = overlays.find((o) => o.id === id)
  if (!overlay || !days.length) return []
  const positions = new Map(bars.map((b, i) => [b.day, i]))
  const strokes = ["var(--purple)", "var(--cyan)", "var(--gold)"]
  return overlay.lines.map((rule, j) => ({
    name: rule.name,
    digits: 3,
    overlay: true,
    stroke: strokes[(j + (withNAV ? 0 : 2)) % strokes.length],
    values: days.map((day) => trailing(bars, positions.get(day) ?? -1, rule)),
  }))
}
