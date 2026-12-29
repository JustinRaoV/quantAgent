import { priceOverlay } from "./overlay"
import { color, fmt } from "../core/format"
import { percentage } from "./periodStats"
import { sign, type Bar, type ChartMode, type Detail, type SeriesType } from "./model"

export interface Line {
  name: string
  values: (number | null)[]
  stroke: string
  dotted?: boolean
  overlay?: boolean
  digits: number
}
export interface Plot {
  stepsLabel?: string
  volumeUnit?: "股" | "份"
  days: string[]
  lines: Line[]
  bars?: Bar[]
  scale: "price" | "percent" | "multiple" | "rate" | "level" | "bp"
  labels?: string[]
  marker?: number
  empty?: string
  note?: string
  compounded?: boolean
  baseline?: number
  baselineName?: string
}
export interface Zoom {
  first: string
  last: string
}
export const ranges = [
  [1, "1个月"],
  [3, "3个月"],
  [6, "6个月"],
  [12, "1年"],
  [36, "3年"],
  [60, "5年"],
  [0, "全部"],
] as const
export const kinds = {
  price: "价格与净值",
  candles: "日 K",
  premium: "折溢价",
  valuation: "指数估值",
  compare: "对比走势",
}
export const comparisons = { total: "累计收益", premium: "折溢价", drawdown: "区间回撤" }
function floor(day: string, n: number) {
  if (!n) return ""
  const d = new Date(day + "T00:00:00Z")
  const date = d.getUTCDate()
  d.setUTCMonth(d.getUTCMonth() - n)
  if (d.getUTCDate() !== date) d.setUTCDate(0)
  return d.toISOString().slice(0, 10)
}
export function windowed<T extends { day: string }>(data: T[], months: number, zoom: Zoom | null) {
  if (!data.length) return []
  const start = zoom?.first ?? floor(data.at(-1)!.day, months)
  return data.filter((d) => d.day >= start && (!zoom || d.day <= zoom.last))
}
const missing = (text: string): Plot => ({ days: [], lines: [], scale: "price", empty: text })
export const formatValue = (value: number | null, field: Plot["scale"], digits = 2) =>
  field === "bp"
    ? sign(value, digits, " bp")
    : field === "percent"
      ? sign(value, digits)
      : value != null && field === "rate"
        ? fmt(value, digits) + "%"
        : fmt(value, digits)
