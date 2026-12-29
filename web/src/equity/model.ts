import { fit } from "../weights"
export { fit } from "../weights"
import { fmt } from "../core/format"
import { type Decimal } from "../data"
import definitions from "../../../quantagent/equity/factors.json" with { type: "json" }
import type { Metrics, Point } from "../lab/model"

export const root = "lab/equity"
export const frequencies = {
  once: "仅期初建仓",
  weekly: "每周",
  monthly: "每月",
  quarterly: "每季度",
  semiannual: "每半年",
  annual: "每年",
}
export const boards = ["沪市主板", "深市主板", "创业板", "科创板"] as const
export type Feature = keyof typeof definitions
export const features = definitions as unknown as Record<
  Feature,
  readonly [string, "high" | "low", string, string, string, string, string, string]
>
export const featureKeys = Object.keys(features) as Feature[]
export const fundamental = (key: Feature) =>
  key !== "dividend365" && !["价格动量", "风险与流动性"].includes(features[key][4])
export type Bound = {
  field: Feature
  minimum?: Decimal | null
  maximum?: Decimal | null
  scale?: "percentile" | "value"
}
export const labelBound = (b: Bound) => {
  const unit = b.scale === "percentile" ? "分位" : features[b.field][3]
  const number = (v: Decimal) => fmt(+v, 6, 0)
  return b.minimum == null
    ? "≤ " + number(b.maximum!) + unit
    : b.maximum == null
      ? "≥ " + number(b.minimum) + unit
      : number(b.minimum) + " – " + number(b.maximum) + unit
}
export type Board = (typeof boards)[number]
export interface Factor {
  field: Feature
  weight: Decimal
  direction: "high" | "low"
}
export const controls = {
  none: "保留原值",
  industry: "行业中性",
  size: "市值中性",
  industry_size: "行业 + 市值",
} as const
export type Control = keyof typeof controls
const bySize = (s: Selector) => s.neutralize === "size" || s.neutralize === "industry_size"
export interface Selector {
  neutralize?: Control
  max_per_industry?: number
  bounds?: Bound[]
  max_report_days?: number
  require_calendar?: boolean
  affordable?: boolean
  boards: Board[]
  factors: Factor[]
  count: number
  min_age: number
  min_amount: Decimal
  exclude_st: boolean
  liquid_top: number
  buffer: number
  weighting: "equal" | "inverse_vol"
}
export type Anchor = { symbol: string; weight: Decimal }
export type PolicyRule =
  | { method: "risk_budget"; lookback: number; shrink_pct: Decimal }
  | { method: "inverse_vol"; lookback: number }
  | { method: "relative" | "momentum"; lookback: number; top: number }
  | { method: "trend"; months: number }
