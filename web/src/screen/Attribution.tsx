import { useMemo, useState } from "react"
import { Download } from "lucide-react"
import { color, fmt } from "../core/format"
import { Button, Hint } from "../ui"
import { encode, saveCsv } from "../csv"
import { sign, tone } from "../markets/model"
import { ranges, windowed, type Plot, type Zoom } from "../markets/plot"
import { Interactive } from "../markets/Interactive"
import type { ChartData } from "./model"
import { jointDays, navSeries, pairedReturns } from "./navReturns"

const metrics = { navReturns: "净值收益", gap: "相对净值收益差", premiumGap: "市价与净值收益差" }
type Metric = keyof typeof metrics

export function Attribution({ charts }: { charts: ChartData[] }) {
  const [metric, select] = useState<Metric>("navReturns"),
    [base, reference] = useState(0)
  const [months, length] = useState(12),
    [zoom, focus] = useState<Zoom | null>(null)
  const all = useMemo(() => charts.map(navSeries), [charts])
  const days = useMemo(() => windowed(jointDays(all), months, zoom).map((r) => r.day), [all, months, zoom])
  const stats = useMemo(() => pairedReturns(all, days, base), [all, days, base])
  const peer = charts.length > 1
  const data = useMemo<Plot>(
    () => ({
      days,
      scale: metric === "navReturns" ? "percent" : "bp",
      lines:
        stats?.rows.map((r, i) => ({
          name: charts[i].item.name,
          stroke: color(i),
          digits: metric === "navReturns" ? 2 : 1,
          dotted: metric === "gap" && i === base,
          values: r[metric],
        })) ?? [],
    }),
    [stats, charts, days, metric, base],
  )
  function save() {
    if (!stats) return
    const result = [
      encode([
        "日期",
        "代码",
        "基金",
        "对照",
        "市价累计收益 %",
        "净值累计收益 %",
        "市价减净值 bp",
        "净值相对对照 bp",
        "单位净值来源",
        "权益记录来源",
      ]),
    ]
    charts.forEach(({ item, sources }, i) => {
      const r = stats.rows[i]
      days.forEach((d, j) =>
        result.push(
          encode([
            d,
            item.symbol,
            item.name,
            charts[base].item.symbol,
            r.marketReturns[j],
            r.navReturns[j],
            r.premiumGap[j],
            r.gap[j],
            sources.单位净值,
            sources.基金分红与折算,
          ]),
        ),
      )
    })
    saveCsv(result, "QuantAgent-净值拆解-" + days.at(-1) + ".csv")
  }
  return (
    <div className="sc-statements sc-nav-compare">
      <div className="sc-chart">
        <div className="sc-chart-controls">
          <div className="m-nav">
            {(Object.keys(metrics) as Metric[])
              .filter((k) => k !== "gap" || peer)
              .map((k) => (
                <button key={k} aria-pressed={metric === k} onClick={() => select(k)}>
                  {metrics[k]}
                </button>
              ))}
          </div>
          <div className="m-range">
            {ranges.map(([n, t]) => (
              <button
                key={t}
                aria-pressed={!zoom && months === n}
                onClick={() => {
                  length(n)
                  focus(null)
                }}
              >
                {t}
              </button>
            ))}
          </div>
        </div>
        {peer && (
          <div className="sc-reference">
            <label>
              净值对照
              <select value={base} onChange={(e) => reference(Number(e.target.value))}>
                {charts.map(({ item }, i) => (
                  <option key={item.symbol} value={i}>
                    {item.name} · {item.symbol}
                  </option>
                ))}
              </select>
            </label>
          </div>
        )}
        {!stats ? (
          <Hint>共同的收盘价与单位净值不足两日，请扩大区间或更新所选历史。</Hint>
        ) : (
          <>
            <Interactive data={data} candles={false} tall={false} zoom={focus} />
            <div className="sc-chart-foot">
              <span>
                {days[0]} 至 {days.at(-1)} · {days.length} 个共同配对日
              </span>
              {zoom && (
                <Button tone="link" onClick={() => focus(null)}>
                  复原区间
                </Button>
              )}
              <Button tone="link" onClick={save}>
                <Download />
                导出拆解
              </Button>
            </div>
          </>
        )}
      </div>
      {stats && (
        <div className="sc-overflow" tabIndex={0} role="region" aria-label="净值与市价收益拆解">
          <table className="sc-matrix sc-interval">
            <thead>
              <tr>
                <th>同一持有期</th>
                <th>净值收益</th>
                <th>市价收益</th>
                <th>市价减净值 bp</th>
                <th>期初折溢价</th>
                <th>期末折溢价</th>
                {peer && (
                  <>
                    <th>相对净值差 bp</th>
                    <th>相对波动率</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {stats.rows.map((r, i) => (
                <tr key={charts[i].item.symbol}>
                  <th>
                    <i style={{ background: color(i) }} />
                    {charts[i].item.name}
                  </th>
                  {[r.navReturns.at(-1), r.marketReturns.at(-1), r.premiumGap.at(-1), r.entry, r.exit].map(
                    (v, j) => (
                      <td key={j} className={tone(v)}>
                        {j === 2 ? sign(v, 1, "") : sign(v)}
                      </td>
                    ),
                  )}
                  {peer && (
                    <>
                      <td>{i === base ? "对照" : sign(r.gap.at(-1), 1, "")}</td>
                      <td>{r.volatility == null ? "—" : fmt(r.volatility, 3) + "%"}</td>
                    </>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="sc-footnote">
        场内收盘价和基金单位净值分别计算分红再投资收益，计入份额折算，剔除折算日、未核对的快照日和缺失配对日。两者之差受期初、期末折溢价和再投资价格影响，未计佣金和滑点。
      </p>
      {peer && (
        <p className="sc-footnote">
          相对净值差以{charts[base].item.name}为对照，1 bp 等于 0.01
          个百分点。相对波动率为两只基金净值日收益差的年化样本标准差，需至少 20 组连续变化，当前有{" "}
          {stats?.count ?? 0} 组。该指标不衡量对指数的跟踪误差。
        </p>
      )}
    </div>
  )
}
