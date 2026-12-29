import { fmt } from "../data"
import { sign } from "../markets/model"
import { encode, saveCsv } from "../csv"

export type Kind = "etf" | "stock"
export type View = Kind | "detail" | "watch"
export interface Security {
  symbol: string
  name: string
  listed: string
  kind: Kind
  board: string
  currency: "CNY" | "USD" | "HKD"
  manager?: string
  full?: string
  rawIndex?: string
  rawTracker?: string
  tracker?: string
  profileTracker?: string
  indexCode?: string
  indexTitle?: string
  indexPE?: number
  indexPE2?: number
  indexPB?: number
  indexYield?: number
  indexYield2?: number
  valueDay?: string
  valueRead?: string
  valueBasis?: string
  asset?: string
  style?: string
  peer?: string
  cash?: boolean
  profileRead?: string
  established?: string
  fee?: number
  custody?: number
  cost?: number
  size?: number
  sizeDay?: string
  shares?: number
  marketValue?: number
  iopv?: number
  premium?: number
  area?: string
  company?: string
  sector?: string
  industry?: string
  cap?: number
  floatCap?: number
  pe?: number
  pb?: number
  roe?: number
  sales?: number
  profit?: number
  salesGrowth?: number
  profitGrowth?: number
  grossMargin?: number
  eps?: number
  cashPerShare?: number
  period?: string
  published?: string
  at?: string
  quoteRead?: string
  price?: number
  previous?: number
  open?: number
  high?: number
  low?: number
  bid?: number
  ask?: number
  volume?: number
  pct?: number
  traded?: boolean
  amount?: number
  blockAmount?: number
  blockVolume?: number
  blockAt?: string
  blockRead?: string
  auctionAmount?: number
  auctionVolume?: number
  amountIssue?: boolean
  turnover?: number
  spread?: number
  avg20?: number
  med20?: number
  spark?: number[]
  adjustSource?: string
  start?: string
  end?: string
  historyRead?: string
  closeRead?: string
  skipped?: number
  unpaired?: number
  pendingChecks?: number
  volumeChecks?: number
  volumeSource?: string
  count?: number
  r5?: number
  r20?: number
  r60?: number
  r120?: number
  r250?: number
  drawdown?: number
  volatility?: number
  nav?: number
  navDay?: string
  navRead?: string
  pair?: number
  pairClose?: number
  pairNav?: number
  pairDay?: string
  pairCount?: number
  p50?: number
  rank?: number
  abs20?: number
  dividendRate?: number
  dividends12?: number
  returnIssue?: string
}

export interface Meta {
  counts?: Record<string, number>
  directory?: string
  quote?: string
  report?: string
  quarters?: string
  periods?: Record<string, { count: number; read: string }>
  profile?: string
  valuation?: string
  chart?: string
}
export type SyncMode = "all" | "quotes" | "history" | "profiles" | "financials" | "valuation" | "quarters"
export type Sync = (mode: SyncMode, symbols?: string[]) => Promise<void>
export interface Progress {
  running: boolean
  phase?: string
  mode?: SyncMode
  done?: number
  total?: number
  failed: number
  updated?: number
  advanced?: number
  finished?: string
  issues: string[]
}
export interface Status {
  meta: Meta
  job: Progress
}
export interface List {
  items: Security[]
  meta: Meta
  watch: string[]
  sources: Record<string, string>
  day: string
}
export type Row = [string, number, number, number, number, number, number | null, number | null]
export type Report = Pick<
  Security,
  | "sales"
  | "profit"
  | "salesGrowth"
  | "profitGrowth"
  | "eps"
  | "cashPerShare"
  | "grossMargin"
  | "roe"
  | "industry"
> & { period: string; published: string }
export interface ChartData {
  item: Security
  reports: Report[]
  sources: Record<string, string>
  chart: null | {
    symbol: string
    rows: Row[]
    zero: string[]
    confirmed?: Record<string, string>
    quoteDays?: string[]
    exNav?: Record<string, number>
    dividends?: { ex: string; pay: string; cash: string }[]
    splits?: { day: string; ratio: string }[]
    factors?: [string, string][]
  }
}

export function countText(n: number) {
  return n.toLocaleString("zh-CN")
}
export const pct = (n?: number, d = 2) => (n == null ? "—" : fmt(n, d) + "%")
export const measure = (v?: number, unit = "") =>
  v == null
    ? "—"
    : (Math.abs(v) >= 1e8
        ? fmt(v / 1e8) + "亿"
        : Math.abs(v) >= 1e4
          ? fmt(v / 1e4, 1) + "万"
          : fmt(v, 2, 0)) + unit
