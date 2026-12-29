import { Check, ChevronLeft, ChevronRight, Download, LoaderCircle } from "lucide-react"
import { useEffect, useState } from "react"
import { pct } from "../core/format"
import { api, err } from "../core/http"
import { encode, saveCsv } from "../csv"
import { browseRows } from "../keys"
import { ErrorLine, IconButton } from "../ui"
import { exportDiagnostic, ICChart, Quintiles, type Report } from "./Diagnostics"
import { categories, count, family, match, SearchBox } from "./FactorControls"
import {
  featureKeys,
  features,
  frequencies,
  fundamental,
  labelBound,
  root,
  type Feature,
  type Selector,
  type Study,
} from "./model"
import { color, label, number, type Profile, unit } from "./profile"

export function Library({
  field,
  select,
  data,
  ready,
  model,
}: {
  field: Feature
  select: (key: Feature) => void
  data?: Profile
  ready: boolean
  model: Selector
}) {
  const [term, search] = useState(""),
    [group, filter] = useState("全部")
  const active = new Set([...model.factors, ...(model.bounds ?? [])].map((x) => x.field))
  const selected = featureKeys.filter(
    (k) => (group === "全部" || family(k) === group || (group === "已用" && active.has(k))) && match(k, term),
  )
  function download() {
    if (!data) return
    const lines = [
      encode([
        "信号日",
        "标识",
        "名称",
        "分类",
        "单位",
        "期间",
        "公式",
        "说明",
        "默认方向",
        "基础池",
        "有效数",
        "覆盖率%",
        "门槛",
        "当前方向",
        "相对权重",
        "历史库指纹",
      ]),
    ]
    const direction = (d: string) => (d === "high" ? "高值优先" : "低值优先")
    for (const k of selected) {
      const [title, dir, description, unit, category, formula, period] = features[k]
      const weight = model.factors.find((f) => f.field === k)
      const bound = model.bounds?.find((f) => f.field === k)
      const valid = data.counts[k],
        pool = data.screen.base
      lines.push(
        encode([
          data.signal,
          k,
          title,
          category,
          unit,
          period,
          formula,
          description,
          direction(dir),
          pool,
          valid,
          valid != null && pool ? Number(((valid * 100) / pool).toFixed(4)) : null,
          bound && labelBound(bound),
          weight && direction(weight.direction),
          weight?.weight,
          data.fingerprint,
        ]),
      )
    }
    saveCsv(lines, "因子字典-" + data.signal + ".csv")
  }
  return (
    <section className="card fl-library">
      <div className="fl-title">
        <h2>因子库</h2>
        <b>{featureKeys.length}</b>
        <IconButton title="导出当前因子字典" disabled={!data || !selected.length} onClick={download}>
          <Download />
        </IconButton>
        <button
          className="fl-link"
          aria-pressed={group === "已用"}
          onClick={() => filter(group === "已用" ? "全部" : "已用")}
        >
          已用 {active.size}
        </button>
      </div>
      <SearchBox query={term} change={search} />
      <div className="fl-groups">
        {categories.map((x) => (
          <button key={x} aria-pressed={group === x} onClick={() => filter(group === x ? "全部" : x)}>
            <i style={{ background: color(x) }} />
            {x === "风险与流动性" ? "风险流动性" : x}
            <small>{featureKeys.filter((k) => family(k) === x).length}</small>
          </button>
        ))}
      </div>
      <div className="fl-index">
        <div className="fl-flex">
          <span>
            {term ? "匹配" : group} · {selected.length}
          </span>
          {(group !== "全部" || term) && (
            <button
              className="fl-link"
              onClick={() => {
                filter("全部")
                search("")
              }}
            >
              清除
            </button>
          )}
          <span title="按当前策略股票池，财务条件和评分之前">原值覆盖</span>
        </div>
      </div>
      <div className="fl-library-scroll" {...browseRows}>
        {categories.map((c) => {
          const keys = selected.filter((k) => family(k) === c)
          return !keys.length ? null : (
            <div key={c}>
              <h4>
                <i style={{ background: color(c) }} />
                {c}
              </h4>
              {keys.map((k) => {
                const n = data?.counts[k],
                  ratio = n != null && data?.screen.base ? (n / data.screen.base) * 100 : null
                return (
                  <button
                    data-browse=""
                    aria-description="上下方向键切换因子"
                    key={k}
                    aria-pressed={field === k}
                    onClick={() => select(k)}
                    className="fl-entry"
                  >
                    <span>
                      {label(k)}
                      {active.has(k) && <Check aria-label="已使用" />}
                    </span>
                    <small title={n == null ? "暂无数据" : count(n) + " 只"}>
                      {ratio == null ? (!ready && fundamental(k) ? "待同步" : "—") : pct(ratio, 0)}
                    </small>
                  </button>
                )
              })}
            </div>
          )
        })}
        {!selected.length && <p className="eq-empty">没有匹配因子</p>}
      </div>
    </section>
  )
}

