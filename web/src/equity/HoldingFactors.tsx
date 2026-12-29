import { useEffect, useState } from "react"
import { Download, LoaderCircle } from "lucide-react"
import { api, err } from "../core/http"
import { money, pct } from "../core/format"
import { Button, ErrorLine } from "../ui"
import { encode, saveCsv } from "../csv"
import {
  features,
  featureKeys,
  fundamental,
  root,
  shown,
  name,
  labelBound,
  type Assets,
  type Feature,
  type Filing,
  type Snapshot,
} from "./model"
import type { BasketSnapshot } from "./basket"
import { categories, family } from "./FactorControls"
import { dateNumber, Evidence } from "./Evidence"

type Row = { listed: boolean; filing: Filing | null; values: Partial<Record<Feature, number | null>> }
type Results = { fingerprint: string; signal: string; rows: Record<string, Row> }
const core: Feature[] = ["pe_ttm", "roe_ttm", "sales_ttm_yoy", "debt"]
const choices = featureKeys.filter(fundamental)

export function weightedMiddle(values: { value: number | null; amount: number }[]) {
  const valid = values
    .filter(
      (x): x is { value: number; amount: number } =>
        x.value != null && Number.isFinite(x.value) && x.amount > 0,
    )
    .sort((a, b) => a.value - b.value)
  const amount = valid.reduce((v, p) => v + p.amount, 0)
  let total = 0
  for (const p of valid) {
    total += p.amount
    if (total >= amount / 2) return { amount, count: valid.length, value: p.value }
  }
  return { amount: 0, count: 0, value: null }
}

