import { useEffect, useMemo, useState } from "react"
import {
  ArrowUpRight,
  Calculator,
  ChevronLeft,
  ChevronRight,
  Download,
  LoaderCircle,
  RefreshCw,
  Star,
} from "lucide-react"
import { QuoteHeader, QuoteFacts, GridLink, QuoteTools, type Reader } from "./QuoteHeader"
import { More } from "../More"
import { studyable } from "./Selection"
import { api, err } from "../core/http"
import { color, fmt, money } from "../core/format"
import { ActionGroup, Button, ErrorLine, Hint, IconButton, Modal } from "../ui"
import { favorites, useColumns, withDates } from "./Columns"
import { Substitute } from "./Substitute"
import { Financials } from "./Financials"
import { Attribution } from "./Attribution"
import type { Study } from "../lab/model"
import { Detach, quoteSnapshot } from "../DetachedChart"
import { overlays } from "../extensions/indicators"
import { Interactive } from "../markets/Interactive"
import { compare, pricePlot, ranges, type Plot, type Zoom } from "../markets/plot"
import { pairedClose, parityValue, period } from "../markets/periodStats"
import { sign, stamp, tone } from "../markets/model"
import { adapt } from "./chart"
import { encode, saveCsv } from "../csv"
import {
  colored,
  groupKey,
  groups,
  labels,
  printed,
  switchingCost,
  type ChartData,
  type Column,
  type Ratings,
  type Security,
  type Sync,
} from "./model"
import { estimate, ScoreBreakdown, PremiumWarning, type Preferences } from "./Match"

type Mode = "price" | "candles" | "total" | "premium" | "drawdown" | "gap"
const modes = {
  price: "收盘价",
  candles: "日 K",
  total: "累计收益",
  gap: "收益差",
  drawdown: "区间回撤",
  premium: "同日折溢价",
}
export type Deep = (
  symbols: string[],
  action: "chart" | "lab" | "review" | "stock" | "mixed" | "append",
  config?: Study,
) => void
type Series = ReturnType<typeof adapt>
function exposure(
  data: Series[],
  mode: Mode,
  months: number,
  zoom: Zoom | null,
  base: number,
  overlay: string,
): Plot | null {
  if (data.some((d) => d.bars.length === 0) || !data.length) return null
  const etf = data[0].item.kind === "etf"
  if (mode === "candles" || mode === "price") {
    const view = pricePlot({ bars: data[0].bars, item: {} }, mode, months, zoom, overlay)
    view.volumeUnit = etf ? "份" : "股"
    view.note ??= "未复权日线"
    return view
  }
  const chart = compare(data, months, zoom, mode, base)
  if (!etf && mode === "total") chart.note = "前复权价格 · 按共同交易日起点归零"
  return chart
}
function saveBars(charts: ChartData[], plot: Plot) {
  const allowed = new Map(plot.days.map((day, i) => [day, i]))
  const extra = plot.lines.filter((line) => line.overlay)
  const out = [
    encode([
      "日期",
      "证券代码",
      "名称",
      "币种",
      "开盘",
      "最高",
      "最低",
      "收盘",
      "成交量(股/份)",
      "量为折算估值",
      "前复权收盘或基金再投资折算价",
      "同日净值",
      "快照合入",
      "日线来源",
      "读取时间",
      ...extra.map((line) => line.name + " (未复权价格)"),
    ]),
  ]
  for (const { item, chart, sources } of charts) {
    if (!chart) continue
    const closings = new Set(chart.quoteDays)
    for (const [day, open, close, high, low, vol, adj, nav] of chart.rows)
      if (allowed.has(day))
        out.push(
          encode([
            day,
            item.symbol,
            item.name,
            item.currency,
            open,
            high,
            low,
            close,
            vol,
            closings.has(day) || chart.confirmed?.[day] ? "是" : "否",
            adj,
            nav,
            closings.has(day) ? "是" : "否",
            closings.has(day) ? sources.交易快照 : sources.未复权日线,
            item.historyRead,
            ...extra.map((line) => line.values[allowed.get(day)!]),
          ]),
        )
  }
  saveCsv(out, "QuantAgent-" + charts.map((x) => x.item.symbol.slice(0, 6)).join("-") + "-区间行情.csv")
}