export const policyNames = {
  risk_budget: "风险预算",
  inverse_vol: "波动率倒数",
  relative: "相对强度",
  momentum: "双动量",
  trend: "月均线",
}
export type PolicySignal = {
  method: PolicyRule["method"]
  start: string
  through: string
  bars: number
  cash: number
  assets: {
    symbol: string
    budget: number
    weight: number
    vol?: number
    risk?: number
    score?: number
    rank?: number
  }[]
}
export interface Study {
  rule?: PolicyRule | null
  not_before?: string | null
  name: string
  capital: Decimal
  start: string
  end: string
  benchmark: string | null
  frequency: keyof typeof frequencies
  selector: Selector | null
  fixed: Anchor[]
  reserve_pct: Decimal
  fee_bps: Decimal
  min_fee: Decimal
  etf_fee_bps: Decimal | null
  etf_min_fee: Decimal | null
  slippage_bps: Decimal
  buy_gap_pct: Decimal
  drift_pct: Decimal
  participation_pct: Decimal
}
export interface Saved {
  id: string
  version: number
  updated: string
  study: Study
}
export type Revisit = { study: Study; fingerprints: Record<string, string> }
export interface Asset {
  symbol: string
  name: string
  kind: "stock" | "etf"
  board: string
  listed: string
  exit?: string
  exit_source?: string
  payments?: number
  last_trade?: string
  conversion?: { successor: string; available: string }
  previous?: { symbol: string; until: string }
}
export interface Edition {
  price_fingerprint?: string
  financial_error?: string | null
  financial?: {
    fingerprint: string
    through: string
    first: string
    latest: string
    collected: string
    stocks: number
    periods: number
    reports: number
    versions: number
    additional: number
    shares: number
    checked: number
    sources: Record<string, string>
  } | null
  first: string
  start: string
  last: string
  days: number
  stocks: number
  delisted: number
  renamed: number
  etfs: number
  retired_etfs?: number
  uncovered_funds?: string[]
  calendar?: string[]
  checks: Record<string, number>
  links: Record<string, string>
  edition: string
  fingerprint: string
  source_sha256: string
  modified: string
  source: string
}
export interface Job {
  financial?: boolean
  running: boolean
  progress?: number
  phase?: string
  error?: string | null
}
export interface Catalog {
  assets: Asset[]
  summary: Edition | null
  job: Job
  error?: string
  reasons: Record<string, string>
}
export type Assets = Map<string, Asset>
export interface Filing {
  period: number
  known: number
  published: number
  confirmed: boolean
}
export interface Rejection {
  field: Feature
  value: number | null
  metric: number | null
  filing?: Filing | null
}
export interface PickRow {
  industry_code?: number
  filing?: Filing
  quantiles?: Partial<Record<Feature, number>>
  filtered?: number[]
  id: number
  symbol: string
  rank: number
  score: number
  selected: boolean
  kept: boolean
  weight: number
  values: number[]
  percentiles: number[]
  amount: number
  price: number
}
export interface Selection {
  industry?: { quarter: string; issued: string; age: number; page: string }
  base?: number
  coverage?: Partial<Record<Feature, number>>
  constraints?: { field: Feature; failed: number; remaining: number }[]
  signal: string
  pool: number
  eligible: number
  excluded: Record<string, number>
  slots: number
  selected: number
  rows: PickRow[]
  removed?: Record<string, number[]>
  issues?: Record<string, Rejection>
}
export interface Cycle {
  policy?: PolicySignal
  signal: string
  first: string
  buy_day?: string
  deferred: boolean
  pending?: number
  superseded?: number
  nav: string
  cash: string
  prior: string[]
  screen: Selection | null
  filled: number
  skipped: number
  cost: string
  targets: { symbol: string; weight: number; target: string; before: string; prior: number; reason: string }[]
  closing: {
    day: string
    nav: string
    cash: string
    receivable: string
    liquid_weight: number | null
    positions: Record<
      string,
      { symbol: string; shares: number; value: string; weight: number | null; frozen: boolean }
    >
  }
}
export function closingRows(c: Cycle) {
  const missing = Object.keys(c.closing.positions).filter(
    (symbol) => !c.targets.some((t) => t.symbol === symbol),
  )
  const all = [
    ...c.targets,
    ...missing.map((symbol) => ({
      symbol,
      weight: 0,
      target: "0",
      before: "0",
      prior: 0,
      reason: "换股入账",
    })),
  ]
  return all.map((t) => {
    const p = c.closing.positions[t.symbol]
    const actual = p?.weight ?? (+c.closing.nav ? 0 : null)
    return {
      ...t,
      actual,
      held: p?.shares ?? 0,
      after: p?.value ?? "0",
      code: p?.symbol ?? t.symbol,
      locked: p?.frozen ?? false,
      deviation: actual == null ? null : actual - t.weight,
    }
  })
}
export const costLabels = {
  commission: "佣金",
  slippage: "滑点",
  transfer: "过户费",
  stamp: "印花税",
  dividend_tax: "红利税",
}
export interface Order {
  cycle: string
  placed: string
  day: string
  symbol: string
  side: "buy" | "sell"
  quantity: number
  reference: string
  limit: string | null
  reserved: string
  volume_cap: number
  day_volume?: number
  volume_pct?: number
  open?: string | null
  up?: string
  down?: string
  value?: string
  fees?: Partial<Record<keyof typeof costLabels, string>>
  cost?: string
  cash?: string
  reason: string
}
interface Corporate {
  reset_nav?: string
  day: string
  symbol: string
  kind: string
  value?: string
  shares?: number
  per_share?: string
  pay?: string
  after?: number
  announcement?: string
  source?: string
  previous?: string
  successor?: string
  units?: string
  received?: string
  ratio?: Decimal
  fraction?: string
  bonus?: string | null
  offer?: number
  installment?: number
}
export interface Balance extends Point {
  cash: string
  receivable: string
  stock: string
  etf: string
  frozen: string
}
type DraftOrder = Pick<
  Order,
  "symbol" | "quantity" | "limit" | "reference" | "volume_cap" | "side" | "reserved" | "reason"
