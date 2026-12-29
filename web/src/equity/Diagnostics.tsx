import { useEffect, useState } from "react"
import { ArrowUpRight, Download, LoaderCircle } from "lucide-react"
import { api, err } from "../core/http"
import { fmt, pct } from "../core/format"
import { Button, ErrorLine } from "../ui"
import { encode, saveCsv } from "../csv"
import { features, name, percent, root, tone, type Assets, type Snapshot } from "./model"

type Value = number | null
interface Period {
  signal: string
  entry: string
  end: string
  base: number
  size: number
  blocked: number
  missing: number
  tests: Record<string, { ic: Value; means: Value[]; counts: number[] }>
}
export interface Report {
  periods: Period[]
  universe: {
    ranked: number
    departed: {
      symbol: string
      entry: string
      signal: string
      best: number
      exit: string
      converted: boolean
      appearances: number
    }[]
  }
  summary: Record<
    string,
    {
      ic: Value
      valid: number
      positive: Value
      groups: Value[]
      spread: Value
      pairs: number
      ir: Value
      ic_std: Value
      turnover: Value
    }
  >
}
const groups = ["低分", "第 2 组", "第 3 组", "第 4 组", "高分"]
const signed = (v: Value, precision = 3) => (v == null ? "—" : (v > 0 ? "+" : "") + fmt(v, precision))
const coverage = (p: Period) => (p.base ? (100 * p.size) / p.base : null)
const explain = (p: Period, f: string) =>
  p.size - p.missing < 5
    ? "有效样本不足 5 只"
    : p.blocked === p.size - p.missing
      ? "全部未买入"
      : p.tests[f].ic == null
        ? "得分或收益无差异"
        : signed(p.tests[f].ic)

export function ICChart({
  periods,
  field,
  select,
  single = false,
}: {
  periods: Period[]
  field: string
  select: (day: string) => void
  single?: boolean
}) {
  const [hover, focus] = useState<number>()
  const count = periods.length,
    last = count - 1,
    index = Math.min(hover ?? last, last)
  const selected = periods[index]
  const maximum = Math.max(0.05, ...periods.map((row) => Math.abs(row.tests[field].ic ?? 0)))
  const step = 1000 / count
  const at = (e: { currentTarget: HTMLDivElement; clientX: number }) => {
    const { left, width } = e.currentTarget.getBoundingClientRect()
    return Math.min(last, Math.max(0, Math.floor(((e.clientX - left) / width) * count)))
  }
  const value = selected.entry + " · " + explain(selected, field)
  const label = single ? "因子有效" : "策略合格"
  const share = selected.base
    ? label +
      " " +
      fmt(selected.size, 0) +
      " / " +
      fmt(selected.base, 0) +
      " 只 · " +
      pct(coverage(selected), 1)
    : "基础池为空"
  return (
    <div className="eq-ic-plot">
      <div className="eq-between eq-wrap">
        <h4>逐期 Rank IC</h4>
        <button onClick={() => select(selected.entry)} className="eq-table-link" title="查看当期选股">
          {value}
          <ArrowUpRight />
        </button>
      </div>
      <div
        tabIndex={0}
        role="slider"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={index}
        aria-valuetext={value + "，信号日 " + selected.signal + "，" + share}
        aria-label="各期秩相关系数，左右键查看，回车跳转选股"
        className="eq-ic-bars"
        onKeyDown={(e) => {
          if (e.key === "Enter") select(selected.entry)
          if (e.key === "Home" || e.key === "End") {
            e.preventDefault()
            focus(e.key === "Home" ? 0 : last)
          }
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault()
            focus(Math.min(last, Math.max(0, index + (e.key === "ArrowLeft" ? -1 : 1))))
          }
        }}
        onPointerMove={(e) => focus(at(e))}
        onClick={(e) => select(e.detail ? periods[at(e)].entry : selected.entry)}
      >
        <svg viewBox="0 0 1000 260" preserveAspectRatio="none" aria-hidden="true">
          <rect x={step * index} width={step} height="260" fill="var(--tint)" />
          {[4, 100, 196].map((y) => (
            <line
              key={y}
              x1="0"
              x2="1000"
              y1={y}
              y2={y}
              vectorEffect="non-scaling-stroke"
              stroke="var(--stroke)"
              strokeDasharray={y === 100 ? undefined : "3 4"}
            />
          ))}
          {periods.map((row, i) => {
            const v = row.tests[field].ic,
              h = ((v ?? 0) * 96) / maximum
            const w = Math.min(42, step * 0.8)
            return (
              <rect
                key={row.entry}
                x={step * (i + 0.5) - w / 2}
                width={w}
                y={v == null ? 96 : Math.min(100 - h, 100)}
                height={v == null ? 8 : Math.max(Math.abs(h), 1)}
                fill={v == null ? "var(--amber)" : v > 0 ? "var(--solid)" : "var(--cyan)"}
                opacity={index === i ? 1 : 0.75}
              />
            )
          })}
          <rect y="218" width="1000" height="42" fill="var(--soft)" />
          {periods.map((row, i) => {
            const level = coverage(row)
            const h = level ? (42 * level) / 100 : 4
            const w = Math.min(42, step * 0.8)
            return (
              <rect
                key={row.entry}
                x={step * (i + 0.5) - w / 2}
                y={260 - h}
                height={h}
                width={w}
                fill={level ? "var(--solid)" : "var(--amber)"}
                opacity={index === i ? 1 : 0.53}
              />
            )
          })}
          <line
            x1={step * (index + 0.5)}
            x2={step * (index + 0.5)}
            y1="0"
            y2="260"
            stroke="var(--ink)"
            opacity=".64"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        <div aria-hidden="true">
          <small>{signed(maximum, 2)}</small>
          <small>0</small>
          <small>{signed(-maximum, 2)}</small>
        </div>
        <small className="eq-ic-caption" aria-hidden="true">
          {single ? "覆盖率" : "合格率"}
        </small>
      </div>
      <div className="eq-between">
        <small>{periods[0].entry}</small>
        <small>{periods[last].entry}</small>
      </div>
      <div className="eq-between eq-wrap eq-ic-readout">
        <small>信号日 {selected.signal}</small>
        <strong>{share}</strong>
      </div>
    </div>
  )
}