function Charts({ charts, prefs, reader }: { charts: ChartData[]; prefs: Preferences; reader?: Reader }) {
  const list = useMemo(() => charts.map(adapt), [charts])
  const first = charts[0].item
  const multiple = charts.length > 1,
    etf = first.kind === "etf"
  const [months, range] = useState(() => {
      const stored = reader ? sessionStorage.getItem("qa-watch-months") : null
      return stored !== null && ranges.some(([m]) => m === Number(stored)) ? Number(stored) : 6
    }),
    [zoom, select] = useState<Zoom | null>(null)
  const [mode, setMode] = useState<Mode>(multiple ? "total" : "price")
  const [base, setBase] = useState(0)
  const [indicators, setIndicators] = useState(() => {
    const read = (type: string, fallback: string) => {
      const id = sessionStorage.getItem("qa-overlay-" + type)
      return id !== null && (!id || overlays.some((o) => o.id === id)) ? id : fallback
    }
    return { price: read("price", ""), candles: read("candles", "short") }
  })
  const overlay = mode === "price" || mode === "candles" ? indicators[mode] : null
  const complete = list.every((s) => s.bars.length > 0)
  const adjusted = complete && list.every((s) => s.bars.every((b) => Number.isFinite(b.total)))
  const chart = useMemo(
    () =>
      !adjusted && ["total", "drawdown", "gap"].includes(mode)
        ? null
        : exposure(list, mode, months, zoom, base, overlay ?? ""),
    [list, mode, months, zoom, adjusted, base, overlay],
  )
  const stats = useMemo(
    () => (chart && chart.days.length > 1 && adjusted ? period(list, chart.days) : null),
    [list, chart, adjusted],
  )
  const pair = useMemo(() => (etf ? pairedClose(list) : null), [list, etf])
  if (!complete)
    return (
      <Hint kind="warn">
        缺少{" "}
        {list
          .filter((r) => !r.bars.length)
          .map((r) => r.item.name)
          .join("、")}{" "}
        的历史行情。可更新所选历史，现有指标仍可比较。
      </Hint>
    )
  return (
    <>
      <div className="sc-chart">
        <div className="sc-chart-controls">
          <div className="m-nav">
            {(Object.keys(modes) as Mode[])
              .filter(
                (x) =>
                  (!multiple || !["candles", "price"].includes(x)) &&
                  (multiple || x !== "gap") &&
                  (x !== "premium" || (etf && !list.some((x) => x.item.cash))),
              )
              .map((x) => (
                <button key={x} onClick={() => setMode(x)} aria-pressed={mode === x}>
                  {modes[x]}
                </button>
              ))}
          </div>
          <div className="m-range">
            {ranges.map(([n, t]) => (
              <button
                key={t}
                aria-pressed={!zoom && n === months}
                onClick={() => {
                  if (reader) sessionStorage.setItem("qa-watch-months", String(n))
                  range(n)
                  select(null)
                }}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        {multiple && adjusted && (
          <div className="sc-reference">
            <label>
              对照标的
              <select value={base} onChange={(e) => setBase(Number(e.target.value))}>
                {list.map(({ item }, i) => (
                  <option key={item.symbol} value={i}>
                    {item.name} · {item.symbol}
                  </option>
                ))}
              </select>
            </label>
            {mode !== "gap" && (
              <Button tone="link" onClick={() => setMode("gap")}>
                放大收益差
              </Button>
            )}
          </div>
        )}
        {!chart ? (
          <Hint kind="warn">
            所选标的缺少可靠的复权或权益记录。货币 ETF 的实际收益还可能包括结转收益，暂不绘制收益曲线。
          </Hint>
        ) : chart.days.length < 2 || chart.empty ? (
          <Hint>{chart.empty || "区间内不足两个交易日。"}</Hint>
        ) : (
          <>
            <Interactive
              data={chart}
              candles={mode === "candles"}
              zoom={select}
              tall={false}
              reader={!!reader}
              reset={() => select(null)}
            />
            <div className="sc-chart-foot">
              <span>
                {chart.days[0]} 至 {chart.days.at(-1)} · {chart.days.length}{" "}
                {multiple ? "个共同交易日" : "个交易日"}
                {chart.note ? " · " + chart.note : ""}
              </span>
              {zoom && (
                <Button tone="link" onClick={() => select(null)}>
                  复原区间
                </Button>
              )}
              {overlay !== null && (
                <select
                  aria-label="叠加指标"
                  title="按未复权收盘价计算，含当日。历史不足或跨份额折算时留空。"
                  value={overlay}
                  onChange={(e) => {
                    sessionStorage.setItem("qa-overlay-" + mode, e.target.value)
                    setIndicators({ ...indicators, [mode]: e.target.value })
                  }}
                >
                  <option value="">不叠加指标</option>
                  {overlays.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.label}
                    </option>
                  ))}
                </select>
              )}
              <Detach
                snapshot={() =>
                  quoteSnapshot(
                    chart,
                    (multiple ? charts.length + " 只标的对比" : first.name + "  " + first.symbol) +
                      " · " +
                      modes[mode],
                    mode === "candles",
                  )
                }
              />
              <Button tone="link" onClick={() => saveBars(charts, chart)}>
                <Download />
                区间数据
              </Button>
            </div>
          </>
        )}
      </div>
      {reader && !multiple && <QuoteFacts row={first} reader={reader} />}
      {stats && (
        <div className="sc-overflow" tabIndex={0} role="region" aria-label="所选区间统计">
          <table className="sc-matrix sc-interval">
            <thead>
              <tr>
                <th>所选区间</th>
                <th>累计收益</th>
                <th>最大回撤</th>
                <th>年化波动</th>
                {multiple && (
                  <>
                    <th title="累计收益之差，1 bp 等于 0.01 个百分点">收益差 bp</th>
                    <th
                      title={"与对照标的的连续同日收益相关系数，至少需要 20 组 · 当前 " + stats.moves + " 组"}
                    >
                      相关系数
                    </th>
                  </>
                )}
                {pair && (
                  <>
                    <th title="所选区间的共同配对日">折溢价中位</th>
                    <th title={"按配对日收盘市价，假设净值不变。与快照提醒分开计算。"}>
                      折溢价归零
                      <small>配对日 {pair.day}</small>
                    </th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {stats.rows.map((s, i) => (
                <tr key={s.item.symbol}>
                  <th>
                    <i style={{ background: color(i) }} />
                    {s.item.name}
                  </th>
                  <td className={tone(s.performance)}>{sign(s.performance)}</td>
                  <td className="negative">{sign(s.worst)}</td>
                  <td>{s.volatility == null ? "—" : fmt(s.volatility) + "%"}</td>
                  {multiple && (
                    <>
                      <td>
                        {i !== base
                          ? sign((s.performance - stats.rows[base].performance) * 100, 1, "")
                          : "对照"}
                      </td>
                      <td>{i !== base ? fmt(stats.correlations[i][base], 3) : "—"}</td>
                    </>
                  )}
                  {pair && (
                    <>
                      <td>{sign(s.premium)}</td>
                      <td>
                        {money(parityValue(Number(prefs.budget), pair.rows[i].close, pair.rows[i].nav!))}
                      </td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pair && stats && (
        <p className="sc-footnote">
          折溢价中位数取区间内 {stats.matched} 个共同配对日。归零试算使用最近共同配对日 {pair.day}{" "}
          的收盘价和净值，每只按 {money(prefs.budget, "CNY", 0)} 等市值假设净值不变，未计费用。
        </p>
      )}
      {!etf && (
        <p className="sc-footnote">
          日 K 和收盘价使用未复权报价。收益按各自交易币种计算，未做汇率换算。
          {list.some(({ item }) => item.adjustSource)
            ? list
                .map(
                  ({ item }) =>
                    item.name +
                    "采用" +
                    (item.adjustSource ? item.adjustSource + "前复权价" : "新浪前复权因子"),
                )
                .join("，") + "。来源间除息调整方法可能不同。"
            : "收益按新浪前复权因子计算。"}
        </p>
      )}
    </>
  )
}

function SwitchRows({
  items,
  baseline,
  prefs,
  day,
  asOf,
}: {
  items: Security[]
  baseline: Security
  prefs: Preferences
  day: string
  asOf: string
}) {
  const costs = items.map((x) =>
    switchingCost(
      baseline,
      x,
      Number(prefs.budget),
      Number(prefs.commission),
      Number(prefs.minimum),
      asOf,
      day,
    ),
  )
  return (
    <>
      {(
        [
          ["annual", "年费节省额"],
          ["fee", "买卖两笔佣金"],
          ["spread", "双边价差成本"],
          ["friction", "换仓成本合计"],
          ["firstYear", "首年净节省"],
        ] as const
      ).map(([key, label]) => (
        <tr key={key}>
          <th>{label}</th>
          {costs.map((c, i) => (
            <td key={i}>{items[i] === baseline ? "基准" : money(c?.[key])}</td>
          ))}
        </tr>
      ))}
      <tr className="sc-breakeven">
        <th>年费抵回成本</th>
        {costs.map((c, i) => (
          <td key={i}>
            {items[i] === baseline
              ? "基准"
              : !c
                ? "—"
                : c.months == null
                  ? "年费未降低"
                  : fmt(c.months, 1) + " 个月"}
          </td>
        ))}
      </tr>
      <tr>
        <th>参考溢价差</th>
        {costs.map((c, i) => (
          <td key={i}>
            {items[i] === baseline
              ? "基准"
              : c?.premiumDelta == null
                ? "—"
                : (c.premiumDelta > 0 ? "+" : "") + fmt(c.premiumDelta) + " 个百分点"}
          </td>
        ))}
      </tr>
    </>
  )
}

function Matrix({
  items,
  prefs,
  ratings,
  configure,
  day,
  asOf,
}: {
  items: Security[]
  prefs: Preferences
  ratings: Ratings
  configure: () => void
  day: string
  asOf: string
}) {
  const etf = items[0].kind === "etf"
  const [tab, pick] = useState(etf ? "预算与成本" : "估值与规模")
  const [baseline, setBaseline] = useState(0)
  const [different, filter] = useState(false)
  const [columns] = useColumns(etf ? "etf" : "stock")
  const custom = withDates(columns)
  const canSwitch = etf && items.length > 1 && items[0].peer && items.every((r) => r.peer === items[0].peer)
  const replacing = tab === "换仓成本"
  const base = groups[etf ? "etf" : "stock"]
  const fields: Column[] = replacing
    ? ["cost", "spread", "premium", "at"]
    : tab === "预算与成本"
      ? ["cost", "med20", "spread", "premium", "pair", "pairDay", "size", "sizeDay"]
      : tab === favorites
        ? custom
        : (base[tab] ?? [])
  const scenario = tab === "预算与成本",
    plans = items.map((x) => estimate(x, prefs))
  const hasBlocks = !etf && items.some((r) => r.blockVolume)
  const shown: Column[] =
    hasBlocks && tab === "交易信息"
      ? [...fields, "blockAmount", "blockVolume", "auctionAmount", "auctionVolume"]
      : fields
  const single = items.length === 1
  const comparable = !single && !replacing && !scenario
  const readable = shown.filter((k) => k !== "trend")
  const displayed =
    comparable && different
      ? readable.filter((k) => new Set(items.map((r) => printed(r, k, ratings))).size > 1)
      : readable
  return (
    <div className="sc-metrics">
      <div className="sc-table-nav">
        <div className="m-nav">
          {[
            ...(etf ? ["预算与成本"] : []),
            ...(canSwitch ? ["换仓成本"] : []),
            ...Object.keys(base),
            favorites,
          ].map((t) => (
            <button key={t} onClick={() => pick(t)} aria-pressed={tab === t}>
              {t}
            </button>
          ))}
        </div>
        {comparable && (
          <label className="sc-diff">
            <input type="checkbox" checked={different} onChange={(e) => filter(e.target.checked)} />
            只看差异
          </label>
        )}
        {(scenario || replacing) && (
          <Button tone="link" onClick={configure}>
            <Calculator />
            {money(prefs.budget, "CNY", 0)} / 只
          </Button>
        )}
      </div>
      {replacing && (
        <div className="sc-reference sc-switching">
          <label>
            假设换出
            <select value={baseline} onChange={(e) => setBaseline(Number(e.target.value))}>
              {items.map((r, i) => (
                <option key={r.symbol} value={i}>
                  {r.name} · {r.symbol}
                </option>
              ))}
            </select>
          </label>
          <span>等市值测算，正值表示省钱。未读取持仓。</span>
        </div>
      )}
      <div className="sc-overflow" tabIndex={0} role="region" aria-label="逐项指标对照">
        <table className={"sc-matrix" + (single ? " single" : "")}>
          <thead>
            <tr>
              <th>指标</th>
              {items.map((r, i) => (
                <th key={r.symbol}>
                  <i style={{ background: color(i) }} />
                  {r.name}
                  <small>
                    {r.symbol} · {r.currency}
                  </small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {replacing && (
              <SwitchRows items={items} baseline={items[baseline]} prefs={prefs} day={day} asOf={asOf} />
            )}
            {scenario && (
              <>
                <tr>
                  <th>试算买入份额</th>
                  {plans.map((p, i) => (
                    <td key={i}>{p ? fmt(p.shares, 0) : "—"}</td>
                  ))}
                </tr>
                {(
                  [
                    ["value", "买入市值"],
                    ["cash", "整手剩余现金"],
                    ["fee", "单笔佣金"],
                    ["annual", "年管理及托管费"],
                    ["spreadCost", "半边价差估算"],
                  ] as const
                ).map(([key, label]) => (
                  <tr key={key}>
                    <th>{label}</th>
                    {plans.map((p, i) => (
                      <td key={i}>{money(p?.[key])}</td>
                    ))}
                  </tr>
                ))}
              </>
            )}
            {!displayed.length && (
              <tr>
                <td colSpan={items.length + 1} className="sc-equal">
                  这组指标的显示值相同。取消「只看差异」可查看全部。
                </td>
              </tr>
            )}
            {displayed.map((key) => (
              <tr key={key}>
                <th>{labels[key]}</th>
                {items.map((r) => (
                  <td
                    className={
                      colored.has(key) ? tone(r[key as Exclude<Column, "score" | "trend">] as number) : ""
                    }
                    key={r.symbol}
                  >
                    {printed(r, key, ratings)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {replacing && (
        <p className="sc-footnote">
          按固定市值、每笔佣金 {prefs.commission} bp（最低 {prefs.minimum}{" "}
          元）及买卖各半边价差估算一次换仓。每年节省金额按管理费和托管费差计算。首年净节省扣除一次换仓成本。参考溢价差为换入减换出，单列供核对。未计折溢价变化、冲击成本、税费和整手余款。行情超过
          4 天、不同日、缺价差或买不足一手时留空。
        </p>
      )}
      {scenario && (
        <p className="sc-footnote">
          按各只最新价、100 份一手，佣金 {prefs.commission} bp，最低 {prefs.minimum}{" "}
          元。半边价差按买卖中间价估算，未从余款扣减。年费已反映在净值中。
        </p>
      )}
      {tab === "收益风险" && (
        <p className="sc-footnote">回撤和年化波动取各自最近 250 个日收益，和上方所选区间分别计算。</p>
      )}
      {comparable && different && <p className="sc-footnote">按页面显示精度比较，空值与已有值视为不同。</p>}
      {(tab === "指数估值" || (tab === favorites && custom.includes("valueDay"))) && (
        <p className="sc-footnote">
          中证 PE 和股息率使用总股本，第二组使用计算用股本。不同来源口径有别。同一个跟踪指数共用一组估值。
        </p>
      )}
      {!etf && (
        <p className="sc-footnote">
          财务数据为报告期累计值，以人民币计价。
          {new Set(items.map((x) => x.period)).size > 1 && "报告期不同，请分别核对。"}
        </p>
      )}
    </div>
  )
}

export interface InspectProps {
  items: Security[]
  all: Map<string, Security>
  metrics?: boolean
  reader?: Reader
  close: () => void
  prefs: Preferences
  ratings: Ratings
  configure: () => void
  deep: Deep
  busy: boolean
  failure: string
  retry?: () => void
  sync: Sync
  syncing: boolean
  watch: Set<string>
  star: (r: Security) => void
  peer: (r: Security) => void
  move?: (offset: number) => void
  reload: number
  day: string
  asOf: string
  add: (r: Security) => void
  basket: string[]
}
export function Inspect(p: InspectProps) {
  const { items, prefs, ratings, deep } = p
  const first = items[0],
    single = items.length === 1,
    etf = first.kind === "etf"
  const symbols = items.map((r) => r.symbol)
  const key = symbols.join(",")
  const [charts, store] = useState<ChartData[]>([]),
    [error, fail] = useState("")
  const section = single ? "qa-watch-section" : "qa-compare-section"
  const [tab, choose] = useState<"走势" | "指标" | "净值拆解" | "换标回测" | "财报" | "来源">(
    p.metrics ? "指标" : p.reader && sessionStorage.getItem(section) === "指标" ? "指标" : "走势",
  )
  const [attempt, again] = useState(0)
  const debounce = p.reader ? 68 : 0
  useEffect(() => {
    let done = false
    fail("")
    store([])
    const load = () =>
      void Promise.all(key.split(",").map((s) => api<ChartData>("screen/chart/" + s)))
        .then((rows) => {
          if (rows.some((d, i) => d.item.symbol !== key.split(",")[i]))
            throw new Error("返回的标的与所选代码不一致，请重新读取。")
          if (!done) store(rows)
        })
        .catch((e) => {
          if (!done) fail(err(e))
        })
    const timer = setTimeout(load, debounce)
    return () => {
      done = true
      clearTimeout(timer)
    }
  }, [key, p.reload, attempt, debounce])
  const rows = charts.length ? charts.map((d) => d.item) : items
  const disabled = p.busy || p.syncing
  const canStudy = etf && !items.some((x) => x.cash)
  const same = groupKey(first) && items.every((x) => groupKey(x) === groupKey(first))
  const subtitle = single
    ? [first.symbol, first.board, first.currency, first.tracker || first.industry, first.indexCode]
        .filter(Boolean)
        .join(" · ")
    : same
      ? [first.tracker || first.industry, first.indexCode].filter(Boolean).join(" · ")
      : etf
        ? "包含不同跟踪基准或管理方式，需分别核对风险暴露。"
        : "跨行业比较，财务数据需结合行业口径解读。"
  const reader = p.reader
  const more = (
    <>
      {reader && (
        <>
          <Button tone="quiet" onClick={reader.center}>
            数据中心
          </Button>
          <Button tone="quiet" onClick={p.configure}>
            策略偏好
          </Button>
          <Button tone="quiet" disabled={disabled} onClick={() => void p.sync("quotes")}>
            更新{etf ? "ETF" : "股票"}行情
          </Button>
          {single && studyable(first) && !p.basket.includes(first.symbol) && (
            <Button disabled={disabled} tone="quiet" onClick={() => deep(symbols, etf ? "lab" : "mixed")}>
              单独回测
            </Button>
          )}
        </>
      )}
      <Button tone="quiet" disabled={disabled} onClick={() => void p.sync("history", symbols)}>
        <RefreshCw />
        更新所选历史
      </Button>
      {!etf && (
        <Button tone="quiet" disabled={disabled} busy={p.busy} onClick={() => deep(symbols, "stock")}>
          助理复核
        </Button>
      )}
      {items.every(studyable) && (
        <Button disabled={disabled} onClick={() => deep(symbols, "append")}>
          加入股票与 ETF 方案
          <ArrowUpRight />
        </Button>
      )}
      {canStudy && (
        <>
          <Button tone="quiet" disabled={disabled} onClick={() => deep(symbols, "chart")}>
            深度行情
            <ArrowUpRight />
          </Button>
          <Button tone="quiet" disabled={disabled} onClick={() => deep(symbols, "review")}>
            助理复核
          </Button>
          {!reader && single && (
            <Button disabled={disabled} onClick={() => p.add(first)}>
              {p.basket.includes(first.symbol) ? "移出策略" : "加入策略"}
            </Button>
          )}
        </>
      )}

      {reader && !canStudy && (
        <Button tone="quiet" onClick={reader.detail}>
          深度行情
        </Button>
      )}
    </>
  )
  const content = (
    <div className="sc-detail">
      {reader && <QuoteHeader reader={reader} p={p} subtitle={subtitle} />}
      {etf && <PremiumWarning items={rows} prefs={prefs} asOf={p.asOf} day={p.day} configure={p.configure} />}
      {!reader && single && (
        <div className="sc-detail-top">
          <strong>{printed(first, "price")}</strong>
          <b className={tone(first.pct)}>{first.traded === false ? "无成交" : sign(first.pct)}</b>
          <small>{stamp(first.at)}</small>
          <IconButton
            title={p.watch.has(first.symbol) ? "取消自选" : "加入自选"}
            onClick={() => p.star(first)}
          >
            <Star fill={p.watch.has(first.symbol) ? "var(--gold)" : "none"} />
          </IconButton>
          {groupKey(first) && (
            <Button tone="soft" onClick={() => p.peer(first)}>
              {etf ? "比较同指数" : "查看同行"}
            </Button>
          )}
          {p.move && (
            <span className="sc-step">
              <IconButton title="上一只" onClick={() => p.move!(-1)}>
                <ChevronLeft />
              </IconButton>
              <IconButton title="下一只" onClick={() => p.move!(1)}>
                <ChevronRight />
              </IconButton>
            </span>
          )}
        </div>
      )}
      {!reader && single && (
        <div className="sc-quickstats">
          {(etf
            ? ["premium", "cost", "amount", "spread", "size", "r250"]
            : ["pe", "pb", "cap", "amount", "roe", "profitGrowth"]
          ).map((k) => (
            <span key={k}>
              {labels[k as Column]}
              <b>{printed(first, k as Column)}</b>
            </span>
          ))}
        </div>
      )}

      {!etf && rows.some((r) => r.blockVolume) && (
        <p className="sc-footnote">
          {rows
            .filter((r) => r.blockVolume)
            .map(
              (r) =>
                r.name +
                " 快照含大宗交易 " +
                printed(r, "blockVolume") +
                " 股、" +
                money(r.blockAmount) +
                "，剔除后成交额 " +
                money(r.auctionAmount) +
                "。",
            )
            .join("")}
          日线成交量不含上述大宗交易。
        </p>
      )}
      <div className="sc-detail-actions">
        {reader && <GridLink reader={reader} />}

        <div className="sc-switch">
          {(["走势", "指标", "净值拆解", "财报", "换标回测", "来源"] as const)
            .filter(
              (t) =>
                (t !== "财报" || !etf) &&
                (t !== "净值拆解" || canStudy) &&
                (t !== "换标回测" || (canStudy && same && !single)),
            )
            .map((t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                onClick={() => {
                  if (reader) sessionStorage.setItem(section, t)
                  choose(t)
                }}
              >
                {t}
              </button>
            ))}
        </div>

        {reader && <QuoteTools p={p} reader={reader} />}
        {reader ? (
          <More label="更多行情操作">{more}</More>
        ) : (
          <ActionGroup label="更多行情操作" inline maximum={760}>
            {more}
          </ActionGroup>
        )}

        {(!etf || canStudy) && (!reader || (!single && !p.basket.length && items.every(studyable))) && (
          <Button
            tone="solid"
            busy={p.busy}
            disabled={disabled}
            onClick={() => deep(symbols, etf ? "lab" : "mixed")}
          >
            {reader ? "全部回测 · " + items.length + " 只" : etf ? "用所选回测" : "带入策略工作台"}
          </Button>
        )}
      </div>
      {!reader && !single && canStudy && (
        <div className="sc-winners">
          <span>策略篮子</span>
          <div className="sc-scroll">
            {items.map((r, i) => (
              <button
                key={r.symbol}
                type="button"
                onClick={() => p.add(r)}
                aria-pressed={p.basket.includes(r.symbol)}
                title={r.symbol}
              >
                <i style={{ background: color(i) }} />
                {r.name} <b>{p.basket.includes(r.symbol) ? "已选" : "＋"}</b>
              </button>
            ))}
          </div>
        </div>
      )}
      {p.failure && (
        <div className="sc-inline-error">
          <ErrorLine error={p.failure} />
          {p.retry && (
            <Button disabled={disabled} onClick={p.retry}>
              联网核对并继续
            </Button>
          )}
        </div>
      )}
      {error ? (
        <div className="sc-inline-error">
          <ErrorLine error={error} />
          <Button onClick={() => again((x) => x + 1)}>重新读取</Button>
        </div>
      ) : null}
      {p.syncing && (
        <p className="sc-footnote" role="status">
          正在核对数据，完成后自动显示最新结果。
        </p>
      )}
      {tab === "走势" &&
        !error &&
        (!charts.length ? (
          <div className="sc-empty">
            <LoaderCircle className="spin" />
            读取本机日线
          </div>
        ) : (
          <Charts key={key} charts={charts} prefs={prefs} reader={reader} />
        ))}
      {tab === "指标" && (
        <>
          {single && etf && first.peer && (
            <ScoreBreakdown r={first} prefs={prefs} ratings={ratings} day={p.day} asOf={p.asOf} />
          )}
          <Matrix
            key={key}
            items={rows}
            prefs={prefs}
            ratings={ratings}
            configure={p.configure}
            day={p.day}
            asOf={p.asOf}
          />
        </>
      )}
      {tab === "换标回测" &&
        same &&
        canStudy &&
        !single &&
        (p.basket.some((s) => p.all.get(s)?.kind === "stock") ? (
          <Hint kind="warn">
            换标回测仅支持纯 ETF 组合。要保留股票，请从底部的待回测列表运行股基混合回测。
          </Hint>
        ) : (
          <Substitute p={p} />
        ))}
      {tab === "财报" && !etf && charts.length > 0 && (
        <Financials charts={charts} sync={p.sync} busy={disabled} />
      )}
      {tab === "净值拆解" && canStudy && charts.length > 0 && <Attribution charts={charts} />}
      {["财报", "净值拆解"].includes(tab) && !error && !charts.length && (
        <div className="sc-empty" role="status">
          读取比较资料…
        </div>
      )}
      {tab === "来源" &&
        charts.map(({ item: r, sources, chart }) => (
          <div className="sc-citation" key={r.symbol}>
            <h3>{r.full || r.company || r.name}</h3>
            <p>
              {r.symbol} · {r.listed} 上市 · {r.manager || r.sector} {r.area}
            </p>
            {etf && (
              <p>
                交易所跟踪代码 {r.rawIndex || "未列"} · 基金披露 {r.profileTracker || "未列"} · 资料读取{" "}
                {stamp(r.profileRead)}
              </p>
            )}
            <p>
              快照 {stamp(r.at)}，读取 {stamp(r.quoteRead)} · {r.currency}
              {r.amountIssue ? " · 成交额与价量区间不一致，隐藏量额相关字段" : ""}
            </p>
            {r.blockAmount && (
              <p>
                大宗交易量额核对使用 {stamp(r.blockAt ?? r.at)} 快照，读取 {stamp(r.blockRead ?? r.quoteRead)}
                。
              </p>
            )}
            <p>
              {r.start
                ? r.start + " 至 " + r.end + " · " + r.count + " 个交易日 · 读取 " + stamp(r.historyRead)
                : "尚无历史数据"}
              {r.volumeChecks ? " · " + r.volumeChecks + " 日成交量经" + r.volumeSource + "核对" : ""}
              {r.skipped ? " · 跳过 " + r.skipped + " 日零量记录" : ""}
              {r.unpaired ? " · " + r.unpaired + " 日净值变动待核对，未用于折溢价" : ""}
              {chart?.quoteDays?.length
                ? " · 含 " + chart.quoteDays.length + " 个收盘快照日，回测前需更新所选历史"
                : ""}
            </p>
            {r.navDay && (
              <p>
                净值截至 {r.navDay} · 读取 {stamp(r.navRead)} · 折算日剔除净值
              </p>
            )}
            {r.period && (
              <p>
                业绩报表 {r.period} · 公告 {r.published} · {r.industry}
              </p>
            )}
            {r.valueDay && (
              <p>
                指数估值 {r.indexTitle} · {r.valueBasis} · {r.valueDay} · 读取 {stamp(r.valueRead)}
              </p>
            )}
            {Object.entries(sources).map(([title, href]) => (
              <a key={title} href={href} target="_blank" rel="noreferrer">
                {title}
                <ArrowUpRight />
              </a>
            ))}
          </div>
        ))}
      {items.some((r) => r.returnIssue || r.amountIssue) && (
        <Hint kind="warn">
          {items
            .filter((r) => r.returnIssue || r.amountIssue)
            .map((x) => x.symbol + " " + (x.returnIssue || "成交额与量价范围不符，已留空"))
            .join("。")}
        </Hint>
      )}
    </div>
  )
  return reader ? (
    content
  ) : (
    <Modal
      title={single ? first.name : (etf ? "ETF 横向对比" : "股票横向对比") + " · " + items.length + " 只"}
      onDismiss={p.close}
      wide
      subtitle={subtitle}
    >
      {content}
    </Modal>
  )
}
