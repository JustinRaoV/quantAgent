// Financial values are RMB, rates in percentage points. Derived series stay on this device.
export type Weights = Record<string, number>
export type Metrics = { cagr: number; drawdown: number; total: number; vol: number; final: number }
export type Result = Metrics & {
  months: number
  peak: string
  trough: string
  recovered: string | null
  underwater: number
  waitFrom: string
  waitTo: string | null
  peakBalance: number
  troughBalance: number
  real: number
  realFinal: number
  realDD: number
  worst: number
  worstAt: string
}
type Summary = { n: number; avg: number; median: number; losses: number; low: number; high: number }
type Outlook = {
  date: string
  cn: number
  us: number
  spread: number
  periods: string[]
  historyCN: number[]
  historyUS: number[]
  spreadSeries: number[]
  scenarios: { cnShift: number; usShift: number; cn: number; us: number; threshold: number }[]
  outcomes: {
    months: number
    higher: boolean
    n: number
    disjoint: number
    wins: number
    summary: Summary | null
    first: string | null
    last: string | null
  }[]
}
type Pair = {
  first: string
  last: string
  cn: Metrics
  dollar: Metrics
  rmb: Metrics
  fx: Metrics
  breakeven: number
  correlation: number
  five: { n: number; wins: number } | null
  ten: { n: number; wins: number } | null
}
type Spans = { label: string; first: string; last: string; months: number; rows: Record<string, Result> }
type Impact = { weight: number; pnl: number; drawdown: number; volatility: number; corr: number | null }
type Interaction = {
  candidate: string
  control: string
  difference: number
  bands: { low: number; high: number; adjusted: number; block: number }[]
}
type Motion = {
  dg: number
  di: number
  growth: number
  inflation: number
  state: string
  vintageChange: boolean
}
type Quarter = {
  end: string
  CN: Motion
  US: Motion
  china: number
  china10: number | null
  usa: number
  currency: number
}
type Lifetime = { value: number; start: number; end: number; losses: number; n: number }
type YearSummary = {
  total: number
  cagr: number
  drawdown: number
  real: number
  realTotal: number
  realDD: number
  five: Lifetime | null
  ten: Lifetime | null
  twenty: Lifetime | null
}
export type Annual = {
  first: number
  last: number
  lastGap: number
  yearly: Record<string, number[]>
  events: { first: number; last: number; label: string; rows: Record<string, YearSummary> }[]
  cross: Record<
    string,
    { first: number; last: number; corr: number; annualDifference: number; worstAt: number; worst: number }
  >
}
type Experiment = {
  first: string
  last: string
  months: number
  currency: string
  table: Record<string, Result>
  events: (Spans & { key: string })[]
  paths: Record<string, number[]>
  plans: Record<string, Weights>
}
type Check = {
  first: string
  last: string
  months: number
  test: string
  ref: string
  corr: number
  tracking: number
  gap: number
  worst: number
  at: string
}
type Daily = { drawdown: number; peak: string; trough: string; recovered: string | null }
type NavPoint = { date: string; close: number; nav: number; spread: number }
type NavStudy = {
  symbol: string
  first: string
  months: number
  excluded: number
  summary: Summary
  latest: NavPoint
  matched: NavPoint[]
  market: Metrics
  nav: Metrics
  index: Metrics
  unpaired: number
  differentDays: number
}
type Fill = {
  base: Metrics | null
  fund: Metrics
  book: {
    blockedBy: Record<string, number>
    exposures: {
      symbol: string
      mean: number
      target: number
      risk: number | null
      low: number
      high: number
      end: number
      days_absent: number
      pnl: number
    }[]
    terminal: {
      shares: number
      market: number
      nav: number
      gap: number
      impact: number
      revised: number
      cagr: number
    }
    metrics: Result
    max_drawdown: number
    trade_cost: number
    trade_count: number
    blocked: number
    cash: number
    unplanned: number
    peak: string
    trough: string
    recovered: string | null
    monthly: number[]
    stress: { ending: number; max_drawdown: number }
  }
}
export type Report = {
  id: string
  protocol: string
  sources: string
  market: string
  priceArchive: string
  sourceCount: number
  sourceDate: string
  capital: number
  months: string[]
  names: Record<string, string>
  order: string[]
  assets: Record<string, string>
  plans: Record<string, Weights>
  windows: Record<string, Spans>
  events: Record<string, Spans>
  years: Record<string, Weights>
  monthly: Record<string, number[]>
  cpi: number[]
  stats: Record<string, { decomposition: Record<string, Impact> }>
  regimes: { quarters: Quarter[]; returns: Record<string, number[]> } & Record<
    "CN" | "US" | "cleanCN" | "fx" | "rates" | "rates10" | "months",
    Record<string, Record<string, Summary>>
  >
  tests: Interaction[]
  bonds: {
    permanent: {
      first: string
      last: string
      bill: Metrics
      reference: Record<string, Metrics>
      rows: Record<
        string,
        {
          equity: string
          bond: string
          zero: Metrics
          bill: Metrics & { realMin: number; realLoss: number; real: number }
        }
      >
      checks: { first: string; last: string; bill: Metrics; money: Metrics }[]
    }
    outlook: Record<string, Outlook>
    segments: Record<string, Pair>
    extra: Record<string, Pair>
    matched: Record<string, Pair & { avgDuration: number }>
  }
  prior: {
    annual: Annual | null
    early: Experiment
    tech: Experiment
    domestic: Experiment
    whole: Experiment
    usd: Record<string, Experiment>
    checks: Check[]
  }
  validation: {
    starts: Record<
      string,
      Record<
        string,
        {
          first: string
          last: string
          final: number
          real: number
          floor: number
          drawdown: number
          cagr: number
          cost: number
          cash: number
          count: number
          blocked: number
        }[]
      >
    >
    navs: Record<string, NavStudy>
    cadence: Record<string, Record<string, Fill["book"]>>
    stitched: Record<
      string,
      {
        metrics: Result
        exchange: Result
        exchangeMonthly: number[]
        fullFrom: string
        firstLink: string
        monthly: number[]
      }
    >
    windows: Record<string, { first: string; last: string; months: number; rows: Record<string, Fill> }>
    checks: Check[]
    funds: Record<string, { symbol: string; listed: string; first: string; months: number }>
  }
  daily: {
    first: string
    last: string
    count: number
    rows: Record<
      string,
      { daily: Daily; monthly: Result; listed: Daily; monthlyListed: Metrics; fromFund: string }
    >
  }
  sensitivity: {
    combined: {
      rates: Weights
      rows: Record<string, Record<string, Metrics & { real: number; realMin: number; realLoss: number }>>
    }
    standard: Record<string, Record<string, Metrics>>
    phases: Record<string, Record<string, Metrics[]>>
    plans: Record<string, [string, Weights]>
    extended: Record<string, { first: string; last: string; rows: Record<string, Result> }>
    matched: Record<
      string,
      { first: string; last: string; rows: Record<string, { before: Metrics; after: Metrics }> }
    >
  }
}
const format = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 0 })
export const money = (v: number) => "¥" + format.format(v)
export const num = (v: number, digits = 2) => (Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toFixed(digits)
export const rate = (v: number | null | undefined, digits = 2) =>
  v == null || !Number.isFinite(v) ? "—" : num(v, digits) + "%"
export const sign = (v: number, digits = 2) => (v > 0 ? "+" : "") + num(v, digits)
export const shift = (time: string, n: number) => {
  const [year, month] = time.split("-").map(Number)
  return new Date(Date.UTC(year, month + n - 1, 1)).toISOString().slice(0, 7)
}
export const names: Record<string, string> = {
  equal: "四等份",
  equalCN: "四等份 · 7–10 年中债",
  equalUS: "四等份 · 美债",
  weather: "简化全天候",
  weatherUS: "全天候 · 换美债",
  permanent: "境内永久",
  split: "双市场永久",
  splitUS: "永久 · 美债",
  eq40: "权益 40%",
  balanced: "股债 60/40",
  cn5: "中债约 5 年",
  cn7: "中债 7–10 年",
  us7: "美债折人民币",
  us7USD: "美债原币",
  gold: "黄金",
  div: "红利低波",
  ndx: "纳指 100",
  broad: "沪深 300",
  fx: "美元兑人民币",
  cash: "现金",
  weatherLocal: "全天候 · 本地商品",
  cn10p: "10 年以上中债",
  cn1: "1–3 年中债",
  us20: "20 年以上美债",
  us5: "3–7 年美债",
  goods: "海外商品",
  model10: "估算 10 年美债",
  model5: "估算 5 年美债",
  ndxPrice: "纳指 100 价格",
  ndxP: "纳指价格",
  shanghai: "上证综指价格",
  goldSpot: "国际金价",
  stocks: "美国全市场",
  model10USD: "估算 10 年美债",
  model5USD: "估算 5 年美债",
  metalUSD: "美元黄金",
  bills: "美国短票",
  sse5: "上证 5 年全价",
  sse10: "上证 10 年",
  large: "上证 180 全收益",
  point5: "中债 5 年期",
  point10: "中债 10 年期",
  sge: "上金所 Au99.99",
  goldSpotUSD: "国际金价",
  earlyGold: "早期金价代理",
  spot: "XAU 月末价",
  us5USD: "3–7 年美债",
  goldFund: "IAU",
  us5Fund: "IEI",
  us7Fund: "IEF",
  us20Fund: "TLT",
  goodsFund: "GSG",
}
export const menu = [
  "持有体验",
  "中债与美债",
  "经济周期",
  "更早历史",
  "基金实测",
  "稳健性",
  "自选比例",
  "方法与来源",
] as const
export type Page = (typeof menu)[number]
export const choices = ["equal", "weather", "split", "equalUS", "permanent", "eq40"]
export type Line = { name: string; values: number[]; color?: string }
export type Track = {
  capital: number
  balance: number[]
  loss: number[]
  cagr: number
  drawdown: number
  peak: number
  trough: number
  back: number
  end: number
  worst: number
}
export function track(r: number[], capital = 100000, cpi?: number[]): Track {
  let top = 0,
    trough = 0,
    peak = 0,
    y = capital
  const balance = [capital],
    loss = [0]
  for (let i = 0; i < r.length; i++) {
    y *= 1 + r[i] / 100
    const value = cpi ? (y * cpi[0]) / cpi[i + 1] : y
    balance.push(value)
    if (value >= balance[top]) top = i + 1
    loss.push(100 * (value / balance[top] - 1))
    if (loss[i + 1] < loss[trough]) {
      trough = i + 1
      peak = top
    }
  }
  const end = balance.at(-1)!
  return {
    capital,
    balance,
    loss,
    end,
    trough,
    peak,
    back: balance.findIndex((v, i) => i >= trough && v >= balance[peak]),
    drawdown: loss[trough],
    cagr: 100 * ((end / capital) ** (12 / r.length) - 1),
    worst: Math.min(...balance),
  }
}
export function holds(s: Track, h: number) {
  const rates = s.balance.slice(h).map((y, i) => 100 * ((y / s.balance[i]) ** (12 / h) - 1))
  const sorted = [...rates].sort((a, b) => a - b)
  const half = (rates.length - 1) / 2
  const bad = rates.indexOf(sorted[0])
  return {
    rates,
    n: rates.length,
    losses: rates.filter((x) => x < 0).length,
    min: sorted[0],
    mid: (sorted[Math.floor(half)] + sorted[Math.ceil(half)]) / 2,
    max: sorted.at(-1)!,
    bad,
    final: (s.capital * s.balance[bad + h]) / s.balance[bad],
  }
}
export function selected(d: Report, period: string) {
  const range = d.windows[period] ?? d.events[period]
  const start = d.months.indexOf(range.first),
    end = d.months.indexOf(range.last) + 1
  const times = d.months.slice(start, end)
  return {
    range,
    start,
    end,
    times,
    labels: [shift(times[0], -1), ...times],
    cpi: d.cpi.slice(start, end + 1),
    returns: (k: string) => d.monthly[k].slice(start, end),
  }
}
export function download(title: string, rows: (string | number)[][]) {
  const csv = rows
    .map((row) =>
      row.map((x) => (typeof x === "string" ? '"' + x.replaceAll('"', '""') + '"' : x.toString())).join(","),
    )
    .join("\r\n")
  const link = document.createElement("a")
  link.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }))
  link.download = title + ".csv"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 2000)
}
export function exportsFor(d: Report) {
  const header = [
    "策略",
    "开始月份",
    "截止月份",
    "本金（元）",
    "期末（元）",
    "年化（%）",
    "实际年化（%）",
    "最大月末回撤（%）",
    "波动（%）",
    "峰值月",
    "谷底月",
    "回本月",
    "在前高以下最长月数",
  ]
  const rows = Object.values(d.windows).flatMap((w) =>
    d.order.map((k) => {
      const r = w.rows[k]
      return [
        d.names[k],
        w.first,
        w.last,
        d.capital,
        r.final,
        r.cagr,
        r.real,
        r.drawdown,
        r.vol,
        r.peak,
        r.trough,
        r.recovered ?? "截至期末未收复",
        r.underwater,
      ]
    }),
  )
  download("长周期对照_人民币指数_税费前", [header, ...rows])
}
export function simulate(
  d: Pick<Report, "months" | "monthly">,
  w: Weights,
  first: number,
  end: number,
  freq: number,
  fee: number,
  stress = false,
) {
  const keys = Object.keys(w).filter((k) => w[k] > 0)
  const target = keys.map((k) => w[k] / 100)
  let held = keys.map(() => 0)
  const data = keys.map((k) => {
    const x = d.monthly[k].slice(first, end).map((q) => 1 + q / 100)
    if (stress && (k === "gold" || k === "ndx")) {
      const trend = Math.exp(x.reduce((s, v) => s + Math.log(v), 0) / x.length)
      return x.map((v) => v / trend)
    }
    return x
  })
  return d.months.slice(first, end).map((m, i) => {
    let capital = 1
    if (!i || (Number(m.slice(-2)) - 1) % freq === 0) {
      for (let n = 0; n < 5; n++)
        capital =
          1 -
          0.0004 *
            fee *
            target.reduce((sum, v, j) => sum + (keys[j] === "cash" ? 0 : Math.abs(v * capital - held[j])), 0)
      held = target
    }
    const positions = held.map(
      (v, j) => v * data[j][i] * (keys[j] === "cash" ? 1 : (1 - fee * 0.004) ** (1 / 12)),
    )
    const total = positions.reduce((a, b) => a + b, 0)
    held = positions.map((v) => v / total)
    return (capital * total - 1) * 100
  })
}