export const iso = (s?: string) => s?.slice(0, 10)
export const age = (a?: string, b?: string) =>
  a && b ? (Date.parse(a) - Date.parse(b)) / 86400000 : Infinity
export const norm = (s: string) => s.normalize("NFKC").toUpperCase().replace(/\s+/g, "")
export const clientName = (s?: string) =>
  s?.replace(/(基金管理|基金|资产管理)(股份)?有限(责任)?公司$/, "") || s
export const precision = (r: Security) => (r.kind === "etf" || r.currency === "USD" ? 3 : 2)
export const groupKey = (r: Security) => (r.kind === "etf" ? r.peer : r.industry)
export const peerLabel = (r: Security) => (r.kind === "stock" ? r.industry : r.tracker)
export const isST = (r: Security) => /^(?:[NS]?\*?ST|退市)/.test(norm(r.name))
export const dayOf = (rows: Security[]) =>
  rows.reduce((day, r) => (iso(r.at) && iso(r.at)! > day ? iso(r.at)! : day), "")
export function searchText(r: Security) {
  const aliases = [
    r.indexCode === "NDX" ? "纳斯达克 纳指100 NASDAQ QQQ" : "",
    r.indexCode === "000300" ? "399300 沪深300 HS300" : "",
    r.indexCode === "000905" ? "399905 中证500 ZZ500" : "",
    r.indexCode === "AU9999" ? "黄金 黄金现货 AU99.99" : "",
    r.indexCode === "SHAU" ? "黄金 上海金" : "",
    r.indexCode === "H30269" ? "红利低波 中证红利低波" : "",
  ]
  return [
    r.symbol,
    r.name,
    r.full,
    r.tracker,
    r.profileTracker,
    r.rawIndex,
    r.rawTracker,
    r.indexCode,
    r.indexTitle,
    r.manager,
    r.company,
    r.sector,
    r.industry,
    r.area,
    r.asset,
    r.style,
    ...aliases,
  ]
    .filter(Boolean)
    .map((x) => norm(x!))
    .join("\n")
}
export const matchesAll = (value: string, query: string) =>
  query
    .trim()
    .split(/\s+/)
    .every((w) => value.includes(norm(w)))
export const measureKeys = ["med20", "spread", "cost", "abs20"] as const
export type Basis = (typeof measureKeys)[number]
export const measures: Record<Basis, string> = {
  med20: "成交额中位",
  spread: "买卖价差",
  cost: "管理＋托管",
  abs20: "绝对折溢价",
}
export const priorities = {
  月度调仓: [35, 30, 20, 15],
  低费持有: [15, 10, 60, 15],
  贴近净值: [15, 20, 15, 50],
}
export type Priority = keyof typeof priorities
export type Ratings = Map<string, { score: number; parts: number[] }>
export function premiumRisk(rows: Security[], threshold: number, budget: number, asOf: string, day: string) {
  if (!asOf || age(day, asOf) > 4) return null
  const known = rows.flatMap((r) =>
    r.traded && !r.amountIssue && iso(r.at) === asOf && r.premium != null ? [r.premium] : [],
  )
  const above = known.filter((v) => v > threshold)
  if (!above.length) return null
  const min = Math.min(...above),
    max = Math.max(...above)
  const cost = (premium: number) => (budget * premium) / (100 + premium)
  return {
    min,
    max,
    low: cost(min),
    high: cost(max),
    count: above.length,
    below: known.length - above.length,
  }
}
export function eligibility(r: Security, asOf: string, day: string) {
  if (!r.traded) return r.price ? "无成交" : "缺行情"
  if (r.cash) return "货币类不评分"
  if (r.returnIssue) return "权益待核对"
  if (iso(r.at) !== asOf || r.end !== asOf || age(day, asOf) > 4) return "日期待更新"
  if (r.amountIssue) return "量额待核对"
  if (r.spread == null) return "缺双边报价"
  if (r.cost == null) return "费率不完整"
  if (r.med20 == null) return "成交不足 20 日"
  if (r.abs20 == null || age(asOf, r.pairDay) > 4 || age(asOf, r.pairDay) < 0) return "净值配对不足或滞后"
  return ""
}
// Rank only like-for-like funds. Ties receive their midrank; a constant feature is neutral.
export function scorePeers(
  peers: Security[],
  weights: readonly number[],
  asOf: string,
  day: string,
): Ratings {
  const result: Ratings = new Map()
  if (!peers[0]?.peer || peers.some((r) => r.peer !== peers[0].peer)) return result
  const group = peers.filter((r) => !eligibility(r, asOf, day))
  const sum = weights.reduce((a, b) => a + b, 0)
  if (group.length < 2 || !sum) return result
  for (const item of group) {
    const parts = measureKeys.map((key) => {
      const v = item[key]!
      const points = group.reduce(
        (s, x) =>
          s +
          (x.symbol === item.symbol
            ? 0
            : x[key] === v
              ? 0.5
              : (key === "med20" ? x[key]! < v : x[key]! > v)
                ? 1
                : 0),
        0,
      )
      return (points / (group.length - 1)) * 100
    })
    result.set(item.symbol, { score: parts.reduce((s, n, i) => s + n * weights[i], 0) / sum, parts })
  }
  return result
}

