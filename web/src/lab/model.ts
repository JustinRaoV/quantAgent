import { fmt, money, pct } from "../core/format"
import { saveBlob } from "../core/http"
import { type Config, type Data, type Decimal, type RuleMode } from "../data"
import { encode, saveCsv } from "../csv"
import { fit } from "../weights"

export type Mode = "hold" | RuleMode | "ma" | "momentum"
export type Frequency = "weekly" | "monthly" | "quarterly"
export interface Target {
  symbol: string
  weight: Decimal | null
}
export interface Part {
  name: string
  weight: Decimal
  mode: Mode
  frequency: Frequency
  lookback: number
  top: number
  band_pct: Decimal
  band_scope?: Config["band_scope"]
  targets: Target[]
}
export interface Study {
  name: string
  capital: Decimal
  start: string
  end: string
  benchmark: string | null
  fee_bps: Decimal
  min_fee: Decimal
  slippage_bps: Decimal
  buy_gap_pct?: Decimal
  parts: Part[]
}
export interface Saved {
  id: string
  version: number
  updated: string
  study: Study
}
export interface Fund {
  symbol: string
  name: string
}
export interface Source extends Fund {
  fetched: string
  start: string
  end: string
  count: number
  dividends: number
  splits: number
  missing?: number
  fingerprint: string
  quotes_url: string
  events_url: string
  rights_citations?: string[]
  volume_checks: { days: string[]; url: string }[]
}
export interface Inventory {
  equity_ready?: boolean
  optimization_ready?: boolean
  studies: Saved[]
  series: Source[]
  invalid: string[]
}
export interface Point {
  day: string
  value: string
  return_pct: number
  drawdown: number
  benchmark?: number
  benchmark_drawdown?: number
}
export interface Metrics {
  initial: string
  ending: string
  pnl: string
  return_pct: number
  cagr: number | null
  max_drawdown: number
  peak_day: string | null
  trough_day: string | null
  volatility: number | null
  sharpe: number | null
  trade_count: number
  trade_cost: string
}
interface Trade {
  day: string
  signal_day: string | null
  placed: string
  reference: string
  limit: string | null
  symbol: string
  part: string
  side: "buy" | "sell"
  quantity: number
  price: string
  gross: string
  fee: string
  slippage: string
  cash: string
}
export interface Result {
  start: string
  end: string
  sessions: number
  stats: Metrics & {
    cash: string
    pending: string
    distributions: string
    fees: string
    slippage: string
    turnover: string
  }
  benchmark: Metrics | null
  benchmark_issue?: string | null
  curve: Point[]
  months: { year: number; months: (number | null)[]; total: number }[]
  parts: (Metrics & {
    name: string
    cash: string
    reviews: number
    contribution: number
    ending_pct: number
    small: string[]
  })[]
  trades: Trade[]
  unfilled: {
    part: string
    symbol: string
    day: string | null
    placed: string
    side: "buy" | "sell"
    qty: number
    reason: string
    signal_day: string
    reference: string
    limit: string | null
    opening: string | null
    sizing?: {
      constraint: "gap" | "budget"
      gap: string
      lot_value: string
      budget: string
      reserve: string
    }
  }[]
  opening: {
    cash: string
    planned_cash: string
    positions: {
      symbol: string
      price: string
      target: string
      quantity: number
      gross: string
      cost: string
      target_pct: number
      filled_pct: number
      gap: number
    }[]
  }
  correlations: (number | null)[][]
  decisions: {
    day: string
    part: string
    signal_day: string | null
    retained?: string[]
    trigger: "initial" | "scheduled" | "inside_band"
    gap: number | null
    scores: Record<string, number>
    targets: Record<string, number>
  }[]
  events: {
    day: string
    symbol: string
    part: string
    kind: "split" | "dividend"
    pay?: string
    qty: number
    ratio?: string
    unit?: string
    amount?: string
    after?: number
  }[]
  holdings: {
    symbol: string
    quantity: number
    value: string
    close: string
    weight: number
    parts: { name: string; quantity: number; value: string }[]
  }[]
  sources: Source[]
}
export interface Snapshot {
  study: Study
  result: Result
}
export const modes: Record<Mode, string> = {
  rebalance: "定期再平衡",
  hold: "买入持有",
  ma: "均线择时",
  momentum: "动量轮动",
  band: "阈值再平衡",
  buy_only: "只买不卖",
}
export const frequencies: Record<Frequency, string> = { weekly: "每周", monthly: "每月", quarterly: "每季度" }
export const descriptions: Record<Mode, string> = {
  rebalance: "按目标权重定期调整，先卖出超配部分，再买入低配部分。",
  hold: "期初建仓，此后不交易。分红到账后保留现金。",
  ma: "上期收盘高于均线时持有对应份额，其余留现金。",
  momentum: "按区间涨幅排名，等额买入前几名。非正收益的名额留现金。",
  band: "任一标的偏离目标达到阈值时，全组回到目标权重。",
  buy_only: "只动用已有现金补足低配项，不另行入金，不卖出。",
}
export const tickers: Record<string, string> = {
  "513100.SH": "纳指 ETF",
  "518880.SH": "黄金 ETF",
  "511010.SH": "人民币国债 ETF",
  "512890.SH": "红利低波 ETF",
  "510300.SH": "沪深 300 ETF",
  "510500.SH": "中证 500 ETF",
  "159915.SZ": "创业板 ETF",
}
export function label(symbol: string, sources: Fund[] = []) {
  return tickers[symbol] ?? sources.find((s) => s.symbol === symbol)?.name ?? symbol.slice(0, 6)
}
function equal(index: number, n: number) {
  return (Math.floor(10000 / n) + (index < 10000 % n ? 1 : 0)) / 100
}
export function distribute<T extends { weight: Decimal | null }>(items: T[]): T[] {
  return items.map((it, i) => ({ ...it, weight: equal(i, items.length) }))
}
export function sum(items: { weight: Decimal | null }[]) {
  return items.reduce((n, t) => n + Math.round(Number(t.weight) * 100), 0) / 100
}
export function yearsAgo(end: string, years: number) {
  const d = new Date(end + "T00:00:00Z")
  if (!Number.isFinite(d.getTime())) return ""
  const month = d.getUTCMonth()
  d.setUTCFullYear(d.getUTCFullYear() - years)
  if (d.getUTCMonth() !== month) d.setUTCDate(0)
  return d.toISOString().slice(0, 10)
}
const basket = Object.keys(tickers).slice(0, 4)
const equity = ["510300.SH", "510500.SH", "159915.SZ"]
export function template(mode: Mode): Part {
  const pool = mode === "momentum" ? [...equity, "513100.SH", "518880.SH"] : mode === "ma" ? equity : basket
  return {
    name: mode === "rebalance" ? "四资产等权" : modes[mode],
    mode,
    weight: 100,
    frequency: "monthly",
    lookback: mode === "ma" ? 120 : 60,
    top: 2,
    band_pct: 5,
    targets: pool.map((symbol, i) => ({
      symbol,
      weight: mode === "momentum" ? null : equal(i, pool.length),
    })),
  }
}
export function initial(end: string, combo = false, mode: Mode = "rebalance"): Study {
  const primary = template(mode)
  return {
    name: combo ? "核心与轮动" : primary.name,
    capital: 100000,
    start: yearsAgo(end, 3),
    end,
    benchmark: "510300.SH",
    fee_bps: 2,
    min_fee: 5,
    slippage_bps: 2,
    buy_gap_pct: 2,
    parts: combo
      ? [
          { ...primary, weight: 70 },
          { ...template("momentum"), weight: 30 },
        ]
      : [primary],
  }
}
export function required(study: Study) {
  const pool = study.parts.flatMap((p) => p.targets.map((t) => t.symbol))
  if (study.benchmark) pool.push(study.benchmark)
  return [...new Set(pool)]
}
const cents = (x: Decimal | null) => x !== null && /^\d+(\.\d{0,2})?$/.test(String(x))
export function validatePart(part: Part) {
  if (!part.name.trim()) return "请输入策略名称"
  if (!cents(part.weight)) return "策略资金占比最多保留两位小数"
  if (!part.targets.length) return "请至少添加一只 ETF"
  if (new Set(part.targets.map((t) => t.symbol)).size !== part.targets.length) return "请移除重复的 ETF"
  if (part.mode === "momentum") {
    if (part.targets.length < 2) return "动量轮动至少需要两只 ETF"
    if (!Number.isInteger(part.top) || part.top < 1 || part.top > part.targets.length)
      return "入选数应为 1 至标的总数之间的整数"
  } else if (sum(part.targets) !== 100 || part.targets.some((t) => !cents(t.weight) || Number(t.weight) <= 0))
    return "各项权重须大于 0，合计 100%"
  if (
    ["ma", "momentum"].includes(part.mode) &&
    (!Number.isInteger(part.lookback) || part.lookback < 2 || part.lookback > 500)
  )
    return "观察期应为 2 至 500 个交易日"
  if (
    part.mode === "band" &&
    !(cents(part.band_pct) && Number(part.band_pct) > 0 && Number(part.band_pct) <= 100)
  )
    return "偏离阈值应大于 0 且不超过 100，最多两位小数"
  return ""
}
export function validate(study: Study, today: string) {
  if (!study.start || !study.end || study.start >= study.end || study.end > today)
    return "请检查回测起止日，结束日不能晚于今天"
  const capital = Number(study.capital)
  if (!(capital > 0 && capital <= 1e10) || !cents(study.capital))
    return "初始资金须在 0.01 至 100 亿元之间，精确到分"
  if (study.parts.some((p) => capital * Number(p.weight) < 1)) return "每条策略至少分配 0.01 元"
  if (study.parts.length > 1 && (sum(study.parts) !== 100 || study.parts.some((p) => Number(p.weight) <= 0)))
    return "各策略资金占比须大于 0，合计 100%"
  if (new Set(study.parts.map((p) => p.name)).size !== study.parts.length) return "请为子策略设置不同的名称"
  for (const part of study.parts) {
    const msg = validatePart(part)
    if (msg) return study.parts.length > 1 ? part.name + " · " + msg : msg
  }
  if (required(study).length > 24) return "最多支持 24 只不同 ETF，含基准"
  if (!cents(study.buy_gap_pct ?? 2) || Number(study.buy_gap_pct ?? 2) > 20)
    return "买入限价空间需在 0% 至 20% 之间"
  if ([study.fee_bps, study.slippage_bps].some((x) => !cents(x) || Number(x) > 100))
    return "费率与滑点范围为 0 至 100 bp，最多两位小数"
  if (!cents(study.min_fee) || Number(study.min_fee) > 1000) return "最低佣金范围为 0 至 1,000 元，精确到分"
  return ""
}