>
export interface Result {
  preview: {
    day: string
    review?: Pick<Cycle, "cash" | "nav" | "targets" | "screen" | "prior" | "signal" | "deferred">
    tickets?: DraftOrder[]
    pending?: DraftOrder[]
  } | null
  run_id: string
  engine: string
  fingerprint: string
  start: string
  end: string
  sessions: number
  benchmark: Omit<Metrics, "trade_count" | "trade_cost"> | null
  stats: Metrics & {
    peak_participation: {
      day: string
      symbol: string
      quantity: number
      volume: number
      pct: number
      side: "buy" | "sell"
    } | null
    cash: string
    pending: string
    turnover: string
    costs: Order["fees"]
    blocked: number
    stale_days: number
    reviews: number
    delistings: number
    exchanges: number
    liquidations: number
    frozen: string
    distributions: string
  }
  curve: Balance[]
  months: { year: number; months: (number | null)[]; total: number | null }[]
  positions: {
    symbol: string
    key: string
    shares: number
    kind: string
    value: string
    pnl: string
    weight: number
    contribution: number
    frozen: boolean
  }[]
  cycles: Cycle[]
  orders: Order[]
  events: Corporate[]
}
export interface Snapshot {
  study: Study
  result: Result
  summary: Edition
}
export const name = (a: Assets, s: string) => a.get(s)?.name ?? s
export const factor = (field: Feature, weight = 25): Factor => ({
  field,
  weight,
  direction: features[field][1],
})
export const percent = (x: number | null | undefined) => (x == null ? "—" : (x > 0 ? "+" : "") + fmt(x) + "%")
export const tone = (x: Decimal | null) => (Number(x) > 0 ? "positive" : Number(x) < 0 ? "negative" : "")
export const shown = (f: Feature, x: number) =>
  fmt(x, f === "turnover20" ? 0 : f === "eps" || f === "asset_turn" ? 4 : 2) + features[f][3]
export const yearsAgo = (day: string, n: number, first: string) => {
  const d = new Date(day + "T00:00:00Z")
  d.setUTCFullYear(d.getUTCFullYear() - n)
  d.setUTCDate(d.getUTCDate() + 1)
  return [d.toISOString().slice(0, 10), first].sort()[1]
}
export const fixedSum = (s: Study) =>
  Math.round(s.fixed.reduce((v, x) => v + Number(x.weight), 0) * 100) / 100
export const left = (s: Study) => Math.round((100 - Number(s.reserve_pct) - fixedSum(s)) * 100) / 100
export const equal = (list: string[], budget = 100): Anchor[] => {
  const cents = Math.round(budget * 100)
  return list.map((symbol, i) => ({
    symbol,
    weight: (Math.floor(cents / list.length) + (i < cents % list.length ? 1 : 0)) / 100,
  }))
}
export function appendFixed(s: Study, symbols: string[]) {
  if (!symbols.length) return s.fixed
  if (s.selector) {
    const amount = Math.max(symbols.length * 0.01, Math.min(left(s) / 2, 10 * symbols.length))
    return [...s.fixed, ...equal(symbols, amount)]
  }
  const budget = 100 - Number(s.reserve_pct)
  if (left(s) >= symbols.length * 0.01) return [...s.fixed, ...equal(symbols, left(s))]
  const mean = fixedSum(s) / (s.fixed.length || 1)
  return fit([...s.fixed, ...symbols.map((symbol) => ({ symbol, weight: mean }))], budget)
}
export const recipes: { name: string; details: string; factors: Factor[]; bounds: Bound[] }[] = [
  {
    name: "价值与现金质量",
    details: "低估值、持续盈利与现金支持",
    factors: [
      factor("pe_ttm", 30),
      factor("roe_ttm", 30),
      factor("cash_conversion", 25),
      factor("volatility60", 15),
    ],
    bounds: [
      { field: "debt", maximum: 65, scale: "value" },
      { field: "core_share", minimum: 50, scale: "value" },
    ],
  },
  {
    name: "盈利稳健",
    details: "扣非回报、连续盈利与低杠杆",
    factors: [
      factor("core_roe", 35),
      factor("profitable_quarters", 25),
      factor("cash_margin", 20),
      factor("debt", 20),
    ],
    bounds: [{ field: "pb", scale: "percentile", maximum: 75 }],
  },
  {
    name: "增长与改善",
    details: "关注营收与盈利增速，约束估值",
    factors: [
      factor("sales_ttm_yoy", 30),
      factor("q_profit_yoy", 25),
      factor("margin_change", 20),
      factor("momentum60", 25),
    ],
    bounds: [
      { field: "pe_core", scale: "percentile", maximum: 80 },
      { field: "sales_yoy", minimum: 0, scale: "value" },
    ],
  },
]
export function handpicked(
  symbols: string[],
  e: Edition,
  costs?: Pick<Study, "etf_fee_bps" | "etf_min_fee">,
): Study {
  return {
    ...presets(e)[0],
    ...costs,
    name: "手选组合 · " + symbols.length + " 只",
    selector: null,
    fixed: equal(symbols),
  }
}

