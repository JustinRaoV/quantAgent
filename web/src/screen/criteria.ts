import { age, groupKey, isST, iso, matchesAll, type Kind, type Security } from "./model"

type Check = [string, string, (item: Security) => boolean]
const themes: Check[] = [
  ["ndx", "纳指 100", (r) => r.indexCode === "NDX"],
  ["gold", "黄金现货", (r) => r.asset === "黄金"],
  ["bond", "国债", (r) => r.asset === "债券" && /国债/.test(r.name + (r.tracker ?? ""))],
  ["div", "红利低波", (r) => /红利.*低波|低波.*红利/.test(r.name + " " + (r.tracker ?? ""))],
  ["hs300", "沪深 300", (r) => r.indexCode === "000300"],
  ["a500", "中证 A500", (r) => r.indexCode === "000510"],
  ["hk", "恒生科技", (r) => r.indexCode === "HSTECH"],
  ["sp", "标普 500", (r) => /标普500|标准普尔500/i.test(r.name + r.tracker)],
  ["chips", "芯片半导体", (r) => /芯片|半导体/.test(r.name + r.tracker)],
  ["tech", "人工智能", (r) => /人工智能|AI算力/.test(r.name + r.tracker)],
  ["pharma", "医药医疗", (r) => /医药|医疗|创新药|生物科技/.test(r.name + r.tracker)],
]
const stockThemes: Check[] = [
  ["a", "沪深北 A 股", (r) => r.currency === "CNY"],
  ["blue", "千亿市值", (r) => r.currency === "CNY" && r.cap != null && r.cap >= 1000],
  [
    "value",
    "低估值盈利",
    (r) =>
      r.pe != null &&
      r.pe > 0 &&
      r.pe <= 15 &&
      r.pb != null &&
      r.pb > 0 &&
      r.pb <= 2 &&
      r.profit != null &&
      r.profit > 0,
  ],
  [
    "growth",
    "营收净利双增",
    (r) =>
      r.salesGrowth != null &&
      r.salesGrowth > 0 &&
      r.profitGrowth != null &&
      r.profitGrowth > 0 &&
      r.profit != null &&
      r.profit > 0,
  ],
  ["high", "ROE ≥ 10%", (r) => r.roe != null && r.roe >= 10],
  ["liquid", "成交额 ≥ 10 亿", (r) => r.amount != null && r.currency === "CNY" && r.amount >= 1e9],
  ["b", "沪深 B 股", (r) => r.currency !== "CNY"],
]
export const stockHints: Record<string, string> = {
  blue: "总市值 ≥ 1,000 亿元，限人民币报价",
  value: "市盈率在 (0, 15]，市净率在 (0, 2]，最新累计归母净利为正",
  growth: "累计营业收入同比、归母净利同比、归母净利均为正",
  high: "最新报告期累计加权 ROE ≥ 10%，未年化",
  liquid: "当日成交额 ≥ 10 亿元，限人民币报价",
}
// Exchanges use both short and full labels. Match only known province-level aliases.
const regions = new Map<string, string>([
  ..."安徽 福建 甘肃 广东 贵州 海南 河北 河南 黑龙江 湖北 湖南 吉林 江苏 江西 辽宁 青海 山东 山西 陕西 四川 云南 浙江"
    .split(" ")
    .map((n) => [n, n + "省"] as const),
  ...["北京", "重庆", "上海", "天津"].map((n) => [n, n + "市"] as const),
  ["广西", "广西壮族自治区"],
  ["内蒙古", "内蒙古自治区"],
  ["宁夏", "宁夏回族自治区"],
  ["西藏", "西藏自治区"],
  ["新疆", "新疆维吾尔自治区"],
])
export const companyArea = (area: string) => regions.get(area) ?? area

