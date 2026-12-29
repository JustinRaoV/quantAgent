import { fmt } from "../data"
import {
  features,
  root,
  type Control,
  type Board,
  type Factor,
  type Feature,
  type Study,
  type Job,
} from "../equity/model"

export const endpoint = root + "/optimization"
export const scopes = { main: "沪深主板", all: "沪深全市场", custom: "我的实验" }
export const phases = { train: "训练期", validation: "验证期", holdout: "留出期" }
export const stageKeys = Object.keys(phases) as Phase[]
export type Phase = keyof typeof phases
export type Split = Exclude<Phase, "train">
export type Slot = keyof typeof scopes
export type Mode = "adjusted" | "raw"
export type N = number | null
export interface Design {
  boards: Board[]
  capital: number
  control: Control
  start: string
  validation: string
  holdout: string
  end: string
  require_calendar: boolean
  candidates: Feature[]
  reference: Factor[]
  buffer: number
  stock_count: number
  stock_pct: number
  max_per_industry: number
  min_amount: number
  min_ic: number
  correlation: number
  factor_count: number
  coverage: number
  fee_bps: number
  min_fee: number
  slippage_bps: number
}
export type Progress = Job & {
  slot?: Slot
  compare_controls?: boolean
  started?: string
  cancelled?: boolean
}
export type Info = {
  checks: string | null
  standard: Design
  job: Progress
  cache: Partial<
    Record<
      Slot,
      {
        invalid?: boolean
        revealed?: boolean
        attempts?: number
        id?: string
        design?: Design
        as_of?: string
      }
    >
  >
}
export type Reason = {
  reason:
    | "outside"
    | "months"
    | "coverage"
    | "ic"
    | "spread"
    | "unstable"
    | "related"
    | "family"
    | "limit"
    | "selected"
  peer?: Feature
  correlation?: N
}
export interface Test {
  periods: number
  valid: number
  ic: N
  ir: N
  positive: N
  coverage: number
  average_n: N
  low: N
  high: N
  p: N
  q: N
  by: N
  matched: N
  weighted: N
  weighted_low: N
  weighted_high: N
  weighted_n: number
  weighted_q: N
  recent: N
  recent_n: number
  ex_small: N
  entered: N
  turnover: N
  years: Record<string, number>
  spread: N
  pairs: number
  groups: N[]
  confirmed?: boolean
}
export type Span = { from_day: string; through: string; months: number } & Record<Mode, Record<Feature, Test>>
export type Period = {
  phase: Phase | "gap"
  signal: string
  entry: string
  end: string
  pool: number
  industry: string
  issued: string
  age: number
  missing: number
  unknown_industry: number
  unknown_cap: number
  blocked: number
  ic: N[]
  raw_ic: N[]
  n: number[]
  raw_n: number[]
  spread: N[]
  raw_spread: N[]
}
export const friendly = {
  benchmark: "沪深 300",
  four_etfs: "四只 ETF 等分",
  fixed_raw: "四项指标选股",
  fixed_neutral: "同行业、相近规模选股",
  selected_equal: "多项指标等权选股",
  selected_shrunk: "多项指标加权选股",
  mixed_shrunk: "股票和三只 ETF",
}
export type Strategy = keyof typeof friendly
export type Selection = { chosen: Strategy; other: Strategy }
export const initialSelection: Selection = { chosen: "four_etfs", other: "benchmark" }
export type StudyView = { selection: Selection; split: Split }
export type StudyLaunch = StudyView & { visit: number }
export const strategyKeys = Object.keys(friendly) as Strategy[]
export const fundNames: Record<string, string> = {
  "513100.SH": "纳指 ETF",
  "518880.SH": "黄金 ETF",
  "511010.SH": "国内国债 ETF",
  "512890.SH": "红利低波 ETF",
  "510300.SH": "沪深 300 ETF",
}
export const shades: Record<Strategy, string> = {
  benchmark: "var(--muted)",
  four_etfs: "var(--line)",
  fixed_raw: "var(--amber)",
  fixed_neutral: "var(--purple)",
  selected_equal: "var(--rose)",
  selected_shrunk: "var(--cyan)",
  mixed_shrunk: "var(--good)",
}
export type Compare = { low: N; high: N; mean: number; wins: number }
export type Stats = {
  start: string
  end: string
  run_id: string
  return_pct: number
  max_drawdown: number
  sharpe: N
  cagr: N
  volatility: N
  ending: number
  pnl: number
  trade_count: number
  blocked: number
  trade_cost: number
  turnover: number
  turnover_year: N
  peak_day: string
  trough_day: string
  stale_days: number
  delistings: number
  reviews: number
  frozen: number
  blocked_by: Record<string, number>
  positive_months: number
  months: number
  worst_month: number
  mean_cash: number
  costs: Record<string, number>
  min_picks: N
  mean_picks: N
}
export type Curve = [string, number, number, number][]
export type Sim = Stats & {
  curve: Curve
  years: { year: number; months: N[]; total: number }[]
  positions: {
    key: string
    kind: string
    symbol: string
    shares: number
    weight: number
    value: string
    pnl: string
    contribution: number
    frozen: boolean
  }[]
  traded_boards: { star: number; growth: number }
  excess?: Compare
  vs_equal?: Compare
}
export type Omission = Compare & {
  without: number
  added: number
  cost: number
  drawdown: number
  q: N
  by: N
  study: Study
  run_id: string
}
export type Trial = {
  key: Strategy
  study: Study
  result: Sim
  stress: Stats
  frozen?: Stats | null
  omissions?: Partial<Record<Feature, Omission>>
}
export type Source = {
  issued: string
  members: number
  page: string
  quarter: string
  sha: string
  url: string
  excluded: string[]
}
export type Pair = Compare & {
  key: Strategy
  other: Strategy
  n: number
  ties: number
  corr: N
  q: N
  by: N
}
type CheckCell = Pick<
  Test,
  "ic" | "p" | "q" | "by" | "coverage" | "spread" | "weighted" | "weighted_q" | "confirmed"
