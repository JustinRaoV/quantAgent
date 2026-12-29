import { useMemo, useState } from "react"
import { Download, RefreshCw } from "lucide-react"
import { color, fmt } from "../core/format"
import { Button, Hint } from "../ui"
import { Interactive } from "../markets/Interactive"
import { encode, saveCsv } from "../csv"
import type { Plot } from "../markets/plot"
import {
  caption,
  reportFields,
  reportKeys,
  reportValue,
  reportWindow,
  scopes,
  unit,
  type Field,
  type Reports,
  type Scope,
} from "./financial"
import type { ChartData, Sync } from "./model"

function exportStatements(charts: ChartData[], series: Reports[], days: string[]) {
  const lines = [
    encode([
      "代码",
      "名称",
      "报告期",
      "公告日",
      ...reportKeys.map((k) => reportFields[k] + "（" + unit(k) + "）"),
      "数据来源",
    ]),
  ]
  charts.forEach(({ item, sources }, i) => {
    for (const d of days) {
      const row = series[i].get(d)
      if (row)
        lines.push(
          encode([
            item.symbol,
            item.name,
            row.period,
            row.published,
            ...reportKeys.map((k) => reportValue(series[i], d, k)),
            sources.业绩报表,
          ]),
        )
    }
  })
  saveCsv(lines, "QuantAgent-财报-" + days.at(-1) + ".csv")
}

export function Financials({ charts, sync, busy }: { charts: ChartData[]; sync: Sync; busy: boolean }) {
  const [metric, select] = useState<Field>("qProfit")
  const [scope, change] = useState<Scope>("近 16 期")
  const series = useMemo(() => charts.map((c) => new Map(c.reports.map((r) => [r.period, r]))), [charts])
  const days = useMemo(() => reportWindow(series, scope), [series, scope])
  const data = useMemo<Plot>(
    () => ({
      days,
      labels: days.map(caption),
      stepsLabel: "逐期查看财报",
      scale: unit(metric) === "%" ? "rate" : "price",
      lines: charts.map(({ item }, i) => ({
        name: item.name,
        values: days.map((d) => reportValue(series[i], d, metric)),
        stroke: color(i),
        digits: 2,
      })),
    }),
    [charts, metric, series, days],
  )
  const single = charts.length === 1
  const available = data.lines.some((l) => l.values.filter((v) => v != null).length >= 2)
  const render = (i: number, d: string, k: Field) => {
    const v = reportValue(series[i], d, k)
    return (
      <td
        key={i + k}
        className={v == null ? "sc-null" : v < 0 ? "negative" : undefined}
        title={series[i].get(d)?.published ? "公告日 " + series[i].get(d)!.published : undefined}
      >
        {v == null
          ? "—"
          : fmt(v, Math.abs(v) > 0 && Math.abs(v) < 0.01 ? 5 : 2) + (unit(k) === "%" ? "%" : "")}
      </td>
    )
  }
  return (
    <div className="sc-statements">
      <div className="sc-statement-controls">
        <select aria-label="财报指标" value={metric} onChange={(e) => select(e.target.value as Field)}>
          {reportKeys.map((k) => (
            <option key={k} value={k}>
              {reportFields[k]} · {unit(k)}
            </option>
          ))}
        </select>
        <div className="sc-switch">
          {scopes.map((x) => (
            <button key={x} onClick={() => change(x)} aria-pressed={scope === x}>
              {x}
            </button>
          ))}
        </div>
        <Button tone="link" disabled={!days.length} onClick={() => exportStatements(charts, series, days)}>
          <Download />
          导出财报
        </Button>
      </div>
      {available ? (
        <div className="sc-chart">
          <Interactive data={data} candles={false} tall={false} zoom={() => {}} />
        </div>
      ) : (
        <Hint>当前口径不足两个有效报告期，可切换指标或在数据中心更新股票历史财报。</Hint>
      )}
      {series.every((rows) => rows.size <= 1) && (
        <Button disabled={busy} onClick={() => void sync("quarters")}>
          <RefreshCw />
          补齐全市场近 16 期财报
        </Button>
      )}
      <p className="sc-footnote">
        {reportFields[metric]}按{unit(metric) === "%" ? "百分比" : "人民币" + unit(metric)}
        显示。单季值按同年相邻累计数相减，一季度直接采用披露值，缺少前期时留空。同比和加权 ROE
        沿用报告期累计口径。
      </p>
      <div className="sc-overflow sc-period-table" tabIndex={0} role="region" aria-label="历史财报表">
        <table className="sc-matrix">
          <thead>
            <tr>
              <th scope="col">报告期</th>
              {single ? (
                <>
                  <th>公告日</th>
                  {reportKeys.map((k) => (
                    <th key={k}>
                      <button onClick={() => select(k)} aria-pressed={metric === k}>
                        {reportFields[k]} {unit(k) === "%" ? "" : unit(k)}
                      </button>
                    </th>
                  ))}
                </>
              ) : (
                charts.map(({ item }, i) => (
                  <th key={item.symbol}>
                    <i style={{ background: color(i) }} />
                    {item.name}
                  </th>
                ))
              )}
            </tr>
          </thead>
          <tbody>
            {days
              .slice()
              .reverse()
              .map((d) => (
                <tr key={d}>
                  <th scope="row">{d}</th>
                  {single ? (
                    <>
                      <td>{series[0].get(d)?.published || "—"}</td>
                      {reportKeys.map((k) => render(0, d, k))}
                    </>
                  ) : (
                    series.map((_, i) => render(i, d, metric))
                  )}
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      <p className="sc-footnote">
        报告期与公告日不同。数据可能经追溯调整，不能当作当时已公开的信息回测。
        {!single ? "悬停表格可查各公司公告日。" : ""}
      </p>
    </div>
  )
}
