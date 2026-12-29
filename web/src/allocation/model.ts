import { fmt, money, pct, saveBlob } from "../data"
import { frequencies, type Study, type PolicyRule, type PolicySignal } from "../equity/model"
import type { Basket } from "../equity/basket"

export const root = "lab/allocation"
export const anchor = "equal.monthly"
export function reportControl(key: string) {
  switch (key) {
    case anchor:
      return "weather.monthly"
    case "dual252.monthly":
      return "dual.monthly"
    case "satellite":
    case "defensive":
    case "plus":
      return "equal.quarterly"
    case "blend":
      return "permanent.annual"
    default:
      return anchor
  }
}
export const spans = { full: "全程", early: "前段", late: "后段" }
export type Span = keyof typeof spans
export const periods: Span[] = ["full", "early", "late"]
export const groups = {
  core: "基准配置",
  mix: "比例变化",
  risk: "风险预算",
  trend: "趋势轮动",
  stock: "股票增强",
  control: "宽基对照",
  cadence: "调仓规则",
  basket: "策略组合",
}
export const cadence = { monthly: "月调", quarterly: "季调", semiannual: "半年调", annual: "年调" }
export type Freq = keyof typeof cadence
export const cycles = Object.keys(cadence) as Freq[]
export type Recipe = Study | Basket
export type Job = {
  slot?: string
  running: boolean
  phase?: string
  progress?: number
  error?: string
  cancelled?: boolean
}
export type AssetRow = {
  symbol: string
  target: number
  mean: number
  low: number
  high: number
  end: number
  value: number
  risk: number | null
  pnl: number
  peak_to_trough: number
  contribution: number
  days_absent: number
  target_days: number
}
export type History = Record<string, { target: number[]; weight: number[] }>
export interface Basic {
  return_pct: number
  cagr: number | null
  max_drawdown: number
  volatility: number | null
  sharpe: number | null
  trade_cost: number
  ending: number
}
export interface Result extends Basic {
  run_id: string
  start: string
  end: string
  initial: number
  sessions: number
  peak: string | null
  trough: string | null
  recovered: string | null
  underwater: number
  trade_count: number
  reviews: number
  costs: Record<string, number>
  turnover: number
  blocked: number
  cash: number
  unplanned: number
  stale_days: number
  up: number
  worst: number
  worst_date: string
  monthly: number[]
  risk: {
    rows: AssetRow[]
    decline: number
    high_water: number | null
    names_held: number
    blocked_by: Record<string, number>
    history?: History
  }
  rolling: Record<
    "12" | "24",
    {
      count: number
      minimum: number
      median: number
      maximum: number
      positive: number
      start: string
      end: string
    } | null
  >
  stress: Basic
}
export type SplitRow = Basic & {
  weight: number
  trades: number
  cash: number
  cash_by_strategy: [number | null, number | null]
  inactive: string[]
  error?: string
}
export const splitCash = (values: SplitRow["cash_by_strategy"]) =>
  values.map((x) => (x == null ? "—" : pct(x))).join(" / ")
export type Band = { low: number; high: number; adjusted: number; single: number; se: number }
type Contrast = {
  candidate: string
  control: string
  kind: string
  monthly: number
  years: number[]
  wins: number
  delta: Record<Span, number>
  stress: Record<Span, number>
  bands: (Band | null)[]
  consistent: boolean
}
export type Strategy = {
  id: string
  family: string
  name: string
  group: keyof typeof groups
  mix?: Record<string, number>
  frequency?: Freq | "once"
  parts?: Record<string, number>
  pair?: string
  rule?: PolicyRule
  drift_pct?: number
}
export type Evidence = Strategy &
  Record<Span, Result> & { years: (Basic & { year: number })[]; reference?: Contrast; matched?: Contrast }
export type Scenario = Pick<Basic, "return_pct" | "max_drawdown" | "ending" | "trade_cost"> & {
  start: string
  end: string
  cash: number
  first_cash: number
  trades: number
  run_id: string
}
export type FundedYear = Scenario & { lowest: number; low_date: string; principal_loss: number }
type Entry = {
  symbol: string
  quantity: number
  open: string
  value: string
  volume_cap: number
  day: string
  reason: string
}
export type StudyReport = {
  sensitivities?: {
    version: string
    opening: Record<string, Entry[]>
    rows: Record<
      string,
      {
        starts: Scenario[]
        first_year?: FundedYear[]
        caps: Record<string, Scenario>
        controls?: Record<"strict" | "size" | "flat", Record<Span, Scenario>>
      }
    >
  }
  id: string
  version: string
  protocol: string
  original: boolean
  fingerprint: string
  as_of: string
  main_id?: string
  calendar: Record<Span, string[]>
  rows: Record<string, Evidence>
  paths: Record<string, Record<Span, number[]>>
  tests: {
    contrasts: number
    passed: number
    months: number
    methods: { block_months: number[]; resamples: number }
  }
  diagnostics: Record<string, Basic & { start: string; end: string; cash: number }>
  observation_note?: string
  observation?: {
    calendar: string[]
    matched: number
    marks: Record<string, { return_pct: number; cents: number[] }>
  }
}
export type AllocationData = {
  job: Job
  error: string | null
  names: Record<string, string>
  symbols: Record<string, string>
  catalog: Strategy[]
  templates: Record<string, Recipe>
  reference: string
  windows: Record<Span, [string, string]>
  protocol: string
  market: { first: string; last: string; fingerprint: string; financial: boolean } | null
  current: boolean
  report: StudyReport | null
}
export type Recorded = AllocationData & { report: StudyReport }
export interface Path {
  name: string
  path: number[]
  result: Result
}
export type Run = Omit<Path, "name"> & {
  study: Recipe
  calendar: string[]
  cycles: {
    day: string
    signal: string
    buy_day: string | null
    cost: number
    filled: number
    skipped: number
    policy?: PolicySignal
    targets: { symbol: string; weight: number }[]
  }[]
}
export type Replay = {
  complete?: boolean
  candidate: Run
  baseline: Run | null
  issue: string | null
  fingerprint: string
}
export type Watch = {
  id: string
  created: string
  parameters: { first: string; last: string; study: Recipe; fingerprint: string }
}
export const yuan = (v: number) => money(v, "CNY", 0)
export const gain = (x: number | null, places = 2) => (x == null ? "—" : (x > 0 ? "+" : "") + pct(x, places))
export const diff = (x: number, places = 2) => (x > 0 ? "+" : "") + fmt(x, places)
export const weight = (v: number | null) => (v == null ? "—" : fmt(v, 2, 0) + "%")
export const label = (r: Strategy) =>
  r.name + (r.frequency && r.group !== "cadence" ? " · " + frequencies[r.frequency] : "")
