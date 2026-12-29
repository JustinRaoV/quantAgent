import { useEffect, useState } from "react"
import { ArrowRight, Download, LoaderCircle } from "lucide-react"
import { api, err } from "../core/http"
import { fmt, pct } from "../core/format"
import { Button, ErrorLine, External } from "../ui"
import { encode, saveCsv } from "../csv"
import { features, root, shown, type Feature, type Filing } from "./model"

type Point = { day: string; symbol: string; value: number | null; filing: Filing | null }
type Report = {
  published: string
  known: string
  period: string
  document: string | null
  source: string
  effective: string | null
  confirmed: boolean
  sales: number | null
  parent: number | null
  core: number | null
  cash: number | null
  eps: number | null
  roe: number | null
  debt: number | null
}
type History = { percentile: number | null; valid: number; values: Point[]; reports: Report[] }
type Request = {
  symbol: string
  signal: string
  fingerprint: string
  field: Feature
  max_report_days: number
  require_calendar: boolean
}
const show = (field: Feature, v: number | null) => (v == null ? "—" : shown(field, v))
const amount = (v: number | null) => (v == null ? "—" : fmt(v / 1e8, 3))
const display = (v: number | null, d = 2) => (v == null ? "—" : fmt(v, d, 0))

export function DisclosureHistory({ request, select }: { request: Request; select: (p: Point) => void }) {
  const [response, set] = useState<History>(),
    [error, fail] = useState("")
  const [revised, only] = useState(false),
    [yearly, annual] = useState(false)
  const [index, move] = useState<number>()
  const payload = JSON.stringify(request)
  useEffect(() => {
    let open = true
    set(undefined)
    fail("")
    move(undefined)
    void api<History>(root + "/chronology", JSON.parse(payload))
      .then((r) => {
        if (open) set(r)
      })
      .catch((e) => {
        if (open) fail(err(e))
      })
    return () => {
      open = false
    }
  }, [payload])
  if (error) return <ErrorLine error={error} />
  if (!response)
    return (
      <div className="eq-loading">
        <LoaderCircle className="spin" />
        逐月核对财报版本…
      </div>
    )
  const { reports, values: points, valid, percentile } = response
  const k = request.field
  const slots = points.length - 1
  const idx = Math.min(index ?? slots, slots),
    at = points[idx]
  const finite = points.flatMap((p) => (p.value == null ? [] : [p.value]))
  const low = Math.min(...finite),
    high = Math.max(...finite)
  const x = (i: number) => (slots ? (i * 640) / slots : 320)
  const y = (n: number) => (low === high ? 65 : 6 + ((high - n) * 118) / (high - low))
  const path = points
    .map((p, i) =>
      p.value == null ? "" : (points[i - 1]?.value == null ? "M" : "L") + x(i) + "," + y(p.value),
    )
    .join(" ")
  const counts = new Map<string, number>()
  for (const r of reports) counts.set(r.period, 1 + (counts.get(r.period) ?? 0))
  const repeated = [...counts.values()].filter((n) => n > 1).length
  const table = reports.filter(
    (r) => (!yearly || r.period.endsWith("-12-31")) && (!revised || counts.get(r.period)! > 1),
  )
  function download() {
    const rows = [
      encode([
        "股票",
        "截至",
        "报告期",
        "公告日",
        "版本日",
        "最早信号日",
        "来源",
        "日历已核对",
        "营业收入元",
        "归母净利元",
        "扣非净利元",
        "经营现金流元",
        "EPS元",
        "累计加权ROE%",
        "资产负债率%",
        "公告",
        "历史库指纹",
      ]),
    ]
    for (const v of table)
      rows.push(
        encode([
          request.symbol,
          request.signal,
          v.period,
          v.published,
          v.known,
          v.effective,
          v.source,
          v.confirmed ? "是" : "否",
          v.sales,
          v.parent,
          v.core,
          v.cash,
          v.eps,
          v.roe,
          v.debt,
          v.document,
          request.fingerprint,
        ]),
      )
    saveCsv(rows, request.symbol + "-可见披露-" + request.signal + ".csv")
  }
  return (
    <div className="fl-timeline">
      <div className="fl-flex">
        <h3>{features[k][0]} · 个股历史</h3>
        <small>
          前 {slots} 个月末 · 有效 {valid} 期
        </small>
        <span>
          当期历史分位 <b>{percentile == null ? "—" : pct(percentile, 1)}</b>
        </span>
      </div>
      {finite.length > 0 ? (
        <div className="fl-trend">
          <div className="fl-flex">
            <span>
              {at.day}　<b>{show(k, at.value)}</b>
            </span>
            <Button tone="link" onClick={() => select(at)}>
              核对此日
              <ArrowRight />
            </Button>
          </div>
          <div className="fl-line">
            <div>
              <small>{show(k, high)}</small>
              <small>{show(k, low)}</small>
            </div>
            <div>
              <svg viewBox="0 0 640 130" preserveAspectRatio="none" aria-hidden="true">
                {[6, 65, 124].map((v) => (
                  <path key={v} d={"M0," + v + "H640"} stroke="var(--border)" strokeDasharray="4 4" />
                ))}
                <path
                  d={path}
                  fill="none"
                  stroke="var(--line)"
                  strokeWidth="2"
                  vectorEffect="non-scaling-stroke"
                />
                {points.map((p, i) =>
                  p.value != null && (points[i - 1]?.value == null || points[i + 1]?.value == null) ? (
                    <circle key={p.day} cx={x(i)} cy={y(p.value)} r="2" fill="var(--line)" />
                  ) : null,
                )}
                <path d={"M" + x(idx) + ",0 V130"} stroke="var(--muted)" strokeDasharray="3 2" />
                {at.value != null && (
                  <circle
                    cx={x(idx)}
                    cy={y(at.value)}
                    r="4"
                    fill="var(--line)"
                    stroke="var(--surface)"
                    strokeWidth="1.5"
                  />
                )}
              </svg>
              <input
                type="range"
                min="0"
                max={slots}
                value={idx}
                aria-label="查看历史月份"
                aria-valuetext={at.day + " " + show(k, at.value)}
                onChange={(e) => move(+e.target.value)}
                onPointerMove={(e) => {
                  if (e.pointerType === "mouse" && !e.buttons) {
                    const rect = e.currentTarget.getBoundingClientRect()
                    move(
                      Math.max(
                        0,
                        Math.min(slots, Math.round((slots * (e.clientX - rect.left)) / rect.width)),
                      ),
                    )
                  }
                }}
              />
            </div>
          </div>
          <div className="eq-between">
            <small>{points[0].day}</small>
            <small>{request.signal}</small>
          </div>
        </div>
      ) : (
        <div className="eq-empty">所选区间内没有可用的月末值。</div>
      )}
      <small>
        拖动或用方向键选择月份，再点「核对此日」。当期与之前最多 60 个月末的有效值比较，并列取中点，少于 12
        期不计算。断点表示缺失。累计指标在一季度重新开始累计。
      </small>
      <div className="fl-flex">
        <h3>可见披露 · {counts.size} 季</h3>
        <small>{repeated} 季有多个版本</small>
        <Button disabled={!table.length} onClick={download}>
          <Download />
          导出披露
        </Button>
      </div>
      <div className="fl-flex fl-check">
        <label>
          <input type="checkbox" checked={yearly} onChange={(e) => annual(e.target.checked)} />
          仅年报
        </label>
        <label>
          <input type="checkbox" checked={revised} onChange={(e) => only(e.target.checked)} />
          仅多版本
        </label>
        <small>金额为亿元 · 收入与利润为年内累计</small>
      </div>
      {table.length ? (
        <div className="eq-scroll" tabIndex={0} role="region" aria-label="历史报告版本">
          <table className="eq-table">
            <thead>
              <tr>
                {[
                  "报告期",
                  "版本日",
                  "每股收益",
                  "加权 ROE",
                  "营业收入",
                  "归母净利",
                  "扣非净利",
                  "经营现金流",
                  "资产负债率",
                  "公告日",
                  "来源",
                ].map((t) => (
                  <th key={t}>{t}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.map((r, i) => (
                <tr
                  key={r.period + r.known}
                  className={i > 0 && table[i - 1].period === r.period ? "older" : ""}
                >
                  <td>{r.document ? <External href={r.document}>{r.period}</External> : r.period}</td>
                  <td>{r.known}</td>
                  <td>{display(r.eps, 4)}</td>
                  <td>{show("roe", r.roe)}</td>
                  <td>{amount(r.sales)}</td>
                  <td>{amount(r.parent)}</td>
                  <td>{amount(r.core)}</td>
                  <td>{amount(r.cash)}</td>
                  <td>{show("debt", r.debt)}</td>
                  <td>{r.published}</td>
                  <td>
                    {r.source}
                    {!r.confirmed ? " · 来源公告" : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="eq-empty">没有符合此条件的披露版本。</p>
      )}
      <small>
        同一季按版本日期从新到旧排列。后续版本包含上游口径变动，未必是公司正式更正。列表保留信号日前已知的各版本，评分仍受筛选规则约束。
      </small>
    </div>
  )
}
