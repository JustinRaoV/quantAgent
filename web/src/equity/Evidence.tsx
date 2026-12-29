import { DisclosureHistory } from "./DisclosureHistory"
import { useEffect, useState } from "react"
import { CheckCircle2, FileClock, LoaderCircle } from "lucide-react"
import { api, err } from "../core/http"
import { fmt } from "../core/format"
import { ErrorLine, External, Modal } from "../ui"
import { features, featureKeys, fundamental, root, shown, type Feature } from "./model"

type Version = {
  period: string
  published: string
  known: string
  effective: string | null
  confirmed: boolean
  source: string
  document: string | null
  opening?: string | null
  basis: string | null
  values: { field: string; label: string; value: number | null }[]
}
type Response = {
  field: Feature
  signal: string
  symbol: string
  value: number | null
  reason: string | null
  periods: { period: string; used: boolean; versions: Version[] }[]
  capital: null | {
    shares: number
    day: string
    notice: string | null
    source: string
    document: string | null
  }
  price: number
  components: Record<string, number | null>
}
export const dateNumber = (n: number) => String(n).replace(/(\d{4})(\d\d)(\d\d)/, "$1-$2-$3")
const ratios = new Set([
  "roa_ytd",
  "roe",
  "gross_margin",
  "net_margin",
  "op_margin",
  "sales_cost",
  "admin_cost",
  "finance_cost",
  "debt",
  "current_assets",
  "short_debt",
  "collection",
  "cash_debt",
  "cash_margin",
])
const units = (field: string) =>
  ratios.has(field)
    ? "%"
    : field === "asset_turn"
      ? " 次"
      : ["quick", "current"].includes(field)
        ? " 倍"
        : field === "shares"
          ? " 股"
          : " 元"
const figure = (v: number | null, key?: string) =>
  v == null ? "缺失" : fmt(v, Math.abs(v) > 1e4 ? 2 : 6, 2) + (key ? units(key) : "")