export function Histogram({ data, field }: { data: Profile; field: Feature }) {
  const [hover, highlight] = useState<number>()
  const [chosen, pin] = useState<number>()
  const {
    distribution: { bins, valid, quantiles: q, edges, log },
  } = data
  if (!valid) return <div className="eq-empty">当期无有效值。检查股票池、报告期限和必需字段。</div>
  const max = Math.max(...bins),
    end = bins.length - 1
  const at = (i: number) => number(edges?.[i] ?? q[4], Math.abs(q[4]) < 1 ? 3 : 2)
  const range = (i: number) =>
    bins.length === 1 ? at(i) : i === 0 ? "< " + at(1) : i === end ? "≥ " + at(i) : at(i) + " – " + at(i + 1)
  const center = edges?.findIndex((x, i) => i > 0 && x >= q[4])
  const mid = center == null || center < 1 ? 0 : Math.min(center - 1, end)
  const index = hover ?? chosen
  const current = index != null && index <= end ? index : undefined
  const place = current ?? mid
  const describe = (i: number) =>
    range(i) + "，" + count(bins[i]) + " 只，占 " + pct((100 * bins[i]) / valid, 1)
  function choose(i?: number) {
    highlight(undefined)
    pin(i == null ? undefined : Math.max(0, Math.min(i, end)))
  }
  function point(e: React.PointerEvent<HTMLDivElement>) {
    const { left, width } = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(end, Math.floor(((e.clientX - left) * bins.length) / width)))
  }
  return (
    <div className="fl-chart">
      <div className="fl-flex">
        <h3>原值分布</h3>
        <small>
          {unit(field) || "数值"}
          {log ? " · 对数横轴" : ""}
        </small>
        <div className="fl-distribution">
          {end > 0 && (
            <IconButton title="上一个因子区间" onClick={() => choose(place - 1)} disabled={place === 0}>
              <ChevronLeft />
            </IconButton>
          )}
          <span aria-live="polite">
            {current == null ? (
              <>
                <i />
                中位区间 · {count(bins[mid])} 只
              </>
            ) : (
              <b>
                {range(current)}　{count(bins[current])} 只 · {pct((100 * bins[current]) / valid, 1)}
              </b>
            )}
          </span>
          {end > 0 && (
            <IconButton title="下一个因子区间" onClick={() => choose(place + 1)} disabled={place === end}>
              <ChevronRight />
            </IconButton>
          )}
        </div>
      </div>
      <div
        className="fl-bars"
        {...(end > 0
          ? {
              role: "slider",
              tabIndex: 0,
              "aria-label": "因子分布，按左右键查看区间",
              "aria-valuemin": 1,
              "aria-valuemax": bins.length,
              "aria-valuenow": place + 1,
              "aria-valuetext": describe(place),
            }
          : { role: "img", "aria-label": describe(0) })}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) choose(point(e))
          else if (e.pointerType === "mouse") highlight(point(e))
        }}
        onPointerDown={(e) => {
          if (!e.isPrimary || e.button !== 0 || !end) return
          e.currentTarget.focus({ preventScroll: true })
          e.currentTarget.setPointerCapture(e.pointerId)
          choose(point(e))
        }}
        onPointerLeave={() => highlight(undefined)}
        onKeyDown={(e) => {
          if (e.metaKey || e.ctrlKey || e.altKey) return
          const steps: Record<string, number> = {
            ArrowLeft: place - 1,
            ArrowDown: place - 1,
            ArrowUp: place + 1,
            ArrowRight: place + 1,
            Home: 0,
            End: end,
          }
          if (e.key === "Escape") choose()
          else if (Object.hasOwn(steps, e.key)) {
            e.preventDefault()
            choose(steps[e.key])
          }
        }}
      >
        {[1, 0.5].map((t) => (
          <span key={t} style={{ bottom: t * 100 + "%" }}>
            <small>{count(Math.round(max * t))}</small>
          </span>
        ))}
        {bins.map((n, i) => (
          <div
            aria-hidden="true"
            key={i}
            className={"fl-column" + (i === mid ? " mid" : "") + (i === current ? " hover" : "")}
          >
            <i style={{ height: n ? Math.max(1, (100 * n) / max) + "%" : 0 }} />
          </div>
        ))}
      </div>
      {edges && (
        <div className="fl-ticks">
          {[0, 6, 12, 18, 24].map((i) => (
            <span key={i}>{at(i)}</span>
          ))}
        </div>
      )}
      <div className="fl-quantiles">
        {[2, 3, 4, 5, 6].map((k, i) => (
          <div key={k}>
            <small>{["P10", "P25", "中位数", "P75", "P90"][i]}</small>
            <b>{number(q[k])}</b>
          </div>
        ))}
      </div>
      <small>图示原始值。首尾柱包含 1% 与 99% 分位外样本。</small>
    </div>
  )
}