export function HoldingFactors({
  snapshot,
  assets,
}: {
  snapshot: Snapshot | BasketSnapshot
  assets: Assets
}) {
  const { study, result: r, summary } = snapshot
  const stocks = r.positions.filter((p) => p.shares && p.kind === "stock")
  const groups = "sleeves" in study ? study.sleeves : [{ study, weight: 100 }]
  const specs = groups.flatMap((x) => (x.study.selector ? [x.study.selector] : []))
  const age = specs.length ? Math.min(...specs.map((x) => x.max_report_days ?? 240)) : 240
  const strict = specs.some((x) => x.require_calendar)
  const terms = specs
    .flatMap((x) => [...x.factors, ...(x.bounds ?? [])].map((f) => f.field))
    .filter(fundamental)
  const [fields, choose] = useState<Feature[]>(() => Array.from(new Set([...terms, ...core])).slice(0, 4))
  const [sort, order] = useState<{ key: Feature; desc: boolean }>()
  const [data, set] = useState<Results>(),
    [error, fail] = useState("")
  const [proof, inspect] = useState<{ symbol: string; field: Feature }>()
  const [limit, more] = useState(35)
  const ready = !!summary.financial && summary.financial.through >= r.end
  const payload = JSON.stringify({
    fingerprint: r.fingerprint,
    signal: r.end,
    symbols: stocks.map((p) => p.symbol),
    max_report_days: age,
    require_calendar: strict,
  })
  const n = stocks.length
  useEffect(() => {
    if (!n || !ready) return
    let active = true
    fail("")
    set(undefined)
    void api<Results>(root + "/exposures", JSON.parse(payload))
      .then((d) => {
        if (active) set(d)
      })
      .catch((e) => {
        if (active) fail(err(e))
      })
    return () => {
      active = false
    }
  }, [payload, n, ready])
  if (!n) return <p className="eq-empty">期末没有直接持有的股票。ETF 成分股未展开。</p>
  if (!ready) return <p className="eq-empty">请将财报库更新至 {r.end}，再用新版数据运行回测。</p>
  if (error) return <ErrorLine error={error} />
  if (!data || data.fingerprint !== r.fingerprint || data.signal !== r.end)
    return (
      <div className="eq-loading">
        <LoaderCircle className="spin" />
        读取期末可用版本…
      </div>
    )
  const get = (symbol: string, k: Feature) => data.rows[symbol]?.values[k] ?? null
  const display = (k: Feature, v: number | null) => (v == null ? "—" : shown(k, v))
  const total = stocks.reduce((v, p) => v + Number(p.value), 0)
  const sorted = sort
    ? [...stocks].sort((a, b) => {
        const x = get(a.symbol, sort.key),
          y = get(b.symbol, sort.key)
        return x == null ? (y == null ? 0 : 1) : y == null ? -1 : sort.desc ? y - x : x - y
      })
    : stocks
  function download() {
    if (!data) return
    const lines = [
      encode([
        "期末",
        "股票",
        "目录简称",
        "市值",
        "净值权重%",
        "报告期",
        "公告日",
        "版本日",
        "数据指纹",
        ...fields.map((k) => features[k][0] + " " + features[k][3]),
      ]),
    ]
    for (const p of sorted) {
      const f = data.rows[p.symbol]?.filing
      lines.push(
        encode([
          r.end,
          p.symbol,
          name(assets, p.symbol),
          p.value,
          p.weight,
          f && dateNumber(f.period),
          f && dateNumber(f.published),
          f && dateNumber(f.known),
          r.fingerprint,
          ...fields.map((k) => get(p.symbol, k)),
        ]),
      )
    }
    saveCsv(lines, "期末股票因子-" + r.end + ".csv")
  }
  return (
    <div className="fl-holdings">
      <div className="eq-between eq-wrap">
        <h3>
          {r.end} · {n} 只股票{" "}
          <small>
            {money(total)} · 占净值 {pct(stocks.reduce((v, p) => v + Number(p.weight), 0))}
          </small>
        </h3>
        <Button onClick={download}>
          <Download />
          导出因子
        </Button>
      </div>
      <p className="fl-note">
        按期末股票市值计算加权中位数。覆盖率以直接持股市值为分母，不含 ETF 和现金。报告期末距信号日 ≤ {age} 天
        {strict ? "，各期须经披露日历核对" : ""}。
        {specs.length > 1 ? "不同子策略统一采用其中最严格的期限与核对要求。" : ""}
      </p>
      <div className="fl-middles">
        {fields.map((k, i) => {
          const stats = weightedMiddle(stocks.map((p) => ({ value: get(p.symbol, k), amount: +p.value })))
          const cover = total ? (stats.amount / total) * 100 : 0
          return (
            <div key={i}>
              <select
                aria-label={"持仓因子 " + (i + 1)}
                value={k}
                onChange={(e) => {
                  choose(fields.map((f, j) => (i === j ? (e.target.value as Feature) : f)))
                  order(undefined)
                }}
              >
                {categories
                  .filter((c) => choices.some((f) => family(f) === c))
                  .map((c) => (
                    <optgroup key={c} label={c}>
                      {choices
                        .filter((f) => family(f) === c)
                        .map((f) => (
                          <option key={f} value={f} disabled={f !== k && fields.includes(f)}>
                            {features[f][0]}
                          </option>
                        ))}
                    </optgroup>
                  ))}
              </select>
              <strong>{display(k, stats.value)}</strong>
              <i>
                <i style={{ width: Math.min(100, cover) + "%" }} />
              </i>
              <small>
                覆盖 {total ? pct(cover, 1) : "—"} · {stats.count} 只
              </small>
            </div>
          )
        })}
      </div>
      {terms.length > 0 && (
        <details className="fl-config">
          <summary>查看策略评分与门槛</summary>
          {groups.map(({ study: s, weight }) => {
            const sel = s.selector
            if (!sel) return null
            const sum = sel.factors.reduce((v, t) => v + Number(t.weight), 0)
            return (
              <section key={s.name}>
                <b>
                  {s.name}
                  {groups.length > 1 ? " · 初始资金 " + pct(weight) : ""}
                </b>
                <div>
                  {sel.factors.map((f) => (
                    <span key={f.field}>
                      {features[f.field][0]} {f.direction === "high" ? "↑" : "↓"}{" "}
                      {pct((+f.weight / sum) * 100, 1)}
                    </span>
                  ))}
                </div>
                {sel.bounds?.length ? (
                  <small>
                    筛选　{sel.bounds.map((b) => features[b.field][0] + " " + labelBound(b)).join(" · ")}
                  </small>
                ) : null}
              </section>
            )
          })}
        </details>
      )}
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="期末股票因子">
        <table className="eq-table">
          <thead>
            <tr>
              <th>股票</th>
              <th>仓位</th>
              {fields.map((k) => (
                <th key={k} aria-sort={sort?.key === k ? (sort.desc ? "descending" : "ascending") : "none"}>
                  <button onClick={() => order({ key: k, desc: sort?.key === k ? !sort.desc : true })}>
                    {features[k][0]} {sort?.key === k ? (sort.desc ? "↓" : "↑") : "↕"}
                  </button>
                </th>
              ))}
              <th>最新可见报告期</th>
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, limit).map((p) => {
              const row = data.rows[p.symbol]
              return (
                <tr key={p.key}>
                  <td>
                    <b>{name(assets, p.symbol)}</b>
                    <small>{p.symbol}</small>
                  </td>
                  <td>{pct(p.weight)}</td>
                  {fields.map((k) => (
                    <td key={k}>
                      <button
                        className="fl-link"
                        disabled={!row?.listed}
                        aria-label={
                          display(k, get(p.symbol, k)) + " " + p.symbol + " " + features[k][0] + " 财报取数"
                        }
                        onClick={() => inspect({ symbol: p.symbol, field: k })}
                      >
                        {display(k, get(p.symbol, k))}
                      </button>
                    </td>
                  ))}
                  <td>{!row?.listed ? "不在市" : row.filing ? dateNumber(row.filing.period) : "未披露"}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {n > limit && <Button onClick={() => more(limit + 50)}>显示更多持仓</Button>}
      <small>
        点击数值或缺失项检查取数。中位数只描述当期有效股票的分布，无法代表整个组合的估值或历史收益贡献。
      </small>
      {proof && (
        <Evidence
          {...proof}
          title={name(assets, proof.symbol)}
          signal={r.end}
          fingerprint={r.fingerprint}
          maxAge={age}
          requireCalendar={strict}
          close={() => inspect(undefined)}
        />
      )}
    </div>
  )
}
