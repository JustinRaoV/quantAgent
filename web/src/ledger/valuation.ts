import type { Point } from "../data"

export const displays = { value: "总资产", twr: "收益率", drawdown: "回撤" } as const
export type Metric = keyof typeof displays
const dayMs = 86_400_000
const width = 800
const height = 172

// Filter observations, never rebase returns: the ledger includes every external cash flow.
export function valuationWindow(series: Point[], metric: Metric, range: number, compare: boolean) {
  const end = Date.parse(series.at(-1)?.day ?? "")
  const rows = series.filter((v) => !range || end - Date.parse(v.day) < range * dayMs)
  const start = Date.parse(rows[0]?.day ?? "")
  const values = rows.flatMap((p) => (p[metric] == null ? [] : [Number(p[metric])]))
  const comparable = metric === "value" && rows.length > 0 && rows.every((v) => v.net != null)
  const withNet = comparable && compare
  const domain = withNet ? [...values, ...rows.map((p) => Number(p.net))] : [...values]
  if (metric !== "value" || !domain.length) domain.push(0)
  const low = Math.min(...domain)
  const high = Math.max(...domain)
  // Keep a small fee from filling the chart. Returns use percentage points.
  const floor = metric === "value" ? Math.max(0.02, Math.abs(high) * 0.01) : 0.5
  const extra = Math.max(0, floor - (high - low))
  const max = metric === "drawdown" ? high : high + extra / 2
  const min = low - (metric === "drawdown" ? extra : extra / 2)
  const y = (v: number) => 10 + ((max - v) / (max - min)) * (height - 20)

  const points = rows.map((row, i) => {
    const time = Date.parse(row.day)
    const x = (width * (time - start)) / (end - start || 1)
    const v = row[metric] == null ? null : Number(row[metric])
    const gap = i === 0 ? 0 : (time - Date.parse(rows[i - 1].day)) / dayMs
    return { row, x, y: v == null ? null : y(v), gap, estimated: v != null && row.estimated }
  })
  // A missing value breaks the path. Connect estimates and long intervals with dashes.
  let solid = "",
    dashed = "",
    net = ""
  let longest = 0
  const markers: number[] = []
  for (const [i, p] of points.entries()) {
    if (withNet) net += (i === 0 ? "M0 " : "H" + p.x + "V") + y(Number(p.row.net))
    if (p.y == null) continue
    const prev = points[i - 1]
    const next = points[i + 1]
    if (
      rows.length <= 24 ||
      prev?.y == null ||
      next?.y == null ||
      p.estimated !== prev.estimated ||
      p.gap > 7 ||
      next.gap > 7
    )
      markers.push(i)
    if (prev?.y == null) continue
    longest = Math.max(longest, p.gap)
    const segment = "M" + prev.x + " " + prev.y + "L" + p.x + " " + p.y
    if (p.estimated || prev.estimated || p.gap > 7) dashed += segment
    else solid += segment
  }
  return {
    points,
    valid: values.length,
    width,
    height,
    solid,
    dashed,
    net,
    markers,
    min,
    max,
    longest,
    comparable,
    estimates: points.filter((v) => v.estimated).length,
    missing: rows.length - values.length,
  }
}

export function closest(points: { x: number }[], x: number) {
  let left = 0,
    right = points.length - 1
  while (left < right) {
    const middle = Math.floor((left + right) / 2)
    if (points[middle].x < x) left = middle + 1
    else right = middle
  }
  return left === 0 || Math.abs(points[left].x - x) < Math.abs(points[left - 1].x - x) ? left : left - 1
}