function orderFee(cents: number, commission: number, minimum: number) {
  return cents ? Math.max(Math.round(minimum * 100), Math.round((cents * commission) / 10000)) : 0
}

export function trial(r: Security, budget: number, commission = 2, minimum = 5) {
  if (r.kind !== "etf" || !r.price || !r.traded || !(budget > 0) || !Number.isFinite(budget)) return null
  const cents = Math.round(budget * 100)
  const lot = Math.round(r.price * 10000)
  const fee = (amount: number) => orderFee(amount, commission, minimum)
  let lots = Math.max(
    0,
    Math.floor(Math.min((cents - Math.round(minimum * 100)) / lot, cents / lot / (1 + commission / 10000))),
  )
  if ((lots + 1) * lot + fee((lots + 1) * lot) <= cents) lots++
  const net = lots * lot
  const commissionPaid = fee(net)
  return {
    shares: lots * 100,
    price: r.price,
    value: net / 100,
    fee: commissionPaid / 100,
    cash: (cents - net - commissionPaid) / 100,
    annual: r.cost == null ? null : ((net / 100) * r.cost) / 100,
    spreadCost: r.spread == null ? null : ((net / 100) * r.spread) / 20000,
    parity: r.pairClose && r.pairNav ? budget * (r.pairNav / r.pairClose - 1) : null,
  }
}

// Compare fee schedules at equal notional, without implying that two whole-lot
// transactions would leave identical cash. Keep the premium difference separate.
export function switchingCost(
  from: Security,
  to: Security,
  budget: number,
  commission: number,
  minimum: number,
  asOf: string,
  day: string,
) {
  if (
    !from.peer ||
    from.peer !== to.peer ||
    from.symbol === to.symbol ||
    !asOf ||
    age(day, asOf) > 4 ||
    [from, to].some(
      (r) =>
        r.kind !== "etf" ||
        r.currency !== "CNY" ||
        !r.traded ||
        r.amountIssue ||
        iso(r.at) !== asOf ||
        !trial(r, budget, commission, minimum)?.shares,
    ) ||
    from.cost == null ||
    to.cost == null ||
    from.spread == null ||
    to.spread == null
  )
    return null
  const fee = (orderFee(Math.round(budget * 100), commission, minimum) * 2) / 100
  const spread = (budget * (from.spread + to.spread)) / 20000
  const friction = fee + spread
  const annual = (budget * (from.cost - to.cost)) / 100
  return {
    fee,
    spread,
    friction,
    annual,
    firstYear: annual - friction,
    months: annual > 0 ? (12 * friction) / annual : null,
    premiumDelta: from.premium != null && to.premium != null ? to.premium - from.premium : null,
  }
}