export const windowStudy = (study: Recipe, start: string, end: string): Recipe => ({ ...study, start, end })
export const isBasket = (s: Recipe): s is Basket => "sleeves" in s
export function title(d: AllocationData, symbol: string) {
  const k = Object.keys(d.symbols).find((k) => d.symbols[k] === symbol)
  return symbol === "cash" ? "现金及应收" : symbol === "stock" ? "个股" : d.names[k ?? symbol] || symbol
}
export const ink: Record<string, string> = {
  "513100.SH": "var(--line)",
  "518880.SH": "#efa331",
  "511010.SH": "#24ad98",
  "512890.SH": "#9264df",
  "511260.SH": "#3289aa",
  "511090.SH": "#547b96",
  "510300.SH": "#d45a8f",
  "159980.SZ": "#9c723d",
  "159981.SZ": "#ef7f49",
  "159985.SZ": "#8aa647",
  cash: "var(--cash-key)",
  stock: "#d45a8f",
}
export function describe(d: AllocationData, r: Strategy) {
  const rule = r.rule
  if (rule?.method === "trend")
    return "收盘总回报高于近 " + rule.months + " 个月的均值才持有，未通过的部分留现金。"
  if (rule?.method === "risk_budget")
    return (
      "按过去 " +
      rule.lookback +
      " 个交易日的协方差分配，各标的目标风险占比 25%。向对角矩阵收缩 " +
      rule.shrink_pct +
      "%。"
    )
  if (rule?.method === "inverse_vol")
    return "最近 " + rule.lookback + " 个交易日波动越低，配置越多。计算目标权重时不采用相关性。"
  if (rule && "top" in rule)
    return (
      "按过去 " +
      rule.lookback +
      " 个交易日含分红收益选前 " +
      rule.top +
      " 只，" +
      (rule.method === "momentum" ? "只持有正收益标的，空位留现金。" : "排名达标即持有，允许负动量。")
    )
  if (r.parts)
    return (
      Object.entries(r.parts)
        .map(([id, w]) => label(d.report!.rows[id]) + " " + weight(w))
        .join("  /  ") + "。仅在期初分配，账户间不调拨。"
    )
  if (r.id === "hold") return "首日尝试建仓一次。未成交的份额不追买，分红到账后留现金。"
  if (r.drift_pct)
    return "每月检查。已持有的单项偏离目标至少 " + r.drift_pct + " 个百分点才调整，未建仓标的仍尝试买入。"
  if (r.family === "weather")
    return "权益 30%，国内国债 55%，黄金与三只商品期货 ETF 各占一半的剩余预算。无杠杆，不含通胀挂钩债。"
  if (r.family === "weather4") return "权益 30%，国内国债 55%，黄金 15%。以黄金代替多品种商品仓。"
  if (r.family === "permanent" || r.family === "split")
    return (
      "权益、黄金、国内 10 年国债与零息现金各 25%。" +
      (r.family === "split" ? "权益由纳指和红利低波平分。" : "权益采用沪深 300。")
    )
  if (r.family === "equal") return "纳指、黄金、中国 5 年国债、红利低波各 25%。511010 不提供美债敞口。"
  return Object.entries(r.mix || {})
    .map(([k, v]) => d.names[k] + " " + weight(v))
    .join("  ·  ")
}
export function fileCSV(lines: (string | number | null | undefined)[][], name: string) {
  const quote = (x: string | number | null | undefined) => {
    const value = String(x ?? "")
    return (
      '"' +
      (typeof x === "string" && /^[\s]*[=+@-]/.test(value) ? "'" : "") +
      value.replaceAll('"', '""') +
      '"'
    )
  }
  saveBlob(
    new Blob(["\ufeff" + lines.map((row) => row.map(quote).join(",")).join("\r\n")], {
      type: "text/csv;charset=utf-8",
    }),
    name + ".csv",
  )
}