export function Quintiles({ values }: { values: Value[] }) {
  const min = Math.min(0, ...values.map((x) => x ?? 0))
  const max = Math.max(0, ...values.map((x) => x ?? 0))
  const scale = 100 / (max - min || 1),
    zero = -min * scale
  return (
    <div className="eq-ic-groups">
      <h4>各组平均收益</h4>
      {values.map((v, i) => (
        <div key={i}>
          <small>{groups[i]}</small>
          <span aria-hidden="true">
            <i style={{ left: zero + "%" }} />
            {v != null && (
              <b
                style={{
                  left: Math.min(zero, zero + v * scale) + "%",
                  width: Math.abs(v) * scale + "%",
                  background: v < 0 ? "var(--cyan)" : "var(--line)",
                }}
              />
            )}
          </span>
          <strong>{percent(v)}</strong>
        </div>
      ))}
    </div>
  )
}

type Lookup = { assets: Assets; inspect: (day: string, symbol: string) => void }
function Former({ universe, assets, inspect }: { universe: Report["universe"] } & Lookup) {
  const [size, more] = useState(8)
  const { departed, ranked } = universe
  return (
    <details className="eq-details eq-survivors">
      <summary>
        股票池核验 · {fmt(ranked, 0)} 只参与排名，其中 {departed.length} 只后来退市
      </summary>
      <p>
        对所有完成检验的期次按股票去重，只统计随后在回测区间内终止上市的股票，含吸收合并。退市日期只用于事后核验。名次为综合分排名，是否入选还受留仓规则影响。
      </p>
      {!!departed.length && (
        <>
          <div className="eq-scroll" tabIndex={0} role="region" aria-label="当时参与排名且后来终止上市的股票">
            <table className="eq-table">
              <thead>
                <tr>
                  <th>当期代码 · 目录简称</th>
                  <th>最高名次</th>
                  <th>参与期数</th>
                  <th>退市日</th>
                  <th>查看历史评分</th>
                </tr>
              </thead>
              <tbody>
                {departed.slice(0, size).map((x) => (
                  <tr key={x.symbol}>
                    <td>
                      <span className="eq-security">
                        <b>{name(assets, x.symbol)}</b>
                        <small>{x.symbol}</small>
                      </span>
                    </td>
                    <td>{fmt(x.best, 0)}</td>
                    <td>{x.appearances}</td>
                    <td>
                      {x.converted ? "换股 · " : ""}
                      {x.exit}
                    </td>
                    <td>
                      <button
                        className="eq-table-link"
                        aria-label={x.signal + " 核对 " + x.symbol + " 的历史评分"}
                        onClick={() => inspect(x.entry, x.symbol)}
                      >
                        {x.signal}
                        <ArrowUpRight />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {departed.length > size && (
            <Button tone="link" onClick={() => more(size + 30)}>
              展开更多股票
            </Button>
          )}
        </>
      )}
    </details>
  )
}

export function exportDiagnostic(
  periods: Period[],
  fields: { field: string; name: string }[],
  fingerprint: string,
  filename: string,
  single = false,
) {
  const rows = [
    encode([
      "历史库指纹",
      "信号日",
      "尝试买入日",
      "计量截止",
      "基础池",
      single ? "因子有效数" : "策略合格数",
      single ? "因子覆盖率%" : "策略合格率%",
      "未买入计现金",
      "后续收益缺失数",
      "因子及优先方向",
      "Rank IC",
      ...groups.flatMap((g) => [g + "收益%（税费前）", g + "样本数"]),
    ]),
  ]
  for (const p of periods)
    for (const f of fields) {
      const t = p.tests[f.field]
      rows.push(
        encode([
          fingerprint,
          p.signal,
          p.entry,
          p.end,
          p.base,
          p.size,
          p.base ? Number(coverage(p)!.toFixed(4)) : null,
          p.blocked,
          p.missing,
          f.name,
          t.ic,
          ...t.means.flatMap((x, i) => [x, t.counts[i]]),
        ]),
      )
    }
  saveCsv(rows, filename)
}

export function Diagnostics({
  snapshot,
  select,
  assets,
  inspect,
}: { snapshot: Snapshot; select: (day: string) => void } & Lookup) {
  const [report, set] = useState<Report>(),
    [error, fail] = useState("")
  const [field, choose] = useState("composite"),
    [size, more] = useState(12)
  const { study, result } = snapshot
  useEffect(() => {
    if (result.cycles.length < 2) return
    let active = true
    void api<Report>(root + "/diagnostics", { study, fingerprint: result.fingerprint })
      .then((v) => {
        if (active) set(v)
      })
      .catch((e) => {
        if (active) fail(err(e))
      })
    return () => {
      active = false
    }
  }, [study, result])
  if (result.cycles.length < 2)
    return <p className="eq-empty">至少需要两期调仓才能检验因子。请延长回测区间或缩短调仓周期。</p>
  if (error) return <ErrorLine error={error} />
  if (!report)
    return (
      <div className="eq-loading" role="status">
        <LoaderCircle className="spin" />
        逐期核对当时排名与后续收益…
      </div>
    )
  const { periods, summary } = report
  const fields = [
    { field: "composite", name: "综合分" },
    ...study.selector!.factors.map((f) => ({
      field: f.field,
      name: features[f.field][0] + (f.direction === "high" ? " ↑" : " ↓"),
    })),
  ]
  const current = fields.find((f) => f.field === field)!
  const item = summary[field]
  const missing = periods.reduce((s, p) => s + p.missing, 0)
  const download = () =>
    exportDiagnostic(
      periods,
      fields,
      result.fingerprint,
      "因子检验-" + result.start + "-" + result.end + ".csv",
    )
  return (
    <div className="eq-diagnostics">
      <div className="eq-between eq-wrap">
        <h3>高分股票随后表现更好吗？</h3>
        <Button tone="quiet" onClick={download}>
          <Download />
          导出检验
        </Button>
      </div>
      <p className="eq-note">
        仅做事后分析。按选定方向给合格股票打分，Rank IC 衡量得分与后续收益的排名相关性。越接近
        +1，排名越一致。合格率是满足整套条件且评分完整的股票数占基础池的比例。
      </p>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="各因子检验汇总">
        <table className="eq-table eq-ic-summary">
          <thead>
            <tr>
              <th>点击切换因子</th>
              <th>平均 Rank IC</th>
              <th>IC 为正占比</th>
              <th>有效期数</th>
              <th title="各期 Rank IC 均值除以样本标准差，未年化">ICIR</th>
              <th title="上一期高分组不再进入本期高分组的比例，按股票只数统计">高分组更替</th>
              <th>高分 − 低分（百分点）</th>
            </tr>
          </thead>
          <tbody>
            {fields.map((f) => {
              const v = summary[f.field]
              return (
                <tr
                  key={f.field}
                  className={f.field === field ? "active" : ""}
                  onClick={() => choose(f.field)}
                >
                  <td>
                    <button aria-pressed={f.field === field} onClick={() => choose(f.field)}>
                      {f.name}
                    </button>
                  </td>
                  <td>{signed(v.ic)}</td>
                  <td>{pct(v.positive, 1)}</td>
                  <td>
                    {v.valid} / {periods.length}
                  </td>
                  <td>{signed(v.ir)}</td>
                  <td>{pct(v.turnover, 1)}</td>
                  <td className={tone(v.spread)} title={"高低两组均有样本的 " + v.pairs + " 期"}>
                    {signed(v.spread, 2)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="eq-ic-plots" aria-label={current.name + " 检验图"} role="group">
        <Quintiles values={item.groups} />
        <ICChart periods={periods} field={field} select={select} />
      </div>
      <Former universe={report.universe} assets={assets} inspect={inspect} />
      <div className="eq-between eq-wrap">
        <h4>{current.name} · 逐期结果</h4>
        <small>点击日期查看该期选股</small>
      </div>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="因子检验逐期记录">
        <table className="eq-table">
          <thead>
            <tr>
              <th>尝试买入</th>
              <th>截至收盘</th>
              <th>合格</th>
              <th>未买入</th>
              <th>缺失</th>
              <th>Rank IC</th>
              <th>低分组</th>
              <th>高分组</th>
            </tr>
          </thead>
          <tbody>
            {periods
              .slice(-size)
              .reverse()
              .map((p) => (
                <tr key={p.entry}>
                  <td>
                    <button
                      className="eq-table-link"
                      title={"查看 " + p.signal + " 的选股依据"}
                      onClick={() => select(p.entry)}
                    >
                      {p.entry}
                      <ArrowUpRight />
                    </button>
                  </td>
                  <td>{p.end}</td>
                  <td>{fmt(p.size, 0)}</td>
                  <td>{fmt(p.blocked, 0)}</td>
                  <td>{fmt(p.missing, 0)}</td>
                  <td>{explain(p, field)}</td>
                  <td>{percent(p.tests[field].means[0])}</td>
                  <td>{percent(p.tests[field].means[4])}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
      {periods.length > size && (
        <Button tone="link" onClick={() => more(size + 36)}>
          查看更多期次
        </Button>
      )}
      <p className="eq-note">
        以每次信号后的首个开盘为起点，到下次信号日收盘为止，末期未结束不计。不能买入的股票按现金计 0%，缺失{" "}
        {fmt(missing, 0)} 个股票期次单列。图中棕色短线表示该期 IC 无法计算。
      </p>
      <details className="eq-details">
        <summary>检验方法与限制</summary>
        <p>
          每期只用本策略当时的合格股票，不含固定仓。先按偏好方向评分，再按得分排名分五组，同分不拆分。每组先按股票等权，再对有样本的各期等权平均。高低组之差只取两组均有样本的期次，本项共{" "}
          {item.pairs} 期。
        </p>
        <p>
          各期取 Spearman 秩相关，少于 5
          个有效样本或得分、收益全相同时记缺失。正值占比仅统计有系数的期次。未核清的权益从收益计算中单列，普通退市按零回收，合并按已核对的换股比例计算。
        </p>
        <p>
          假设每期从现金出发，沿用开盘有效性及买入限价。未模拟留仓、分批下单、交易单位、容量、税费和滑点。组合的实际模拟结果请看净值与成交明细。反复调参会高估策略的泛化能力。
        </p>
      </details>
    </div>
  )
}