export type Column = Exclude<keyof Security, "spark"> | "score" | "trend"
export const labels: Partial<Record<Column, string>> = {
  name: "名称",
  symbol: "代码",
  board: "板块",
  currency: "币种",
  listed: "上市日期",
  asset: "资产类别",
  style: "管理方式",
  manager: "基金公司",
  tracker: "跟踪标的",
  indexCode: "标的代码",
  premium: "参考折溢价",
  iopv: "参考净值",
  price: "最新价",
  pct: "涨跌幅",
  trend: "近 20 日",
  amount: "成交额",
  blockAmount: "大宗成交额",
  blockVolume: "大宗股数",
  auctionAmount: "剔除大宗后成交额",
  auctionVolume: "剔除大宗后股数",
  turnover: "换手率",
  volume: "成交量",
  spread: "价差 bp",
  avg20: "20 日均额≈",
  med20: "20 日中位额≈",
  fee: "管理费",
  custody: "托管费",
  cost: "合计年费率",
  size: "净资产 亿",
  sizeDay: "规模日期",
  marketValue: "场内市值 亿",
  pair: "同日折溢价",
  pairDay: "配对日",
  pairClose: "同日收盘",
  pairNav: "同日净值",
  rank: "溢价分位",
  p50: "折溢价中位",
  abs20: "绝对偏离中位",
  r5: "5 日",
  r20: "20 日",
  r60: "60 日",
  r120: "120 日",
  r250: "250 日",
  drawdown: "最大回撤",
  volatility: "年化波动",
  dividendRate: "分红率",
  dividends12: "分红次数",
  count: "交易日",
  end: "日线截至",
  at: "行情时间",
  cap: "总市值 亿",
  floatCap: "流通市值 亿",
  pe: "市盈率",
  pb: "市净率",
  industry: "行业",
  period: "报告期",
  published: "公告日",
  area: "地区",
  roe: "加权 ROE",
  profitGrowth: "净利同比",
  salesGrowth: "营收同比",
  grossMargin: "毛利率",
  sales: "营业收入",
  profit: "归母净利",
  eps: "基本 EPS",
  cashPerShare: "每股经营现金流",
  score: "匹配分",
  nav: "单位净值",
  navDay: "净值日期",
  previous: "昨收",
  high: "最高",
  low: "最低",
  open: "开盘",
  bid: "买一",
  ask: "卖一",
  shares: "场内份额",
  established: "成立日期",
  sector: "交易所行业",
  company: "公司全称",
  pairCount: "配对样本数",
  indexTitle: "指数全称",
  indexPE: "指数 PE",
  indexPE2: "中证 PE2",
  indexPB: "指数 PB",
  indexYield: "指数股息率",
  indexYield2: "中证股息率 2",
  valueDay: "估值日",
  valueBasis: "估值口径",
  valueRead: "估值读取时间",
}
const risk: Column[] = ["r5", "r20", "r60", "r120", "r250", "drawdown", "volatility", "count", "end"]
export const groups: Record<Kind, Record<string, Column[]>> = {
  etf: {
    行情: ["price", "pct", "trend", "amount", "premium", "cost", "size", "tracker", "at"],
    成本与流动性: ["cost", "fee", "custody", "spread", "med20", "avg20", "amount", "turnover", "marketValue"],
    折溢价: ["premium", "iopv", "pair", "pairDay", "abs20", "rank", "p50", "pairCount"],
    指数估值: [
      "tracker",
      "indexPE",
      "indexPB",
      "indexYield",
      "valueBasis",
      "valueDay",
      "indexPE2",
      "indexYield2",
    ],
    收益风险: risk,
    规模与分红: ["size", "sizeDay", "marketValue", "dividendRate", "dividends12", "listed", "manager"],
    跟踪标的: ["tracker", "indexCode", "asset", "style", "board", "manager", "listed"],
  },
  stock: {
    行情: ["price", "pct", "trend", "amount", "turnover", "pe", "pb", "industry", "at"],
    估值与规模: ["pe", "pb", "cap", "floatCap", "avg20", "industry", "area", "listed"],
    盈利能力: ["roe", "grossMargin", "profit", "profitGrowth", "eps", "cashPerShare", "period", "published"],
    营收与成长: ["sales", "salesGrowth", "profit", "profitGrowth", "roe", "industry", "period", "published"],
    收益风险: risk,
    交易信息: ["open", "high", "low", "previous", "volume", "amount", "spread", "board", "currency"],
  },
}
export const colored = new Set<Column>([
  "pct",
  "r5",
  "r20",
  "r60",
  "r120",
  "r250",
  "drawdown",
  "premium",
  "pair",
  "p50",
  "salesGrowth",
  "profitGrowth",
])
export function printed(row: Security, k: Column, ratings?: Ratings) {
  if (k === "score") return fmt(ratings?.get(row.symbol)?.score, 1)
  if (k === "trend") return "—"
  const value = row[k]
  if (value == null || value === "") return "—"
  if (k === "at") return row.at!.slice(5, 16).replace("T", " ")
  if (k === "manager") return clientName(row.manager)!
  if (typeof value !== "number") return String(value)
  if (colored.has(k)) return sign(value)
  if (
    [
      "turnover",
      "fee",
      "custody",
      "cost",
      "abs20",
      "rank",
      "dividendRate",
      "volatility",
      "roe",
      "grossMargin",
      "indexYield",
      "indexYield2",
    ].includes(k)
  )
    return pct(
      value,
      k === "cost" || k === "fee" || k === "custody"
        ? Math.max(2, String(value).split(".")[1]?.length || 0)
        : 2,
    )
  if (["price", "previous", "high", "low", "open", "bid", "ask", "pairClose"].includes(k))
    return fmt(value, precision(row))
  if (["iopv", "pairNav", "nav"].includes(k)) return fmt(value, 4)
  if (
    [
      "volume",
      "amount",
      "med20",
      "avg20",
      "sales",
      "profit",
      "shares",
      "blockAmount",
      "blockVolume",
      "auctionAmount",
      "auctionVolume",
    ].includes(k)
  )
    return measure(value)
  if (["count", "pairCount", "dividends12"].includes(k)) return fmt(value, 0)
  if (["eps", "cashPerShare", "size", "spread", "marketValue"].includes(k)) return fmt(value, 4, 2)
  return fmt(value)
}

