import type { Detail } from "./model"

export const percentage = (fraction: number) => Math.round(fraction * 1e8) / 1e6
const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0)
const mean = (xs: number[]) => sum(xs) / xs.length
function median(xs: number[]) {
  if (!xs.length) return null
  const sorted = [...xs].sort((x, y) => x - y)
  return (sorted[Math.floor((xs.length - 1) / 2)] + sorted[Math.floor(xs.length / 2)]) / 2
}

// Only include changes for which every fund has the same adjacent observations.
// Do not turn a multi-session change in a suspended fund into a daily return.
export function period<T>(items: { item: T; bars: Detail["bars"] }[], days: string[]) {
  const indices = items.map((d) => new Map(d.bars.map((b, i) => [b.day, i])))
  const sequences = items.map((d, i) => days.map((day) => d.bars[indices[i].get(day)!]))
  const moves = days.flatMap((day, i) =>
    i && indices.every((t) => t.get(day) === t.get(days[i - 1])! + 1) ? [i] : [],
  )
  const matched = days.flatMap((_, i) => (sequences.every((t) => t[i].premium != null) ? [i] : []))
  const rows = sequences.map((p, i) => {
    const values = p.map((b) => b.total)
    let high = values[0],
      worst = 0
    for (const v of values) {
      high = Math.max(v, high)
      worst = Math.min(worst, v / high - 1)
    }
    const returns = moves.map((j) => values[j] / values[j - 1] - 1)
    const avg = returns.length ? mean(returns) : 0
    const centered = returns.map((r) => r - avg)
    const norm = Math.sqrt(sum(centered.map((v) => v * v)))
    const premiums = matched.map((j) => p[j].premium!)
    return {
      item: items[i].item,
      performance: percentage(values.at(-1)! / values[0] - 1),
      worst: percentage(worst),
      volatility: returns.length >= 20 ? percentage(norm * Math.sqrt(250 / (returns.length - 1))) : null,
      premium: median(premiums),
      current: premiums.at(-1),
      centered,
      norm,
    }
  })
  const correlations = rows.map((a) =>
    rows.map((b) => {
      if (moves.length < 20 || a.norm < 1e-12 || b.norm < 1e-12) return null
      const product = sum(a.centered.map((x, j) => x * b.centered[j]))
      return Math.min(1, Math.max(-1, product / a.norm / b.norm))
    }),
  )
  return {
    rows,
    moves: moves.length,
    matched: matched.length,
    asof: matched.length ? days[matched.at(-1)!] : null,
    correlations,
  }
}

/** Find a real daily close and NAV for every selected security on a single date. */
export function pairedClose(items: Pick<Detail, "bars">[]) {
  if (!items.length) return null
  const dates = items.map(
    (d) =>
      new Map(
        d.bars
          .filter((b) => b.premium != null && Number(b.nav) > 0 && Number(b.close) > 0)
          .map((b) => [b.day, b]),
      ),
  )
  const day = items[0].bars.findLast((b) => dates.every((m) => m.has(b.day)))?.day
  return day ? { day, rows: dates.map((map) => map.get(day)!) } : null
}

export function parityValue(amount: number, price: string, nav: string) {
  if (!(amount > 0 && amount <= 1e10 && Number(price) > 0 && Number(nav) > 0)) return null
  return amount * (Number(nav) / Number(price) - 1)
}
