import { useMemo, useState } from "react"
import { Download } from "lucide-react"
import { QuoteFacts, type Reader } from "./QuoteHeader"
import { color, fmt, money } from "../core/format"
import { Button, Hint } from "../ui"
import { Detach, quoteSnapshot } from "../DetachedChart"
import { overlays } from "../extensions/indicators"
import { Interactive } from "../markets/Interactive"
import { compare, pricePlot, ranges, type Plot, type Zoom } from "../markets/plot"
import { pairedClose, parityValue, period } from "../markets/periodStats"
import { sign, tone } from "../markets/model"
import { adapt } from "./chart"
import { encode, saveCsv } from "../csv"
import { type ChartData } from "./model"
import { type Preferences } from "./Match"

type Mode = "price" | "candles" | "total" | "premium" | "drawdown" | "gap"

const modes = {
  price: "收盘价",
  candles: "日 K",
  total: "累计收益",
  gap: "收益差",
  drawdown: "区间回撤",
  premium: "同日折溢价",
}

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

export function ComparisonChart({
  charts,
  prefs,
  reader,
}: {
  charts: ChartData[]
  prefs: Preferences
  reader?: Reader
}) {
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