export function HistoryCheck({
  study,
  field,
  signal,
  fingerprint,
  direction,
  go,
}: {
  study: Study
  field: Feature
  signal: string
  fingerprint: string
  direction: "high" | "low"
  go: (d: string) => void
}) {
  const [r, set] = useState<Report>(),
    [error, fail] = useState("")
  const model = study.selector!
  const end = signal < study.end ? signal : study.end
  const freq = study.frequency === "once" ? "monthly" : study.frequency
  useEffect(() => {
    let active = true
    set(undefined)
    fail("")
    if (end <= study.start) return
    if (field === "market_cap" && (model.neutralize === "size" || model.neutralize === "industry_size")) {
      fail("市值不能对自身做中性化。可切换至行业中性查看。")
      return
    }
    const timer = window.setTimeout(() => {
      void api<Report>(root + "/diagnostics", {
        study: {
          ...study,
          end,
          frequency: freq,
          selector: {
            ...model,
            factors: [{ field, direction, weight: 100 }],
            bounds: [],
            weighting: "equal",
          },
        },
        fingerprint,
      })
        .then((o) => {
          if (active) set(o)
        })
        .catch((e) => {
          if (active) fail(err(e))
        })
    }, 130)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [study, model, fingerprint, end, freq, field, direction])
  const v = r?.summary.composite
  return (
    <section className="fl-history">
      <div className="fl-flex">
        <h3>单因子检验</h3>
        <small>
          {study.start} 至 {end} · {frequencies[freq]}
        </small>
        {r && (
          <IconButton
            title="导出单因子检验"
            onClick={() =>
              exportDiagnostic(
                r.periods,
                [{ field: "composite", name: features[field][0] + (direction === "high" ? " ↑" : " ↓") }],
                fingerprint,
                "单因子检验-" + field + "-" + study.start + "-" + end + ".csv",
                true,
              )
            }
          >
            <Download />
          </IconButton>
        )}
      </div>
      <small>
        仅保留基础选股条件，按{direction === "high" ? "高" : "低"}
        值优先。按当前因子重算回看窗口，只计完整调仓期。
      </small>
      {end <= study.start ? (
        <p className="eq-empty">请选择晚于回测开始日的研究日期。</p>
      ) : error ? (
        <ErrorLine error={error} />
      ) : v && r ? (
        <>
          <div className="fl-stats">
            <div>
              <small>平均 Rank IC</small>
              <b>{number(v.ic, 3)}</b>
            </div>
            <div>
              <small>ICIR</small>
              <b>{number(v.ir, 3)}</b>
            </div>
            <div>
              <small>IC 为正</small>
              <b>{pct(v.positive, 1)}</b>
            </div>
            <div>
              <small>高分组更替</small>
              <b>{pct(v.turnover, 1)}</b>
            </div>
          </div>
          <div className="eq-ic-plots">
            <ICChart
              key={field + end}
              single
              field="composite"
              periods={r.periods}
              select={(d) => go(r.periods.find((p) => p.entry === d)?.signal ?? d)}
            />
            <Quintiles values={v.groups} />
          </div>
          <details>
            <summary>
              有效 {v.valid} / {r.periods.length} 期 · 高低组均值差 {number(v.spread)} 个百分点
            </summary>
            <p className="fl-note">
              覆盖率是信号日有因子值的股票数占当期基础池的比例。后续收益缺失的股票不参加相关性检验。 Rank IC
              为方向调整后的因子得分与下一期收益的秩相关。ICIR
              取均值除以样本标准差，未年化。高分组更替统计上期高分股票的退出比例。次日开盘无法买入按现金计，收益未计交易成本、整手与容量约束。请再运行完整回测核对。
            </p>
          </details>
        </>
      ) : (
        <div className="eq-loading">
          <LoaderCircle className="spin" />
          计算历史分组与相关性…
        </div>
      )}
    </section>
  )
}