export function unique(stem: string, names: string[]) {
  let name = stem.slice(0, 60)
  for (let i = 2; names.includes(name); i++) name = stem.slice(0, 53) + " " + i
  return name
}
export function fromMonthly(config: Config, today: string) {
  const targets: Target[] = []
  const missing: string[] = []
  for (const t of config.targets) {
    const codes = [...new Set(config.routes.filter((r) => r.bucket === t.key).map((r) => r.symbol))]
    if (t.kind === "deposit" || codes.length !== 1 || !/^(5[0-9]{5}\.SH|15[0-9]{4}\.SZ)$/.test(codes[0])) {
      missing.push(
        t.label +
          (t.kind === "deposit"
            ? "为积存金"
            : !codes.length
              ? "未绑定代码"
              : codes.length > 1
                ? "绑定多只证券"
                : "不属于沪深 ETF"),
      )
    } else targets.push({ symbol: codes[0], weight: t.weight })
  }
  if (missing.length)
    throw new Error(missing.join("，") + "。仅能导入每项对应一只沪深 ETF 的计划，不会自动替换品种。")
  const p = {
    ...template(config.mode),
    mode: config.mode,
    targets,
    name: config.name,
    band_pct: config.band_pct,
    band_scope: config.band_scope,
  }
  return { ...initial(today), name: p.name, capital: config.capital, parts: [p] }
}
// Merge only unconditional initial weights. Independent sleeves, trading
// costs and cash cannot be carried into a single monthly account.
export function monthlyAllocation(study: Study) {
  if (
    study.parts.length < 2 ||
    study.parts.some((p) => p.mode === "ma" || p.mode === "momentum" || validatePart(p)) ||
    sum(study.parts) !== 100
  )
    return null
  const pool = new Map<string, { symbol: string; weight: number; count: number }>()
  for (const part of study.parts) {
    for (const row of part.targets) {
      const value = pool.get(row.symbol) ?? { symbol: row.symbol, weight: 0, count: 0 }
      value.weight += Math.round(Number(part.weight) * 100) * Math.round(Number(row.weight) * 100)
      value.count++
      pool.set(row.symbol, value)
    }
  }
  const rows = fit([...pool.values()], 100)
  if (rows.length > 12 || rows.some((row) => !row.weight)) return null
  const name = study.name.slice(0, 49) + " · 合并月调"
  const targets = rows.map(({ symbol, weight }) => ({ symbol, weight }))
  const monthly: Study = { ...study, name, parts: [{ ...template("rebalance"), name, targets }] }
  return { rows, monthly }
}

