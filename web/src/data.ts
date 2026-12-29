import type { BasketRevisit } from "./equity/basket"
import type { Revisit } from "./equity/model"
import type { Study as ETFStudy } from "./lab/model"

export type Decimal = string | number
export type D = Decimal | null
export interface Quote {
  id?: number
  symbol: string
  price: string
  day: string
  source: string
  url: string | null
  manual: number
  fetched: string
  entry_id?: number
}
interface Account {
  provider?: Provider | null
  id: number
  name: string
  currency: string
  cash: string
  value: D
  fx: D
  income: string
  fees: string
}
export interface Asset {
  symbol: string
  name: string
  category: string
  currency: string
  maturity: string | null
  watching: number
  online: boolean
  quote: Quote | null
}
export const listedTicker = (symbol: string) => /^(5\d{5}\.SH|15\d{4}\.SZ)$/.test(symbol)
export const researchable = (asset: Pick<Asset, "category" | "symbol">) =>
  asset.category === "etf" && listedTicker(asset.symbol)

export interface Position extends Asset {
  account: number
  account_name: string
  quantity: string
  value: D
  local_value: D
  basis: D
  weight: D
  return_pct: D
  unrealized: D
  income: string
  gap: string | null
}
export interface Point {
  day: string
  value: D
  drawdown: D
  net: D
  flow: D
  twr: D
  estimated: boolean
}
interface Policy {
  label: string
  goal: D
  deadline: string | null
  reserve: D
  cap: D
  drawdown: D
  horizon: string
  risk: string
}
interface Portfolio {
  accounts: Account[]
  positions: Position[]
  value: D
  net: D
  pnl: D
  twr: D
  irr: D
  cash: D
  count: number
  asof: string
  start: string | null
  max_drawdown: D
  drawdown: D
  estimated: boolean
  adjusted: string | null
  series: Point[]
  risks: Issue[]
  policy: Policy
  goal_pct: D
  gaps: Record<string, string>
}
export interface Entry {
  id: number
  account: number
  day: string
  symbol: string | null
  kind: string
  amount: D
  gross: D
  currency: string
  quantity: D
  price: D
  cost: D
  fee: D
  destination: number | null
  received: D
  ref: string
  note: string
  voided: string | null
  void_reason: string | null
}
export type BucketKey = string
export type Provider = "cinda" | "guojin" | "ths" | "cib" | "other"
export type RuleMode = "rebalance" | "band" | "buy_only"
export const rules = { rebalance: "目标再平衡", band: "阈值再平衡", buy_only: "只买不卖" }
export interface Target {
  key: BucketKey
  label: string
  weight: Decimal
  kind: "etf" | "deposit"
}
export interface Channel {
  cash_pct: Decimal
  account: number
  provider: Provider
}
export interface Route {
  account: number
  symbol: string
  bucket: BucketKey
  lot: D
  fee_bps: Decimal
  min_fee: Decimal
  min_buy: Decimal
}
export interface Config {
  id: string
  version: number
  name: string
  mode: RuleMode
  band_pct: Decimal
  band_scope?: "all" | "asset"
  targets: Target[]
  archived: boolean
  capital: Decimal
  day_of_month: number
  enabled: boolean
  update_quotes: boolean
  routes: Route[]
  channels: Channel[]
}
export interface Balance {
  quote_id?: number | null
  symbol: string
  quantity: string
  available: string
  price: string | null
  ask: string | null
  cost: string | null
}
interface Statement {
  account: number
  day: string
  cash: string
  available_cash: string
  positions: Balance[]
  checked_at: string
  source: string
}
interface Check {
  status: "pending" | "confirmed" | "changed" | "stale"
  provider: Provider
  statement: Statement | null
}
export interface Bucket {
  key: BucketKey
  label: string
  value: D
  gap: D
  target: Decimal
  target_pct: Decimal
  weight: D
  planned: Decimal
  residual: D
  instruments: {
    account: number
    name: string
    currency: string
    symbol: string
    value: D
    quantity: Decimal
    available: Decimal
    quote: Quote | null
    bid: D
    ask: D
    rule: Route
  }[]
}
export interface Order {
  side: "buy" | "sell"
  bucket: BucketKey
  symbol: string
  account: number
  name: string
  quantity: Decimal
  unit: string
  price: Decimal
  amount: Decimal
  currency: string
  fee: Decimal
  day: string
  depends_on_sales: boolean
}
export interface Plan {
  strategy_name: string
  strategy_id: string
  mode: RuleMode
  reason: string
  quote_slot: string
  asof: string
  month: string
  budget: Decimal
  total: D
  cash: D
  revision: string
  status: "waiting" | "ready" | "balanced" | "limited"
  missing: string[]
  missing_quotes?: string[]
  warnings: string[]
  buckets: Bucket[]
  orders: Order[]
  projected_cash?: D
  reserve?: D
  funds: {
    account: number
    cash_pct?: Decimal
    name: string
    currency: string
    rate: D
    fx_quote?: Quote | null
    start: Decimal
    fees: Decimal
    sales: Decimal
    buys: Decimal
    remaining: Decimal
  }[]
}
export interface Month {
  filled?: Record<string, { quantity: Decimal; gross: Decimal; fees: Decimal; count: number }>
  plan: Plan
  created: string
  updated: string
  closed: string | null
  note: string | null
}
interface Issue {
  key: string
  level: string
  title: string
  body: string
}
interface Alert extends Issue {
  id: number
  run_id: string | null
  seen: string | null
  updated: string
}
export interface Note {
  id: number
  content: string
  created: string
  symbol: string | null
  kind: string
  run_id: string | null
  due: boolean
  review: string | null
  closed: string | null
  outcome: string | null
  context: {
    strategy_id?: string
    strategy_name?: string
    month?: string
    url?: string
    source_day?: string
    price_change?: D
  }
}
export type ETFExperiment = { study: ETFStudy; fingerprints: Record<string, string> }
export interface Query {
  strategy_id?: string
  mode: string
  question?: string
  symbols?: string[]
  online?: boolean
  plan_only?: boolean
  use_model?: boolean
  parent?: string | null
  trigger?: string
  threshold?: D
  premium_limit?: D
  experiment?: ETFExperiment | Revisit | BasketRevisit
  scenario?: { shocks: Record<string, string>; fx: string; contribution: string }
}
export interface Task {
  id: number
  title: string
  next_run: string
  enabled: number
  request: Query
  schedule: { time: string; frequency: string; weekday: number }
}
export interface Run {
  id: string
  slot?: string | null
  request: Query
  state: string
  created: string
  started: string | null
  finished: string | null
  engine: string | null
  parent: string | null
  task_id: number | null
  error: string | null
  attempts: number
}
interface Fact {
  id: string
  tool: string
  text: string
  source: string
  day: string
  url: string | null
  fetched: string | null
  level: string
}
export interface Report {
  title: string
  asof: string
  sections: { kind: string; label: string; text: string; refs: string[] }[]
  facts: Fact[]
  warnings: string[]
  calls: number
  tools: string[]
  model_used: boolean
  has_model_summary: boolean
  calculated?: boolean
}
export interface Result extends Run {
  plan: { name: string; label: string }[] | null
  report: Report | null
  steps: {
    id: number
    name: string
    label: string
    state: string
    result: { count?: number; error?: string; added?: number } | null
  }[]
}
export interface Data {
  today: string
  strategy: Config
  strategies: Config[]
  statement_routes: Route[]
  checks: Record<number, Check>
  plan: Plan
  months: Month[]
  portfolio: Portfolio
  assets: Asset[]
  quotes: Record<string, Quote>
  alerts: Alert[]
  notes: Note[]
  tools: Record<string, string>
  runs: Run[]
  tasks: Task[]
  status: {
    model: string | null
    worker: boolean
    last_tick: string | null
    clock_error: boolean
    allocation_ready?: boolean
    preview?: "empty" | "sample"
    version: string
    directory: string
    backup: string | null
    revision: number
    client_handoff: boolean
    vision: boolean
    container: boolean
    password_set: boolean
  }
}
export const golden = "CIB.GOLD"
export const providers = {
  cinda: "信达证券 · 同花顺",
  guojin: "国金证券",
  ths: "同花顺 · 其他券商",
  cib: "京东黄金 · 兴业银行",
  other: "其他账户",
}
export const categories: Record<string, string> = {
  stock: "股票",
  etf: "ETF",
  fund: "场外基金",
  gold: "黄金",
  bond: "债券",
  wealth: "理财",
  other: "其他",
}
export const currencies = ["CNY", "USD", "HKD", "EUR", "GBP", "JPY", "SGD", "AUD", "CAD", "CHF"]
export const kinds: Record<string, string> = {
  buy: "买入",
  sell: "卖出",
  deposit: "入金",
  withdraw: "出金",
  transfer: "转账",
  open: "期初持仓",
  dividend: "分红",
  interest: "利息",
  fee: "费用",
  split: "份额调整",
  balance: "现金更正",
  holding: "份额更正",
}
export const modes: Record<string, string> = {
  backtest: "策略回测复核",
  etf: "ETF 行情复核",
  stock: "股票研究",
  brief: "组合简报",
  ask: "投资问答",
  research: "标的研究",
  sync: "更新行情",
  risk: "风险检查",
  review: "决策复盘",
  watch: "价格监控",
}
export const states: Record<string, string> = {
  queued: "等待中",
  running: "研究中",
  done: "已完成",
  partial: "待核对",
  failed: "未完成",
  cancelled: "已取消",
  cancelling: "取消中",
  interrupted: "已中断",
}
export const active = (state: string) => ["queued", "running", "cancelling"].includes(state)
export const fullSymbol = (s: string) => {
  const t = s.trim().toUpperCase()
  return /^[15]\d{5}$/.test(t) ? t + (t.startsWith("5") ? ".SH" : ".SZ") : t
}