> & { train: N; val: N }
type Joint = {
  weakest: string
  passes: number
  conservative: number
  n: number
  smallest: N
  q: number
  by: number
  p: number
  sign: boolean
}
export type ControlsCheck = {
  ids: Record<string, string>
  joint: Record<Feature, Joint>
  rows: Record<string, Record<Feature, CheckCell>>
}
export interface Report {
  checks?: ControlsCheck
  pairs: Partial<Record<Split, Pair[]>>
  as_of: string
  id: string
  slot: Slot
  fingerprint: string
  industry_sha: string
  frozen: string
  protocol: string
  version: string
  design: Design
  fields: Feature[]
  labels: Record<Strategy, string>
  revealed: boolean
  attempts: number
  views: number
  fit: {
    fields: Feature[]
    correlations: N[][]
    reasons: Record<Feature, Reason>
    months: number
    through: string
    from_day: string
    joint: number
    equal: number[]
    shrunk: number[]
    fallback: boolean
  }
  phases: { train: Span; validation: Span; holdout?: Span }
  periods: Period[]
  portfolios: { validation: Trial[]; holdout?: Trial[] }
  folds: {
    year: number
    through: string
    fields: Feature[]
    weights: number[]
    fallback: boolean
    tested: Partial<Record<Strategy, Stats>>
  }[]
  continuous: Trial[] | null
  sources: Source[]
}
export const label = (k: Feature) => features[k][0]
export const num = (n: N | undefined, digits = 3) => (n == null ? "—" : fmt(n, digits))
export const prob = (v: N) => (v == null ? "—" : v < 0.001 ? "<0.001" : fmt(v, 3))
export const bp = (n: N) => (n == null ? "—" : (n > 0 ? "+" : "") + fmt(n, 2))
export const range = (a: string, b: string) =>
  a.slice(0, 7).replace("-", ".") + " – " + b.slice(0, 7).replace("-", ".")
export const evidence = (test?: Test) =>
  test?.confirmed
    ? test.by != null && test.by <= 0.1
      ? "BY 也通过"
      : "通过 BH"
    : test?.ic == null
      ? "不可检验"
      : "证据不足"
export const reasonText = (r: Reason) => {
  if (r.reason === "related" && r.peer)
    return r.correlation == null
      ? "与" + label(r.peer) + "共同样本不足"
      : "与" + label(r.peer) + "重合 · " + num(r.correlation, 2)
  return {
    selected: "训练入选",
    outside: "未参与筛选",
    months: "样本期不足",
    coverage: "覆盖不足",
    ic: "IC 未达标",
    spread: "分层差非正",
    unstable: "跨年不稳",
    related: "信号重合",
    family: "同类已满",
    limit: "名额已满",
  }[r.reason]
}
export const treated = (d: Design) => d.control !== "none"
export const ndays = (d: Design) =>
  [d.start, d.validation, d.holdout, d.end].map((x) => +x.slice(0, 4) * 12 + Number(x.slice(5, 7)))
export const unseen = (d: Design) => d.validation >= d.holdout || d.start >= d.validation || d.end < d.holdout
export function checkConfig(d: Design, last: string) {
  if (!d.boards.length) return "至少选择一个股票板块。"
  if (!d.start || !d.validation || !d.holdout || !d.end || unseen(d))
    return "请按时间顺序设置训练、验证和留出区间。"
  const [a, b, c, e] = ndays(d)
  if (a + 37 > b || d.start < "2016-02-01") return "从 2016 年 2 月起可用，剔除隔离月后需至少 36 个训练月。"
  if (c - b < 12 || e - c < 11 || d.validation < "2020-01-01")
    return "验证从 2020 年起可选，验证和留出各需要至少一个年度。"
  if (d.end > last) return "截止日超出本机完整月份。"
  if (d.candidates.length === 1) return "请至少保留两个候选因子。"
  if (!d.reference.length || d.reference.some((f) => +f.weight <= 0 || +f.weight > 100))
    return "对照组至少一项，单项权重在 0.01 到 100 之间。"
  if (
    (d.control === "size" || d.control === "industry_size") &&
    d.reference.some((f) => f.field === "market_cap")
  )
    return "含市值控制时，请从对照组移除总市值。"
  return ""
}