// Only presentation strings cross to the native quote list. A reference
// premium is a snapshot estimate and is not the paired daily NAV premium.
export function quoteBadges(row: Security) {
  const idle = row.traded === false
  const delta =
    row.price != null && row.previous != null && row.previous > 0 ? row.price - row.previous : null
  const premium = sign(row.premium)
  const valuation =
    row.kind === "stock"
      ? "PE " + printed(row, "pe")
      : idle || premium === "—" || row.amountIssue
        ? "折溢 —"
        : premium.startsWith("+")
          ? "溢 " + premium.slice(1)
          : premium.startsWith("-")
            ? "折 " + premium.slice(1)
            : "平 " + premium
  return {
    change: idle ? "无成交" : printed(row, "pct"),
    amountChange: idle ? "无成交" : sign(delta, precision(row), ""),
    valuation,
  }
}

export function ordered(rows: Security[], key: Column, descending: boolean, ratings: Ratings) {
  const val = (r: Security) =>
    key === "trend" ? r.r20 : key === "score" ? ratings.get(r.symbol)?.score : r[key]
  return [...rows].sort((a, b) => {
    const x = val(a),
      y = val(b)
    if (x == null || y == null || x === "" || y === "")
      return Number(x == null || x === "") - Number(y == null || y === "") || a.symbol.localeCompare(b.symbol)
    const diff =
      typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "zh-CN")
    return (descending ? -diff : diff) || a.symbol.localeCompare(b.symbol)
  })
}
export function exportRows(
  rows: Security[],
  kind: Kind,
  ratings: Ratings,
  day: string,
  weights: readonly number[],
) {
  const columns: Column[] = [
    ...new Set<Column>([
      "symbol",
      "name",
      "board",
      "currency",
      ...(ratings.size ? ["score" as const] : []),
      ...Object.values(groups[kind])
        .flat()
        .filter((k) => k !== "trend"),
      ...(kind === "etf"
        ? (["pairClose", "pairNav", "navDay", "nav", "shares", "indexTitle", "valueRead"] as const)
        : (["company", "sector", "blockAmount", "blockVolume", "auctionAmount", "auctionVolume"] as const)),
    ]),
  ]
  const meta = ratings.size ? ["匹配权重（成交中位额、价差、费率、绝对偏离）"] : []
  saveCsv(
    [
      encode([
        ...columns.map((k) => labels[k]),
        ...meta,
        "行情读取时间",
        "历史读取时间",
        "资料读取时间",
        "是否有成交",
        "成交额异常",
      ]),
      ...rows.map((r) =>
        encode([
          ...columns.map((k) =>
            k === "score" ? ratings.get(r.symbol)?.score : k === "trend" ? undefined : String(r[k] ?? ""),
          ),
          ...(ratings.size ? [weights.join("/")] : []),
          r.quoteRead,
          r.historyRead,
          r.profileRead,
          r.traded == null ? "" : r.traded ? "是" : "否",
          r.amountIssue ? "是" : "",
        ]),
      ),
    ],
    "QuantAgent-" + (kind === "etf" ? "ETF" : "股票") + "-" + day + ".csv",
  )
}
