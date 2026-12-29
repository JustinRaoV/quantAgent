import { percentage } from "../markets/periodStats"
import type { ChartData } from "./model"

// Adjust NAV on the actual distribution / conversion date, not the day that
// a split first affects exchange prices. Never substitute the next available NAV.
export function navSeries({ chart, item }: ChartData) {
  const rows: { day: string; nav: number; close: number; total: number; units: number; index: number }[] = []
  if (!chart || item.kind !== "etf" || item.cash || item.returnIssue || !chart.dividends || !chart.splits)
    return rows
  const byDate = new Map(chart.rows.map((r) => [r[0], r[7]]))
  const actions = new Map<string, number>()
  for (const split of chart.splits) actions.set(split.day, Number(split.ratio))
  for (const event of chart.dividends) {
    const nav = chart.exNav?.[event.ex] ?? byDate.get(event.ex)
    // Separate entitlements with the same NAV date need a verified ordering.
    actions.set(event.ex, nav && !actions.has(event.ex) ? 1 + Number(event.cash) / nav : NaN)
  }
  const queue = [...actions.entries()].sort(([a], [b]) => a.localeCompare(b))
  let step = 0,
    units = 1
  const pending = new Set(chart.quoteDays)
  for (const [index, row] of chart.rows.entries()) {
    const [day, , close, , , , total, nav] = row
    if (pending.has(day)) break
    while (step < queue.length && queue[step][0] <= day) {
      const factor = queue[step++][1]
      if (factor > 0 && Number.isFinite(factor)) units *= factor
      else {
        rows.length = 0
        units = 1
      }
    }
    if (nav && total) rows.push({ day, close, total, nav, units, index })
  }
  return rows
}
type Observations = ReturnType<typeof navSeries>
export function jointDays(all: Observations[]) {
  const dates = all.map((series) => new Set(series.map((p) => p.day)))
  return (all[0] ?? []).filter((r) => dates.every((s) => s.has(r.day))).map((r) => ({ day: r.day }))
}

export function pairedReturns(all: Observations[], days: string[], reference = 0) {
  if (days.length < 2 || !all[reference]) return null
  const series = all.map((sequence) => {
    const map = new Map(sequence.map((p) => [p.day, p]))
    return days.map((d) => map.get(d)!)
  })
  const adjacent = days.flatMap((_, j) =>
    j > 0 && series.every((s) => s[j].index === s[j - 1].index + 1) ? [j] : [],
  )
  const data = series.map((rows) => {
    const start = rows[0],
      last = rows.at(-1)!
    const nav = rows.map((p) => (p.nav * p.units) / (start.nav * start.units))
    const price = rows.map((p) => p.total / start.total)
    const daily = adjacent.map((i) => nav[i] / nav[i - 1] - 1)
    return {
      nav,
      price,
      daily,
      entry: percentage(start.close / start.nav - 1),
      exit: percentage(last.close / last.nav - 1),
    }
  })
  const base = data[reference]
  return {
    count: adjacent.length,
    rows: data.map((r, i) => {
      const diff = r.daily.map((v, j) => v - base.daily[j])
      const mean = diff.length ? diff.reduce((sum, v) => sum + v, 0) / diff.length : 0
      const volatility =
        i === reference || diff.length < 20
          ? null
          : percentage(
              Math.sqrt((250 * diff.reduce((sum, v) => sum + (v - mean) ** 2, 0)) / (diff.length - 1)),
            )
      const navReturns = r.nav.map((v) => percentage(v - 1))
      const marketReturns = r.price.map((v) => percentage(v - 1))
      const premiumGap = r.price.map((v, j) => (v - r.nav[j]) * 10000)
      const gap = r.nav.map((v, j) => (v - base.nav[j]) * 10000)
      return { navReturns, marketReturns, premiumGap, gap, volatility, entry: r.entry, exit: r.exit }
    }),
  }
}