export function presets(e: Edition): Study[] {
  const selector: Selector = {
    boards: ["沪市主板", "深市主板"],
    factors: [factor("momentum60", 40), factor("volatility60", 35), factor("dividend365", 25)],
    count: 6,
    min_age: 120,
    min_amount: 3000,
    exclude_st: true,
    liquid_top: 0,
    buffer: 2,
    weighting: "equal",
  }
  const base: Study = {
    name: "多因子选股 + ETF",
    capital: 100000,
    start: yearsAgo(e.last, 3, e.first),
    end: e.last,
    frequency: "monthly",
    benchmark: "510300.SH",
    reserve_pct: 0,
    fee_bps: 2,
    min_fee: 5,
    etf_fee_bps: null,
    etf_min_fee: null,
    slippage_bps: 2,
    buy_gap_pct: 2,
    drift_pct: 0,
    participation_pct: 0.1,
    selector,
    fixed: equal(["518880.SH", "513100.SH"], 40),
  }
  return [
    base,
    {
      ...base,
      name: "红利低波选股",
      fixed: [],
      selector: {
        ...selector,
        count: 10,
        factors: [factor("dividend365", 50), factor("volatility60", 30), factor("drawdown120", 20)],
      },
    },
    {
      ...base,
      name: "流动性与动量",
      frequency: "quarterly",
      fixed: [],
      selector: {
        ...selector,
        count: 8,
        liquid_top: 500,
        weighting: "inverse_vol",
        factors: [factor("momentum252_21", 60), factor("volatility60", 40)],
      },
    },
    {
      ...base,
      name: "股基等权组合",
      selector: null,
      fixed: equal(["600036.SH", "000001.SZ", "518880.SH", "512890.SH"]),
    },
    ...(e.financial
      ? recipes.map((recipe, i) => ({
          ...base,
          name: recipe.name + (i === 0 ? " + ETF" : ""),
          fixed: i === 0 ? base.fixed : [],
          selector: {
            ...selector,
            count: 8,
            factors: recipe.factors,
            bounds: recipe.bounds,
            max_report_days: 240,
          },
        }))
      : []),
  ]
}
export function openingDate(e: Edition, start: string, benchmark = false) {
  if (!start || start < e.first || start > e.last) return
  return benchmark ? e.calendar?.find((d) => d >= start) : e.calendar?.findLast((d) => d < start)
}
export function listedOn(a: Asset, date: string) {
  return a.listed <= date && (!a.exit || a.exit > date)
}
// Suggest a later start from the calendar and public listing dates only.
// Never search forward for a favorable opening print, fill, return or signal.
export function startAdvice(
  e: Edition,
  assets: Assets,
  range: Pick<Study, "start" | "end" | "benchmark">,
  rules: Pick<Study, "fixed" | "selector" | "rule" | "not_before">[],
) {
  const dates = e.calendar
  const { start, end, benchmark } = range
  if (!dates?.length || !start || !end || start >= end || start < e.first || end > e.last) return
  const index = (d: string) => {
    let a = 0,
      b = dates.length
    while (a < b) {
      const k = (a + b) >>> 1
      if (dates[k] < d) a = k + 1
      else b = k
    }
    return a
  }
  const today = index(start)
  if (today + 1 >= dates.length || dates[today + 1] > end) return { error: "区间内至少需要两个交易日" }
  let first = today,
    recommended = today,
    reason = "",
    hint = ""
  const fixed = [...new Set(rules.flatMap((s) => s.fixed.map((x) => x.symbol)))]
  const reference = benchmark && assets.get(benchmark)
  if (reference) {
    if (reference.exit && reference.exit <= end) return { error: "基准在区间内已退市，请更换或取消基准" }
    if (reference.listed > dates[today]) {
      first = index(reference.listed)
      reason = "基准 " + reference.symbol + " 在开始日尚未上市"
    }
  }
  for (const s of rules) {
    if (s.not_before && start < s.not_before && index(s.not_before) >= first) {
      first = index(s.not_before)
      reason = "本策略使用训练期参数，请从 " + s.not_before + " 起回测"
    }
    if (s.rule) {
      for (const { symbol } of s.fixed) {
        const a = assets.get(symbol)
        if (!a) continue
        const begin = index(a.listed)
        let visible = begin + 1
        if ("lookback" in s.rule) visible += s.rule.lookback
        else {
          let count = 1
          for (; visible < dates.length && count < s.rule.months; visible++) {
            if (dates[visible - 1].slice(0, 7) !== dates[visible].slice(0, 7)) count++
          }
        }
        if (visible > first) {
          first = visible
          reason = symbol + " 在首次调仓前没有足够的历史数据，请推迟开始日"
        }
      }
    }
    for (const f of [...(s.selector?.factors ?? []), ...(s.selector?.bounds ?? [])]) {
      // The panel has all of 2015 before the first allowed trade in 2016.
      // Only the longest observation windows can cross its left boundary.
      let next = 0
      if (f.field === "momentum252_21") next = 253
      if (f.field === "dividend365") {
        const from = new Date(dates[0] + "T00:00:00Z")
        from.setUTCDate(from.getUTCDate() + 365)
        next = index(from.toISOString().slice(0, 10)) + 1
      }
      if (next > first) {
        first = next
        reason = features[f.field][0] + " 在首期信号日预热不足"
      }
    }
  }
  for (const symbol of fixed) {
    const a = assets.get(symbol)
    if (!a) continue
    const listed = index(a.listed)
    if (listed + 1 > first) {
      first = listed + 1
      reason = symbol + " 于 " + a.listed + " 上市，首期需有前收"
    }
    if (listed + 20 > recommended) {
      recommended = listed + 20
      hint = symbol + " 首期上市不足 20 个交易日，买单会跳过"
    }
  }
  const hasWindow = (i: number) =>
    i + 1 < dates.length &&
    dates[i + 1] <= end &&
    fixed.every((k) => !assets.get(k)?.exit || assets.get(k)!.exit! > dates[i - 1])
  if (first > today || recommended > today) {
    const next = Math.max(first, recommended)
    const chosen = hasWindow(next) ? next : first > today && hasWindow(first) ? first : null
    return { error: reason, hint: hint || reason, next: chosen == null ? undefined : dates[chosen] }
  }
  return undefined
}
export function validate(study: Study, e: Edition, assets: Assets) {
  if (study.not_before && study.start < study.not_before)
    return "本策略使用训练期参数，请从 " + study.not_before + " 起回测"
  if (study.rule) {
    const r = study.rule
    if ("lookback" in r && (!Number.isInteger(r.lookback) || r.lookback < 20 || r.lookback > 750))
      return "回看窗口须为 20 至 750 个交易日"
    if ("top" in r && (!Number.isInteger(r.top) || r.top < 1)) return "请填写整数入选数量"
    if ("months" in r && (!Number.isInteger(r.months) || r.months < 2 || r.months > 36))
      return "均线窗口须为 2 至 36 个月"
    if ("shrink_pct" in r && (r.shrink_pct === "" || +r.shrink_pct < 0 || +r.shrink_pct > 100))
      return "收缩比例须在 0 至 100 之间"
    if (study.fixed.length < 2 || study.fixed.some((a) => assets.get(a.symbol)?.kind !== "etf"))
      return "动态配置需要至少两只场内 ETF，个股请使用选股预算"
    if ("top" in study.rule && study.rule.top > study.fixed.length) return "入选数不能超过候选 ETF 总数"
    if (study.rule.method === "inverse_vol" || "top" in study.rule) {
      const weights = study.fixed.map((a) => +a.weight)
      if (Math.max(...weights) - Math.min(...weights) > 0.010001)
        return "本规则使用等分候选池，请平分 ETF 预算"
    }
  }
  const valid = (v: Decimal, min: number, max: number) =>
    v !== "" &&
    Number.isFinite(+v) &&
    +v >= min &&
    +v <= max &&
    Math.abs(+v * 100 - Math.round(+v * 100)) < 1e-6
  if (!study.name.trim() || study.name.length > 60) return "方案名须为 1 至 60 字"
  if (!valid(study.capital, 0.01, 100000000)) return "本金需在 0.01 至 1 亿之间，最多两位小数"
  if (!study.start || !study.end || study.start >= study.end || study.start < e.first || study.end > e.last)
    return "可用区间为 " + e.first + " 至 " + e.last
  if (!valid(study.reserve_pct, 0, 100) || study.fixed.some((x) => !valid(x.weight, 0.01, 100)))
    return "请检查权重，固定标的须大于零，最多两位小数"
  const missing = [...study.fixed.map((x) => x.symbol), ...(study.benchmark ? [study.benchmark] : [])].find(
    (x) => !assets.has(x),
  )
  if (missing) return missing + " 不在该版行情内，请检查上市日或更换"
  const timing = startAdvice(e, assets, study, [study])
  if (timing?.error) return timing.error
  const signal = openingDate(e, study.start)
  const unavailable = signal && study.fixed.find((t) => !listedOn(assets.get(t.symbol)!, signal))
  if (unavailable) {
    const item = assets.get(unavailable.symbol)!
    return (
      item.symbol +
      (item.listed > signal!
        ? " 于 " + item.listed + " 上市，首期须有前收盘价，请后移开始日"
        : " 已在首期之前退市，请提前开始日或更换")
    )
  }
  if (study.selector) {
    if (left(study) <= 0) return "请给因子选股留出资金，固定持仓与现金合计须小于 100%"
    const s = study.selector
    const all = [...s.factors, ...(s.bounds ?? [])]
    if (bySize(s) && s.factors.some((f) => f.field === "market_cap"))
      return "总市值不能对自身做市值中性化，请改用行业中性或换一个评分因子"
    if (
      s.max_per_industry != null &&
      (!Number.isInteger(s.max_per_industry) || s.max_per_industry < 0 || s.max_per_industry > 30)
    )
      return "行业上限请填写 0 至 30 之间的整数"
    if (bySize(s) || all.some((f) => fundamental(f.field))) {
      if (!e.financial) return e.financial_error || "请先在因子研究中同步历史财报"
      if (study.end > e.financial.through)
        return "请更新历史财报，或将结束日调至 " + e.financial.through + " 以内"
    }
    if (s.factors.length > 8 || (s.bounds?.length ?? 0) > 8) return "评分因子和筛选条件各支持 8 项"
    if (
      s.max_report_days !== undefined &&
      (!Number.isInteger(s.max_report_days) || s.max_report_days < 30 || s.max_report_days > 365)
    )
      return "财报期限请设为 30 至 365 天"
    if (
      s.bounds?.some(
        (b) =>
          (b.minimum == null && b.maximum == null) ||
          (b.minimum != null && b.maximum != null && +b.minimum > +b.maximum),
      )
    )
      return "请检查因子筛选的上下限"
    if (!s.boards.length) return "请选择至少一个板块"
    if (!s.factors.length || s.factors.some((f) => !valid(f.weight, 0.01, 100)))
      return "每个因子权重须在 0.01 至 100 之间"
    if (!Number.isInteger(s.count) || s.count < 1 || s.count > 30) return "持股只数应在 1 至 30 之间"
    if (!Number.isInteger(s.min_age) || s.min_age < 20 || s.min_age > 750 || !valid(s.min_amount, 0, 1e7))
      return "请检查上市天数和成交额门槛"
    if (!Number.isInteger(s.buffer) || s.buffer < 0 || s.buffer > 100)
      return "排名缓冲需为 0 至 100 之间的整数"
    if (
      !Number.isInteger(s.liquid_top) ||
      s.liquid_top < 0 ||
      s.liquid_top > 6000 ||
      (s.liquid_top > 0 && s.liquid_top < s.count)
    )
      return "流动性范围须为 0 或介于持股只数和 6000 之间的整数"
  } else if (!study.fixed.length || left(study) !== 0)
    return "固定持仓与现金须合计 100%，还差 " + fmt(left(study), 2, 0) + "%"
  if (
    ![study.fee_bps, study.slippage_bps, study.etf_fee_bps ?? 0].every((n) => valid(n, 0, 100)) ||
    ![study.min_fee, study.etf_min_fee ?? 0].every((n) => valid(n, 0, 1000))
  )
    return "请检查佣金、最低费用与滑点"
  if (
    !valid(study.drift_pct, 0, 20) ||
    !valid(study.participation_pct, 0.01, 5) ||
    !valid(study.buy_gap_pct, 0, 20)
  )
    return "请检查调仓偏差、成交量上限与限价空间"
  return ""
}
