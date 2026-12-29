import { fmt, pct } from "../core/format"
import { type ETFExperiment } from "../data"
import { distribute, initial, yearsAgo, type Source } from "../lab/model"

interface Observation {
  day: string
  value: string
}
interface Dividend {
  ex: string
  pay: string
  cash: string
}
interface Distribution {
  start: string
  end: string
  close: string
  complete: boolean
  converted: boolean
  count: number | null
  cash: string | null
  ratio: number | null
  latest: Dividend | null
  pending: Dividend | null
}
export interface Notice {
  topic: string | null
  day: string
  title: string
  code: string
}
interface Premium {
  day: string
  close: string
  nav: string
  pct: number
  start: string
  count: number
  matched: number
  min: number
  max: number
  median: number
  rank: number | null
}
interface Reference {
  key: string
  day: string
  fetched: string
  pe: string | null
  pb: string | null
  dividend: string | null
  pe_rank: string | null
  pb_rank: string | null
  gold: string | null
  five: string | null
  ten: string | null
}
interface Profile {
  full: string
  kind: string
  manager: string
  tracker: string
  fee: string | null
  custody: string | null
  size: string | null
  size_day: string | null
  established: string | null
  fetched: string
}
export interface Item {
  symbol: string
  name: string
  day: string
  price: string
  previous: string
  change: string
  pct: number | null
  open: string
  high: string | null
  low: string | null
  volume: string | null
  approx_volume: boolean
  amount: string | null
  at: string | null
  iopv: string | null
  indicative: number | null
  stock: boolean
  profile: Profile | null
  index: string | null
  ref: Reference | null
  nav: Observation | null
  premium: Premium | null
  alert: Notice | null
  distribution: Distribution
  start: string
  first_entry?: string
  end: string
  count: number
  fingerprint: string
  excluded: string[]
  fetched: { price: string; history: string; nav: string | null; notices: string | null }
  issues: string[]
  spark: number[]
  r5: number | null
  r20: number | null
  r30: number | null
  r60: number | null
  r120: number | null
  r250: number | null
  ytd: number | null
  drawdown: number | null
  volatility: number | null
}
export interface Bar {
  day: string
  open: string
  high: string | null
  low: string | null
  close: string
  volume: string | null
  approx_volume: boolean
  total: number
  nav: string | null
  premium: number | null
  cash: string | null
  split: string | null
  conversion: boolean
}
export interface Detail {
  item: Item
  bars: Bar[]
  notices: Notice[]
  meta: Source
  dividends: Dividend[]
  splits: { day: string; ratio: string }[]
  multiples: { key: string; pe: Observation[]; pb: Observation[]; fetched: string } | null
  sources: { profile: string; nav: string; quote: string; ref: string | null; sheet: string | null }
}
export interface Board {
  items: Item[]
  invalid: string[]
  universe: string[]
  starters: string[]
  checked: string
  watch: string[]
}
export interface Update {
  updated: string[]
  issues: string[]
}
export type ChartMode = "price" | "premium" | "candles" | "valuation" | "compare"
export type SeriesType = "total" | "premium" | "drawdown"
export type FieldKey = "price" | "premium" | "valuation" | "returns" | "profile"
export type Scope = "全部" | "自选" | "计划" | "持仓" | "同标的" | "已选"
export const limit = 6
export const peerKey = (item: Item) => item.index || item.profile?.tracker || undefined
export const stillCurrent = (a: Item, b: Item) =>
  a.symbol === b.symbol &&
  a.fingerprint === b.fingerprint &&
  a.fetched.history === b.fetched.history &&
  a.fetched.nav === b.fetched.nav &&
  a.fetched.price === b.fetched.price &&
  a.fetched.notices === b.fetched.notices &&
  a.profile?.fetched === b.profile?.fetched &&
  a.ref?.fetched === b.ref?.fetched
export const noticeUrl = (s: string, n: Notice) =>
  "https://data.eastmoney.com/notices/detail/" + s.slice(0, 6) + "/" + n.code + ".html"
export const short = (s?: string | null) => s?.slice(5) ?? "—"
export const stamp = (s?: string | null) =>
  s
    ? new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Shanghai",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date(s))
    : "—"
export function sign(v?: number | string | null, digits = 2, unit = "%") {
  if (v == null || v === "" || !Number.isFinite(Number(v))) return "—"
  const n = Number(v)
  // A single price tick on a high-priced bond ETF can be below 0.005%.
  // Keep up to two extra decimal places only when the sign would precede zero.
  const max = unit === "%" && Math.abs(n) < 0.5 * 10 ** -digits ? digits + 2 : digits
  if (Math.abs(n) < 0.5 * 10 ** -max) return fmt(0, digits) + unit
  return (n > 0 ? "+" : "") + fmt(n, max, digits) + unit
}
export const tone = (v?: number | string | null) =>
  v == null ? "" : Number(v) > 0 ? "positive" : Number(v) < 0 ? "negative" : ""
export const wideNumber = (s: string | null, unit = "") => {
  if (s == null) return "—"
  const n = Number(s)
  return (n >= 1e8 ? fmt(n / 1e8) + "亿" : n >= 1e4 ? fmt(n / 1e4, 1) + "万" : fmt(n, 0)) + unit
}
export const indexName = (q: Item) =>
  q.index === "AU9999" ? "黄金 Au99.99" : q.profile?.tracker || "暂无跟踪标的"
export const basis = (q: Item) =>
  q.index === "AU9999"
    ? "上金所 · Au99.99 收盘"
    : q.index === "CGB5Y"
      ? "中债 · 国债收益率曲线"
      : "雪球基金 · 指数估值"
export function matches(q: Item, search: string) {
  return [q.name, q.symbol, q.profile?.tracker, q.profile?.full, q.profile?.manager, q.index]
    .join(" ")
    .toLowerCase()
    .replaceAll(" ", "")
    .includes(search.trim().toLowerCase().replaceAll(" ", ""))
}
export const totalFee = (q: Item) =>
  q.profile?.fee != null && q.profile.custody != null
    ? Number(q.profile.fee) + Number(q.profile.custody)
    : null
export const amountLabel = (q: Item) =>
  q.volume == null ? "—" : (q.approx_volume ? "≈" : "") + wideNumber(q.volume, "份")
export function studyFrom(items: Item[], all: Item[]): ETFExperiment {
  const end = items.map((q) => q.end).sort()[0]
  const study = initial(end, false, items.length === 1 ? "hold" : "rebalance")
  study.start = [yearsAgo(end, 3), ...items.map((q) => q.first_entry ?? q.start)].sort().at(-1)!
  const bench = all.find(
    (q) =>
      q.symbol === study.benchmark &&
      (q.first_entry ?? q.start) <= study.start &&
      q.end >= end &&
      !items.some((row) => row.symbol === q.symbol),
  )
  if (!bench) study.benchmark = null
  study.name = items.length === 1 ? items[0].name + " · 持有" : items.length + " 只 ETF · 月度等权"
  study.parts[0].name = study.name
  study.parts[0].targets = distribute(items.map((q) => ({ symbol: q.symbol, weight: 0 })))
  const fingerprints = Object.fromEntries(
    (bench ? [...items, bench] : items).map((q) => [q.symbol, q.fingerprint]),
  )
  return { study, fingerprints }
}
export const referenceText = (q: Item) => {
  const ref = q.ref
  if (!ref) return "—"
  if (ref.gold) return fmt(ref.gold) + " 元/克"
  if (ref.five) return "5 年 " + pct(ref.five, 4)
  return ref.pe ? "PE " + fmt(ref.pe) : "—"
}