export function compare(
  all: { item: { name: string }; bars: Bar[] }[],
  months: number,
  zoom: Zoom | null,
  type: SeriesType | "gap",
  reference = 0,
): Plot {
  if (!all.length) return missing("暂无可比较的交易日")
  const maps = all.map((s) => new Map(s.bars.map((b) => [b.day, b])))
  const shared = all[0].bars.filter((b) => maps.every((map) => map.has(b.day)))
  const span = windowed(shared, months, zoom)
  if (span.length < 2) return missing("所选标的没有足够的共同交易日，请扩大时间范围")
  const days = span.map((b) => b.day)
  if (type === "premium" && !days.some((day) => maps.every((map) => map.get(day)?.premium != null)))
    return missing("区间内没有共同的同日净值，请检查净值覆盖")
  const lines = maps.map((m, i) => {
    const initial = m.get(days[0])!.total
    let high = initial
    const values = days.map((day) => {
      const b = m.get(day)!
      high = Math.max(high, b.total)
      if (type === "premium") return b.premium
      return percentage(b.total / (type === "drawdown" ? high : initial) - 1)
    })
    return { name: all[i].item.name, values, stroke: color(i), digits: 2 }
  })
  if (type === "gap") {
    if (!lines[reference]) return missing("请先选择比较基准")
    const base = lines[reference].values
    return {
      days,
      scale: "bp",
      lines: lines.map((line, j) => ({
        ...line,
        dotted: j === reference,
        digits: 1,
        values: line.values.map((x, i) =>
          x == null || base[i] == null ? null : Math.round((x - base[i]) * 1e6) / 1e4,
        ),
      })),
      note: "各自累计收益减去" + lines[reference].name + "的累计收益，1 bp = 0.01 个百分点",
    }
  }
  return {
    days,
    lines,
    scale: "percent",
    compounded: type === "total",
    note:
      type === "premium"
        ? "按各自同日收盘价与净值计算，空缺不填补"
        : type === "total"
          ? "首日归零，计入分红与折算"
          : "相对区间内此前最高总收益水平",
  }
}
export function plot(
  data: Detail[],
  mode: ChartMode,
  months: number,
  zoom: Zoom | null,
  multiple: "pe" | "pb",
  comparison: SeriesType,
): Plot {
  const item = data[0]
  if (!item) return missing("正在读取本地行情")
  if (mode === "compare") return compare(data, months, zoom, comparison)
  if (mode === "valuation") {
    const source = item.multiples?.[multiple]
    if (!source)
      return missing(
        item.item.ref?.gold || item.item.ref?.five
          ? "黄金和国债不适用股票估值倍数"
          : "该指数暂无可核对的历史估值",
      )
    const rows = windowed(source, months, zoom)
    const values = rows.map((p) => Number(p.value))
    const sorted = [...values].sort((a, b) => a - b)
    const mid = (sorted[Math.floor(values.length / 2)] + sorted[Math.floor((values.length - 1) / 2)]) / 2
    return {
      days: rows.map((r) => r.day),
      lines: [
        {
          name: multiple === "pe" ? "市盈率 PE · TTM" : "市净率 PB · MRQ",
          values,
          stroke: "var(--line)",
          digits: 2,
        },
      ],
      scale: "multiple",
      note: "按数据源估值采样日绘制",
      baseline: mid,
      baselineName: "区间中位",
    }
  }
  return pricePlot(item, mode, months, zoom)
}

export function pricePlot(
  item: { bars: Bar[]; item: { premium?: Detail["item"]["premium"] } },
  mode: ChartMode,
  months: number,
  zoom: Zoom | null,
  overlay = mode === "candles" ? "short" : "",
): Plot {
  const bars = windowed(item.bars, months, zoom)
  const days = bars.map((b) => b.day)
  if (mode === "premium") {
    const values = bars.map((b) => b.premium)
    if (!values.some((v) => v != null)) return missing("该区间没有可配对的同日收盘价和单位净值")
    const mid = item.item.premium
    return {
      days,
      lines: [{ name: "同日折溢价", stroke: "var(--line)", values, digits: 2 }],
      bars,
      scale: "percent",
      baseline: mid?.median,
      baselineName: mid ? "近 " + mid.count + " 日中位" : undefined,
      note: "空缺不填补，剔除份额折算日",
    }
  }
  const hasOHLC = bars.every((b) => b.high != null && b.low != null)
  if (mode === "candles" && !hasOHLC) return missing("该区间缺少最高价或最低价，请更新资料或缩短区间")
  const closing: Line = {
    name: "收盘价",
    values: bars.map((b) => Number(b.close)),
    stroke: "var(--line)",
    digits: 3,
  }
  const lines = [closing]
  if (mode === "price" && bars.some((b) => b.nav)) {
    lines.push({
      name: "单位净值",
      values: bars.map((b) => (b.nav == null ? null : Number(b.nav))),
      stroke: "var(--gold)",
      digits: 4,
      dotted: true,
    })
  }
  if (overlay) lines.push(...priceOverlay(item.bars, days, overlay, lines.length > 1))
  const split = bars.some((b) => b.split || b.conversion)
  return { days, lines, scale: "price", bars, note: split ? "含份额折算，原价跳变不代表投资损益" : undefined }
}