export function eligible(study: Study) {
  const p = study.parts[0]
  return (
    study.parts.length === 1 &&
    p.frequency === "monthly" &&
    ["rebalance", "band", "buy_only"].includes(p.mode)
  )
}
export function toMonthly({ study, result }: Snapshot, data: Data): Config {
  if (!eligible(study)) throw new Error("仅月度固定权重策略可转为调仓计划")
  const p = study.parts[0]
  return fixedDraft(study, data, {
    mode: p.mode as RuleMode,
    band_pct: p.band_pct,
    band_scope: p.band_scope,
    targets: p.targets.map((t) => ({
      symbol: t.symbol,
      weight: t.weight!,
      name: label(t.symbol, result.sources),
    })),
  })
}

/** Local editor input only. Opening a study must never select an account, subscribe or trade. */
export function fixedDraft(
  study: Pick<Study, "name" | "capital" | "fee_bps" | "min_fee">,
  data: Data,
  rule: Pick<Config, "mode" | "band_pct" | "band_scope"> & {
    targets: { symbol: string; name: string; weight: Decimal }[]
  },
): Config {
  const targets = rule.targets.map((t, i) => ({
    key: "etf_" + i,
    label: t.name,
    kind: "etf" as const,
    weight: t.weight,
  }))
  return {
    id: "main",
    name: unique(
      study.name,
      data.strategies.map((s) => s.name),
    ),
    mode: rule.mode,
    targets,
    band_pct: rule.band_pct,
    band_scope: rule.band_scope,
    archived: false,
    version: 0,
    capital: study.capital,
    day_of_month: 1,
    enabled: false,
    update_quotes: false,
    channels: [],
    routes: rule.targets.map((t, i) => ({
      account: 0,
      bucket: targets[i].key,
      symbol: t.symbol,
      lot: 100,
      fee_bps: study.fee_bps,
      min_fee: study.min_fee,
      min_buy: 0,
    })),
  }
}
export function ruleText(p: Part) {
  if (p.mode === "momentum") return frequencies[p.frequency] + " · " + p.lookback + " 日动量前 " + p.top
  const name = p.mode === "band" && p.band_scope === "asset" ? "逐项阈值" : modes[p.mode]
  const rule = p.mode === "hold" ? modes.hold : frequencies[p.frequency] + " · " + name
  const n =
    p.mode === "band" ? " ≥ " + p.band_pct + " 个百分点" : p.mode === "ma" ? " " + p.lookback + " 日" : ""
  return rule + n
}
export function noteContent({ study: s, result: r }: Snapshot) {
  const a = r.stats
  return [
    "【历史回测】" + s.name + "  " + r.start + " 至 " + r.end + " · " + r.sessions + " 个交易日",
    "初始 " +
      money(s.capital) +
      "，期末 " +
      money(a.ending) +
      "。累计 " +
      pct(a.return_pct) +
      "，最大回撤 " +
      pct(a.max_drawdown) +
      "。" +
      (r.benchmark
        ? "同期 " + s.benchmark + " 买入持有 " + pct(r.benchmark.return_pct) + "。"
        : (r.benchmark_issue ?? "")),
    ...s.parts.map(
      (p) =>
        p.name +
        " " +
        fmt(p.weight, 2, 0) +
        "% · " +
        ruleText(p) +
        " · " +
        p.targets.map((t) => t.symbol + (t.weight == null ? "" : " " + t.weight + "%")).join("，"),
    ),
    "单边佣金 " +
      s.fee_bps +
      " bp，最低 " +
      s.min_fee +
      " 元，滑点 " +
      s.slippage_bps +
      " bp。按前收定量，买入限价上浮 " +
      (s.buy_gap_pct ?? 2) +
      "%，分红到账后下一交易日可用。",
    "新浪财经日线 / 天天基金分红拆分" +
      (r.sources.some((t) => t.volume_checks.length) ? " / 成交量交叉核对" : "") +
      "。历史模拟不代表未来表现。",
  ]
    .join("\n")
    .slice(0, 3000)
}
export function exportStudy(snapshot: Snapshot) {
  const name = snapshot.study.name.replace(/[^\p{L}\p{N} _-]/gu, "_")
  saveBlob(
    new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" }),
    name + "-" + snapshot.result.end + ".json",
  )
}
export function csvTrades(run: Result) {
  const fields = [
    "交易日",
    "信号截止日",
    "定量日",
    "参考收盘价",
    "买入限价",
    "策略",
    "代码",
    "方向",
    "份额",
    "开盘价",
    "成交额",
    "佣金",
    "滑点成本",
    "策略剩余现金",
  ]
  const data = run.trades.map((t) => [
    t.day,
    t.signal_day ?? "",
    t.placed,
    t.reference,
    t.limit ?? "",
    t.part,
    t.symbol,
    t.side === "buy" ? "买入" : "卖出",
    t.quantity,
    t.price,
    t.gross,
    t.fee,
    t.slippage,
    t.cash,
  ])
  saveCsv([fields, ...data].map(encode), "模拟交易-" + run.end + ".csv")
}

export function csvUnfilled(end: string, rows: Result["unfilled"]) {
  const fields = [
    "检查日",
    "信号截止日",
    "定量日",
    "策略",
    "代码",
    "方向",
    "拟委托份额",
    "原因",
    "参考收盘价",
    "买入限价",
    "超限开盘价",
    "买入差额",
    "一手参考金额",
    "可预留资金",
    "一手需预留",
  ]
  saveCsv(
    [
      encode(fields),
      ...rows.map((t) =>
        encode([
          t.day,
          t.signal_day,
          t.placed,
          t.part,
          t.symbol,
          t.side === "buy" ? "买入" : "卖出",
          t.qty || null,
          t.reason,
          t.reference,
          t.limit,
          t.opening,
          t.sizing?.gap,
          t.sizing?.lot_value,
          t.sizing?.budget,
          t.sizing?.reserve,
        ]),
      ),
    ],
    "未执行调整-" + end + ".csv",
  )
}