export const stockBoards = ["沪市主板", "科创板", "深市主板", "创业板", "北交所", "沪市 B 股", "深市 B 股"]
export const assets = ["A 股", "港股", "海外股票", "跨市场股票", "黄金", "债券", "其他商品", "货币", "待核实"]
export const themesFor = (kind: Kind) => (kind === "etf" ? themes : stockThemes)
export const initialFilters = () => ({
  q: "",
  watch: false,
  asset: "",
  theme: "",
  peer: "",
  market: "",
  manager: "",
  style: "",
  area: "",
  period: "",
  noST: false,
  liquid: false,
  withHistory: false,
  basis: "",
  bounds: {} as Record<string, string>,
})
export type Filters = ReturnType<typeof initialFilters>
export type Limit = {
  key: string
  label: string
  field: keyof Security
  unit: string
  dir: "≤" | "≥"
  scale?: number
  positive?: boolean
  absolute?: boolean
}
const generic: Limit[] = [
  { key: "amount", label: "当日成交额", field: "amount", dir: "≥", unit: "万", scale: 10000 },
  { key: "med", label: "20 日成交额中位数≈", field: "med20", dir: "≥", unit: "万", scale: 10000 },
  { key: "spread", label: "买卖价差", field: "spread", dir: "≤", unit: "bp" },
  { key: "days", label: "历史交易日", field: "count", dir: "≥", unit: "日" },
  { key: "gain", label: "近 250 日收益", field: "r250", dir: "≥", unit: "%" },
  { key: "risk", label: "年化波动率", field: "volatility", dir: "≤", unit: "%" },
  { key: "dip", label: "最大回撤绝对值", field: "drawdown", dir: "≤", unit: "%", absolute: true },
  { key: "price", label: "最新价", field: "price", dir: "≤", unit: "元" },
]
export const limits: Record<Kind, Limit[]> = {
  etf: [
    { key: "cost", label: "管理费＋托管费", field: "cost", dir: "≤", unit: "%" },
    { key: "size", label: "披露净资产", field: "size", dir: "≥", unit: "亿" },
    { key: "premium", label: "参考折溢价", field: "premium", dir: "≤", unit: "%" },
    { key: "pair", label: "同日折溢价", field: "pair", dir: "≤", unit: "%" },
    { key: "bias", label: "20 日绝对偏离中位", field: "abs20", dir: "≤", unit: "%" },
    { key: "yield", label: "近 12 月分红率", field: "dividendRate", dir: "≥", unit: "%" },
    { key: "indexPE", label: "指数 PE（正值）", field: "indexPE", dir: "≤", unit: "倍", positive: true },
    { key: "indexPB", label: "指数 PB（正值）", field: "indexPB", dir: "≤", unit: "倍", positive: true },
    { key: "indexYield", label: "指数股息率", field: "indexYield", dir: "≥", unit: "%" },
    ...generic,
  ],
  stock: [
    { key: "pe", label: "市盈率（限正值）", field: "pe", dir: "≤", unit: "倍", positive: true },
    { key: "pb", label: "市净率（限正值）", field: "pb", dir: "≤", unit: "倍", positive: true },
    { key: "cap", label: "总市值下限", field: "cap", dir: "≥", unit: "亿" },
    { key: "capMax", label: "总市值上限", field: "cap", dir: "≤", unit: "亿" },
    { key: "roe", label: "加权 ROE", field: "roe", dir: "≥", unit: "%" },
    { key: "growth", label: "归母净利同比", field: "profitGrowth", dir: "≥", unit: "%" },
    { key: "sales", label: "营收同比", field: "salesGrowth", dir: "≥", unit: "%" },
    { key: "net", label: "归母净利润", field: "profit", dir: "≥", unit: "亿", scale: 1e8 },
    { key: "margin", label: "毛利率", field: "grossMargin", dir: "≥", unit: "%" },
    { key: "turnover", label: "换手率", field: "turnover", dir: "≥", unit: "%" },
    ...generic,
  ],
}
export function thresholds(kind: Kind, f: Filters) {
  return limits[kind]
    .filter((x) => f.bounds[x.key]?.trim())
    .map((rule) => {
      const raw = f.bounds[rule.key].trim().replace("−", "-")
      const n = Number(raw)
      const valid =
        /^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(raw) &&
        Number.isFinite(n) &&
        Math.abs(n) < 1e12 &&
        (n >= 0 ||
          ["premium", "pair", "gain", "roe", "growth", "sales", "net", "margin"].includes(rule.key)) &&
        (!rule.positive || n > 0)
      return { ...rule, limit: n * (rule.scale ?? 1), valid, raw }
    })
}
export function predicate(f: Filters, kind: Kind, watch: Set<string>, asOf: string, day: string) {
  const hit = themesFor(kind).find((t) => t[0] === f.theme)?.[2]
  const checks = thresholds(kind, f)
  return (r: Security, search: string) => {
    if (f.watch && !watch.has(r.symbol)) return false
    if (f.peer && groupKey(r) !== f.peer) return false
    if (f.market && r.board !== f.market) return false
    if (f.asset && r.asset !== f.asset) return false
    if (f.manager && r.manager !== f.manager) return false
    if (f.style && r.style !== f.style) return false
    if (f.area && r.area !== f.area) return false
    if (f.period && r.period !== f.period) return false
    if (f.basis && r.valueBasis !== f.basis) return false
    if (f.noST && isST(r)) return false
    if (f.liquid && (!r.traded || iso(r.at) !== asOf || age(day, asOf) > 4 || r.amountIssue)) return false
    if (f.withHistory && (r.end !== asOf || r.r250 == null)) return false
    if (hit && !hit(r)) return false
    if (f.q && !matchesAll(search, f.q)) return false
    return checks.every((x) => {
      const v = r[x.field]
      if (!x.valid || typeof v !== "number" || !Number.isFinite(v) || (x.positive && v <= 0)) return false
      const n = x.absolute ? Math.abs(v) : v
      return x.dir === "≤" ? n <= x.limit + 1e-9 : n >= x.limit - 1e-9
    })
  }
}
export function groupOptions(rows: Security[]) {
  const dict = new Map<string, { key: string; title: string; keywords: string; n: number }>()
  for (const r of rows) {
    const k = groupKey(r)
    if (!k) continue
    const prev = dict.get(k)
    if (prev) {
      prev.n++
      prev.keywords += " " + [r.symbol, r.name, r.rawIndex, r.profileTracker].join(" ")
      continue
    }
    const title =
      r.kind === "stock"
        ? k
        : [r.tracker || r.indexCode, r.style === "增强" ? "增强" : null, r.indexCode]
            .filter(Boolean)
            .join(" · ")
    dict.set(k, {
      key: k,
      title,
      n: 1,
      keywords: [title, r.symbol, r.name, r.rawIndex, r.profileTracker].join(" "),
    })
  }
  return [...dict.values()].sort((a, b) => b.n - a.n || a.title.localeCompare(b.title, "zh-CN"))
}
export function decodeFilters(raw: unknown): Filters {
  const initial = initialFilters()
  if (!raw || typeof raw !== "object") return initial
  const result: Filters = { ...initial }
  for (const [key, v] of Object.entries(raw)) {
    if (key === "bounds" && v && typeof v === "object") {
      result.bounds = Object.fromEntries(
        Object.entries(v).filter(([k, n]) => /^\w{1,20}$/.test(k) && typeof n === "string" && n.length < 45),
      ) as Record<string, string>
    } else if (
      Object.hasOwn(initial, key) &&
      typeof v === typeof initial[key as keyof Filters] &&
      (typeof v === "boolean" || (typeof v === "string" && v.length < 200))
    )
      Object.assign(result, { [key]: v })
  }
  result.area = companyArea(result.area)
  return result
}