export function geometry(
  data: Plot,
  width: number,
  candles: boolean,
  tall: boolean,
  viewport: number,
  reader = false,
) {
  const { lines, days, bars } = data
  const series = lines.flatMap((line) => line.values.filter((v): v is number => v != null))
  if (candles && bars) for (const b of bars) series.push(Number(b.high), Number(b.low))
  if ((data.scale === "percent" || data.scale === "bp") && !data.bars) series.push(0)
  let min = Math.min(...series),
    max = Math.max(...series)
  if (!series.length) {
    min = 0
    max = 1
  }
  const span = Math.max(max - min, 0.00001, Math.abs(max) * 0.0005)
  const height = reader
    ? Math.max(210, Math.min(560, Math.round(viewport * (width < 630 ? 0.32 : 0.405))))
    : tall
      ? Math.max(290, Math.min(Math.floor(viewport * 0.56), 680))
      : width < 470
        ? 225
        : Math.min(viewport < 830 ? 238 : 300, width < 750 ? 253 : 273)
  const intervals = height < 245 ? 4 : tall ? 7 : 5
  const rough = span / intervals
  const base = 10 ** Math.floor(Math.log10(rough))
  const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * base >= rough) ?? 10) * base
  const bottom = Math.floor((min + step * 1e-7) / step)
  const top = Math.ceil((max - step * 1e-7) / step)
  const ticks = Array.from({ length: Math.max(1, top - bottom + 1) }, (_, i) =>
    Number(((i + bottom) * step).toPrecision(10)),
  )
  const pad = Math.max(span * 0.07, step * 0.22)
  const lo = min - pad,
    hi = max + pad
  const labels = ticks.filter((v) => v >= lo && v <= hi)
  const digits = Math.min(
    5,
    Math.max(0, Math.ceil(-Math.log10(step))) +
      (step.toFixed(6).replace(/0+$/, "").split(".")[1]?.length > Math.max(0, Math.ceil(-Math.log10(step)))
        ? 1
        : 0),
  )
  const axis = (v: number) =>
    fmt(v, digits) +
    (data.scale === "percent" || data.scale === "rate" ? "%" : data.scale === "bp" ? " bp" : "")
  const axisW = Math.max(45, ...labels.map((v) => axis(v).length * 7 + 12))
  const left = axisW,
    right = width - (width < 420 ? 7 : 14),
    upper = 9,
    lower = height - 28
  const volume = data.scale === "price" && bars?.some((b) => b.volume)
  const plane = lower - (volume ? (width < 470 ? 43 : 56) : 0)
  const x = (i: number) => left + ((right - left) * (i + 0.5)) / Math.max(1, days.length)
  const y = (v: number) => upper + ((plane - upper) * (hi - v)) / (hi - lo)
  const volumeMax = volume ? Math.max(1, ...bars!.map((b) => Number(b.volume))) : 0
  const space = (right - left) / Math.max(1, days.length)
  const barWidth = Math.min(18, Math.max(0.55, space * 0.67))
  const xTicks = data.labels
    ? days.length
    : Math.min(
        days.length,
        Math.max(
          2,
          Math.floor((right - left) / (days[0]?.slice(0, 4) === days.at(-1)?.slice(0, 4) ? 91 : 115)) + 1,
        ),
      )
  const dates = Array.from({ length: xTicks }, (_, i) =>
    Math.round(((days.length - 1) * i) / Math.max(1, xTicks - 1)),
  )
  const path = (values: (number | null)[], fill = false) => {
    let seg = "",
      first = -1,
      end = -1
    const finish = () => {
      if (first !== -1 && fill) seg += "L" + x(end).toFixed(2) + " " + plane + "H" + x(first).toFixed(2) + "Z"
      first = -1
    }
    for (const [i, n] of values.entries()) {
      if (n === null) {
        finish()
        continue
      }
      seg += (first === -1 ? "M" : "L") + x(i).toFixed(2) + " " + y(n).toFixed(2)
      if (first === -1) first = i
      end = i
    }
    finish()
    return seg
  }
  return {
    axis,
    labels,
    x,
    y,
    dates,
    space,
    left,
    right,
    upper,
    lower,
    height,
    plane,
    volumeMax,
    barWidth,
    path,
    lo,
    hi,
  }
}