export function Evidence({
  fingerprint,
  field: start,
  symbol: original,
  title,
  signal: cutoff,
  maxAge,
  requireCalendar,
  close,
}: {
  fingerprint: string
  field: Feature
  symbol: string
  title: string
  signal: string
  maxAge?: number
  requireCalendar?: boolean
  close: () => void
}) {
  const [past, select] = useState<{ symbol: string; day: string }>()
  const [history, show] = useState(false)
  const signal = past?.day ?? cutoff,
    symbol = past?.symbol ?? original
  const [field, change] = useState(start),
    [result, set] = useState<Response>(),
    [error, fail] = useState("")
  useEffect(() => {
    let running = true
    set(undefined)
    fail("")
    void api<Response>(root + "/evidence", {
      fingerprint,
      field,
      symbol,
      signal,
      max_report_days: maxAge ?? 240,
      require_calendar: !!requireCalendar,
    })
      .then((data) => {
        if (running) set(data)
      })
      .catch((e) => {
        if (running) fail(err(e))
      })
    return () => {
      running = false
    }
  }, [field, symbol, signal, fingerprint, maxAge, requireCalendar])
  const data =
    result?.field === field && result.signal === signal && result.symbol === symbol ? result : undefined
  const [label, , , , group, formula, term] = features[field]
  const cap = data?.capital
  return (
    <Modal
      wide
      title={title + " · 财报取数"}
      subtitle={
        (history ? original : symbol) + "　信号日 " + (history ? cutoff : signal) + "　仅展示此前可见的版本"
      }
      onDismiss={close}
    >
      <div className="fl-evidence">
        <div className="fl-flex">
          <select aria-label="核对因子" value={field} onChange={(e) => change(e.target.value as Feature)}>
            {featureKeys.filter(fundamental).map((k) => (
              <option key={k} value={k}>
                {features[k][0]}
              </option>
            ))}
          </select>
          <small>
            {group} · {term}
          </small>
          <strong>{data?.value == null ? "—" : shown(field, data.value)}</strong>
        </div>
        <div className="fl-tabs fl-proof-tabs">
          <button aria-pressed={!history} onClick={() => show(false)}>
            计算依据
          </button>
          <button aria-pressed={history} onClick={() => show(true)}>
            走势与披露
          </button>
          {!history && past && (
            <button className="fl-link" onClick={() => select(undefined)}>
              返回 {cutoff}
            </button>
          )}
        </div>
        {history ? (
          <DisclosureHistory
            key={field}
            request={{
              fingerprint,
              field,
              symbol: original,
              signal: cutoff,
              max_report_days: maxAge ?? 240,
              require_calendar: !!requireCalendar,
            }}
            select={(p) => {
              select(p.day === cutoff ? undefined : p)
              show(false)
            }}
          />
        ) : (
          <>
            <div className="fl-formula">
              {label} ＝ {formula}
            </div>
            {error ? (
              <ErrorLine error={error} />
            ) : !data ? (
              <div className="eq-loading">
                <LoaderCircle className="spin" />
                读取已知版本…
              </div>
            ) : (
              <>
                {data.reason && <div className="eq-warn">无法计算 · {data.reason}</div>}
                {cap && (
                  <section className="fl-cap">
                    <div>
                      <b>收盘价 {fmt(data.price, 4, 2)} 元</b> × 当时总股本{" "}
                      <b>{fmt(cap.shares / 10000, 2)} 万股</b>
                    </div>
                    <small>
                      {cap.source} · 最近股本变动 {cap.day}
                      {cap.notice
                        ? (cap.source === "本机观测修订" ? " · 观测 " : " · 公告 ") + cap.notice
                        : " · 由历史总市值与未复权收盘价估算，存在舍入"}{" "}
                      {cap.document && <External href={cap.document}>查看变动</External>}
                    </small>
                  </section>
                )}
                {!!Object.keys(data.components).length && (
                  <div className="fl-steps">
                    {Object.entries(data.components).map(([k, v]) => (
                      <div key={k}>
                        <small>{k}</small>
                        <b>{figure(v)}</b>
                      </div>
                    ))}
                  </div>
                )}
                {data.periods.some((p) => p.used) && (
                  <div className="fl-flex">
                    <h3>计算所用报表</h3>
                    <small>金额单位为元，净利及现金流按年内累计</small>
                  </div>
                )}
                {data.periods
                  .filter((p) => p.used)
                  .map((p) => (
                    <section className="fl-period" key={p.period}>
                      <div className="fl-flex">
                        <b>{p.period}</b>
                        <small>{p.versions.length ? p.versions.length + " 个可见版本" : "无可见数据"}</small>
                      </div>
                      {p.versions.map((v, i) => (
                        <VersionDetail key={v.known} version={v} used={i === p.versions.length - 1} />
                      ))}
                    </section>
                  ))}
                {data.periods.some((p) => !p.used) && (
                  <details className="fl-older">
                    <summary>
                      <FileClock />
                      近八季其他披露 · 未用于本项计算
                    </summary>
                    {data.periods
                      .filter((p) => !p.used)
                      .map((p) => (
                        <details key={p.period}>
                          <summary>
                            {p.period}　{p.versions.length} 个版本
                          </summary>
                          {p.versions.map((v) => (
                            <VersionDetail key={v.known} version={v} />
                          ))}
                        </details>
                      ))}
                  </details>
                )}
                <p className="fl-note">
                  报告期是会计截止日。日级披露从下一交易日的收盘信号起可用，若版本日期更晚则顺延。历史快照来自
                  Tushare
                  指标，三表与实际披露日来自公开报表。「来源公告」表示只有上游公告日，「实际披露」表示已查到披露日历。没有完整版本时可能存在缺漏。简称来自本版目录，仅辅助识别。
                </p>
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  )
}
function VersionDetail({ version: v, used = false }: { version: Version; used?: boolean }) {
  return (
    <div className={"fl-vintage" + (used ? " active" : "")}>
      <div className="fl-flex">
        <span>
          {used && <CheckCircle2 />}
          {used ? "本次取用 · " : ""}
          {v.source}
        </span>
        {v.document && <External href={v.document}>公告原文</External>}
      </div>
      <div className="fl-dates">
        <span>
          {v.confirmed ? "实际披露" : "来源公告"} <b>{v.published}</b>
        </span>
        <span>
          版本日期 <b>{v.known}</b>
        </span>
        <span>
          最早信号 <b>{v.effective ?? "早于本版行情"}</b>
        </span>
      </div>
      <div className="fl-values">
        {v.values.map((a) => (
          <div key={a.field}>
            <span>{a.label}</span>
            <b>{figure(a.value, a.field)}</b>
          </div>
        ))}
      </div>
      {v.opening && <small>年初资产取自上年末资产负债表，版本日期 {v.opening}。</small>}
      {v.basis && (
        <small>期末股本按当时可见的 {v.basis} 起股本估算，每股指标与总额换算可能有舍入误差。</small>
      )}
    </div>
  )
}
