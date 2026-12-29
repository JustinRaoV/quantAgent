import { browseRows } from "../keys"
import { useInspector } from "../Inspector"
import { useEffect, useState } from "react"
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Download,
  FileSearch,
  Filter,
  Gauge,
  Layers,
  ListFilter,
  LoaderCircle,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { api, err, fmt, pct } from "../data"
import { encode, saveCsv } from "../csv"
import { Button, ErrorLine, IconButton, Modal } from "../ui"
import {
  features,
  featureKeys,
  frequencies,
  root,
  shown,
  name,
  recipes,
  fundamental,
  factor,
  labelBound,
  left,
  fit,
  presets,
  listedOn,
  type Study,
  type Assets,
  type Edition,
  type Catalog,
  type Selector,
  type Bound,
  type Feature,
  type Selection,
} from "./model"
import {
  categories,
  family,
  match,
  SearchBox,
  count,
  Condition,
  replaceBound,
  Neutral,
} from "./FactorControls"
import { Evidence } from "./Evidence"
import { FullScreen } from "./Audit"
import { ICChart, Quintiles, exportDiagnostic, type Report } from "./Diagnostics"
import { Pool, Numeric } from "./Editor"

type Dist = { valid: number; bins: number[]; quantiles: number[]; edges?: number[]; log?: boolean }
interface Profile {
  fingerprint: string
  field: Feature
  available: boolean
  signal: string
  distribution: Dist
  counts: Partial<Record<Feature, number>>
  screen: Selection & { base: number }
  leaders: {
    symbol: string
    rank: number
    score: number
    selected: boolean
    value: number | null
    values: Partial<Record<Feature, number>>
  }[]
  candidates: { symbol: string; value: number; qualified: boolean; selected: boolean }[]
  correlations: Partial<Record<Feature, number | null>>
  median: number | null
  exposure: { field: Feature; weight: number; mean: number | null; points: number | null }[]
}
type Props = {
  study: Study
  assets: Assets
  edition: Edition
  catalog: Catalog
  edit: (s: Study) => void
  run: () => void
  back: () => void
  start?: Feature
  invalid: string
  busy: boolean
  data: () => void
  sync: () => void
  running: boolean
  reset: () => void
  dirty: boolean
}
const unit = (k: Feature) => features[k][3]
const label = (k: Feature) => features[k][0]
const number = (x: number | null | undefined, precision = 2) => (x == null ? "—" : fmt(x, precision))
const figure = (k: Feature, x: number | null | undefined) => (x == null ? "—" : shown(k, x))
const todayOrBefore = (calendar: string[], day: string) => calendar.findLast((x) => x <= day)
const summary = (s: Selector) =>
  s.boards.length === 4
    ? "沪深全板块"
    : s.boards.length === 2 && s.boards.includes("沪市主板") && s.boards.includes("深市主板")
      ? "沪深主板"
      : s.boards.join("、")
const color = (name: string) =>
  ["var(--brand)", "var(--cyan)", "var(--purple)", "var(--good)", "var(--gold)", "var(--rose)"][
    categories.indexOf(name)
  ]

function Library({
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

function Histogram({ data, field }: { data: Profile; field: Feature }) {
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

function HistoryCheck({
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

function Ranking({
  data,
  assets,
  inspect,
  focus,
  tab,
  change,
  model,
}: {
  data: Profile
  assets: Assets
  inspect: (s: string, f: Feature) => void
  focus: Feature
  tab: boolean
  change: (t: boolean) => void
  model: Selector
}) {
  const [query, search] = useState("")
  const q = query.trim().toUpperCase()
  const list = q
    ? [...assets]
        .filter(
          ([k, a]) =>
            a.kind === "stock" &&
            listedOn(a, data.signal) &&
            (!a.previous || data.signal < a.previous.until === (k === a.previous.symbol)) &&
            (k.includes(q) || a.name.toUpperCase().includes(q)),
        )
        .slice(0, 8)
    : []
  const financial = fundamental(focus)
  function stock(symbol: string) {
    const content = (
      <>
        {name(assets, symbol)} <small>{symbol}</small>
      </>
    )
    return financial ? (
      <button
        className="fl-stock"
        onClick={() => inspect(symbol, focus)}
        title={"核对 " + symbol + " " + label(focus)}
      >
        {content}
      </button>
    ) : (
      <span>{content}</span>
    )
  }
  return (
    <section className="card fl-ranking">
      <div className="fl-flex">
        <div className="fl-tabs">
          <button aria-pressed={!tab} onClick={() => change(false)}>
            单项排名
          </button>
          <button aria-pressed={tab} onClick={() => change(true)}>
            组合预览
          </button>
        </div>
        {financial && (
          <div className="fl-search">
            <Search />
            <input
              aria-label="按股票查财报"
              placeholder="股票代码或名称"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {query && (
              <IconButton title="清空股票" onClick={() => search("")}>
                <X />
              </IconButton>
            )}
          </div>
        )}
      </div>
      {q && financial ? (
        <div className="fl-matches">
          {list.map(([k, a]) => (
            <button key={k} onClick={() => inspect(k, focus)}>
              {a.name}
              <small>{k}</small>
              <FileSearch />
            </button>
          ))}
          {!list.length && <p className="eq-empty">所选日没有匹配的在市股票</p>}
          <small>按所选日在市名单匹配，包含未通过条件的股票。</small>
        </div>
      ) : (
        <>
          <p className="fl-subnote">
            {tab
              ? "按当期综合分模拟首次建仓，未应用原仓缓冲、成交与费用约束。"
              : "基础池中原值可算的前十名。其余条件可能将高排名股票排除。"}
            {financial ? " 点击名称查财报。" : ""}
          </p>
          <div className="fl-scroll">
            {tab ? (
              <table className="fl-table">
                <thead>
                  <tr>
                    <th>排名</th>
                    <th>股票</th>
                    <th>综合分</th>
                    {model.factors.map((f) => (
                      <th key={f.field} title={features[f.field][5]}>
                        {label(f.field)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.leaders
                    .filter((a) => a.selected)
                    .map((a) => (
                      <tr key={a.symbol}>
                        <td>{a.rank}</td>
                        <td>{stock(a.symbol)}</td>
                        <td>
                          <b>{number(a.score)}</b>
                        </td>
                        {model.factors.map((f) => (
                          <td key={f.field}>
                            {fundamental(f.field) ? (
                              <button onClick={() => inspect(a.symbol, f.field)}>
                                {figure(f.field, a.values[f.field])}
                              </button>
                            ) : (
                              figure(f.field, a.values[f.field])
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            ) : (
              <table className="fl-table">
                <thead>
                  <tr>
                    <th>排名</th>
                    <th>股票</th>
                    <th>{label(focus)}</th>
                    <th>综合筛选</th>
                  </tr>
                </thead>
                <tbody>
                  {data.candidates.map((a, i) => (
                    <tr key={a.symbol}>
                      <td>{i + 1}</td>
                      <td>{stock(a.symbol)}</td>
                      <td>{figure(focus, a.value)}</td>
                      <td>
                        <span className={a.selected ? "fl-pick" : a.qualified ? "" : "fl-muted"}>
                          {a.selected ? "入选" : a.qualified ? "合格" : "未通过"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!(tab ? data.leaders : data.candidates).length && (
              <p className="eq-empty">没有符合要求的候选股。</p>
            )}
          </div>
        </>
      )}
    </section>
  )
}

function Draft({
  study: s,
  profile: p,
  edit,
  choose,
  bound,
  templates,
  pool,
  invalid,
  run,
  busy,
  dirty,
  reset,
  ready,
}: {
  study: Study
  profile?: Profile
  edit: (v: Partial<Selector>) => void
  choose: (k: Feature) => void
  bound: (k: Feature) => void
  templates: () => void
  pool: () => void
  invalid: string
  run: () => void
  busy: boolean
  dirty: boolean
  reset: () => void
  ready: boolean
}) {
  const sel = s.selector!,
    weights = sel.factors.reduce((sum, f) => sum + (+f.weight || 0), 0)
  const after =
    p &&
    p.screen.base -
      (p.screen.excluded.unpublished ?? 0) -
      (p.screen.excluded.stale ?? 0) -
      (p.screen.excluded.incomplete ?? 0) -
      (p.screen.excluded.invalid ?? 0)
  const remove = (b: Bound) => edit({ bounds: sel.bounds?.filter((x) => x.field !== b.field) })
  return (
    <section className="card fl-draft" id="fl-rules">
      <div className="fl-title">
        <h2>筛选与评分</h2>
        <Button tone="link" onClick={templates} disabled={!ready}>
          <Layers />
          套用因子
        </Button>
      </div>
      <div className="fl-rules">
        <div className="fl-plan">
          <b title={s.name}>{s.name}</b>
          <small>
            {frequencies[s.frequency]} · 选股 {pct(left(s), 0)} · {s.fixed.length} 项固定持仓
          </small>
        </div>
        <button className="fl-pool" onClick={pool}>
          <ListFilter />
          <span>{summary(sel)}</span>
          <b>{p ? count(p.screen.base) + " 只" : "—"}</b>
          <ChevronRight />
        </button>
        <div className="fl-flex">
          <h3>筛选条件</h3>
          <small>同时满足</small>
        </div>
        {!sel.bounds?.length ? (
          <p className="fl-note">从因子详情设置门槛，仅筛选的指标不计分。</p>
        ) : (
          sel.bounds.map((b) => (
            <div key={b.field} className="fl-bound">
              <button onClick={() => bound(b.field)}>
                <span>{label(b.field)}</span>
                <b>{labelBound(b)}</b>
              </button>
              <IconButton title={"移除" + label(b.field) + "条件"} onClick={() => remove(b)}>
                <X />
              </IconButton>
            </div>
          ))
        )}
        <div className="fl-flex">
          <h3>因子评分</h3>
          <small>按权重归一</small>
          <Button
            tone="link"
            onClick={() => edit({ factors: sel.factors.map((f) => ({ ...f, weight: 1 })) })}
          >
            等权
          </Button>
        </div>
        <div className="fl-stack">
          {sel.factors.map((f) => (
            <span
              key={f.field}
              title={label(f.field) + " · " + pct((+f.weight / weights) * 100, 1)}
              style={{
                background: color(family(f.field)),
                width: (weights > 0 ? (+f.weight / weights) * 100 : 0) + "%",
              }}
            />
          ))}
        </div>
        <div className="fl-factors">
          {sel.factors.map((f, i) => {
            const update = (v: Partial<typeof f>) =>
              edit({ factors: sel.factors.map((t, j) => (j === i ? { ...t, ...v } : t)) })
            const k = f.field,
              high = f.direction === "high"
            return (
              <div className="fl-weight" key={k}>
                <button onClick={() => choose(k)} title={label(k)}>
                  <i style={{ background: color(family(k)) }} />
                  {label(k)}
                </button>
                <button
                  aria-label={label(k) + (high ? " 高值优先" : " 低值优先")}
                  className="eq-dir"
                  onClick={() => update({ direction: high ? "low" : "high" })}
                >
                  {high ? <ArrowUp /> : <ArrowDown />}
                  {high ? "高" : "低"}
                </button>
                <Numeric
                  min={0.01}
                  max={100}
                  label={label(k) + " 权重"}
                  value={f.weight}
                  change={(weight) => update({ weight })}
                />
                <IconButton
                  title={"删除" + label(k)}
                  disabled={sel.factors.length === 1}
                  onClick={() => edit({ factors: sel.factors.filter((t) => t.field !== k) })}
                >
                  <X />
                </IconButton>
              </div>
            )
          })}
        </div>
        {p && (
          <details className="fl-funnel" open>
            <summary>
              筛选过程 <b>{count(p.screen.eligible)} 只合格</b>
            </summary>
            {(
              [
                ["在市", p.screen.pool],
                ["基础池", p.screen.base],
                ["数据完整", after!],
                ...(p.screen.constraints ?? []).map((c) => [label(c.field), c.remaining]),
              ] as [string, number][]
            ).map(([key, n]) => (
              <div key={key}>
                <span title={key}>{key}</span>
                <i>
                  <i style={{ width: Math.min(100, (n / Math.max(1, p.screen.pool)) * 100) + "%" }} />
                </i>
                <b>{count(n)}</b>
              </div>
            ))}
            <small>
              建仓预览 {p.screen.selected} / {sel.count} 只 · 空位保留现金
            </small>
          </details>
        )}
        <Neutral s={sel} change={edit} info={p?.screen.industry} />
        <details className="fl-more">
          <summary>
            <SlidersHorizontal />
            持股与报告期限
          </summary>
          <label>
            持股只数
            <Numeric
              label="策略持股只数"
              value={sel.count}
              min={1}
              max={30}
              integer
              change={(v) => edit({ count: v ? Number(v) : NaN })}
            />
          </label>
          <label>
            报告期末距信号日
            <select
              aria-label="报告期限"
              value={sel.max_report_days ?? 240}
              onChange={(e) => edit({ max_report_days: +e.target.value })}
            >
              {[...new Set([90, 120, 180, 240, 365, sel.max_report_days ?? 240])]
                .sort((a, b) => a - b)
                .map((v) => (
                  <option key={v} value={v}>
                    ≤ {v} 天
                  </option>
                ))}
            </select>
          </label>
          <label>
            仅用日历可核对的财报
            <input
              type="checkbox"
              checked={!!sel.require_calendar}
              onChange={(e) => edit({ require_calendar: e.target.checked })}
            />
          </label>
          <small>
            {sel.require_calendar
              ? "所有参与计算的报告期都须能查到实际披露日，覆盖率可能下降。"
              : "披露日历未覆盖时采用上游公告日。"}{" "}
            报告过期或所需字段缺失时不计分。
          </small>
        </details>
      </div>
      <div className="fl-run">
        {invalid && <ErrorLine error={invalid} />}
        <div>
          <IconButton title="恢复方案" disabled={!dirty || busy} onClick={reset}>
            <RotateCcw />
          </IconButton>
          <Button tone="solid" onClick={run} disabled={busy || !!invalid}>
            {busy ? "正在计算" : "运行组合回测"}
            <ArrowRight />
          </Button>
        </div>
      </div>
    </section>
  )
}

export function FactorStudio(props: Props) {
  const {
    study: s,
    assets,
    edition,
    edit,
    back,
    run,
    start,
    invalid,
    busy,
    sync,
    running,
    dirty,
    reset,
  } = props
  const dates = edition.calendar ?? [],
    fin = edition.financial,
    sel = s.selector
  const [field, focus] = useState<Feature>(
    start ?? sel?.factors.find((f) => fundamental(f.field))?.field ?? (fin ? "pe_ttm" : "momentum60"),
  )
  const initial = dates[dates.findIndex((d) => d >= s.start) - 1]
  const pane = useInspector({
    id: "factor",
    label: "筛选与评分",
    main: 646,
    min: 294,
    max: 460,
    initial: 324,
    breakpoint: 1110,
  })
  const [date, setDate] = useState(() => todayOrBefore(dates, s.end) ?? edition.last)
  const [expanded, expand] = useState(false)
  const [view, tab] = useState<"profile" | "ic" | "blend">("profile")
  const [rule, bound] = useState<Feature>(),
    [presetsOpen, templates] = useState(false),
    [pool, show] = useState(false)
  const [check, explain] = useState<{ symbol: string; field: Feature }>()
  const [chosen, preview] = useState(false),
    [isOpen, library] = useState(false)
  const [response, set] = useState<{ key: string; data?: Profile; error?: string }>()
  const idx = dates.indexOf(date)
  const factors = sel?.factors ?? []
  const selected = factors.find((f) => f.field === field)
  const filter = sel?.bounds?.find((b) => b.field === field)
  const [override, direction] = useState<"high" | "low">()
  const dir = selected?.direction ?? override ?? features[field][1]
  const request = JSON.stringify({
    study: s,
    fingerprint: edition.fingerprint,
    signal: date,
    field,
    direction: dir,
  })
  const data = response?.key === request ? response.data : undefined
  const error = response?.key === request ? response.error : ""
  useEffect(() => {
    if (!sel || invalid || idx < 0) return
    let active = true
    const timer = window.setTimeout(() => {
      void api<Profile>(root + "/profile", JSON.parse(request))
        .then((data) => {
          if (active) set({ key: request, data })
        })
        .catch((e) => {
          if (active) set({ key: request, error: err(e) })
        })
    }, 100)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [request, invalid, idx, sel])
  function select(k: Feature) {
    focus(k)
    direction(undefined)
    library(false)
    if (window.innerWidth <= 1110) document.getElementById("fl-panel")?.scrollIntoView({ block: "start" })
  }
  const change = (v: Partial<Selector>) => {
    if (!sel) return
    if (!pane.open && pane.available) pane.show(true)
    edit({ ...s, selector: { ...sel, ...v } })
  }
  const inspect = (symbol: string, field: Feature) => explain({ symbol, field })
  const testDay = (d: string) => {
    setDate(d)
    tab("profile")
  }
  const modify = (v: "low" | "high") => {
    if (selected) change({ factors: factors.map((f) => (f === selected ? { ...f, direction: v } : f)) })
    direction(v)
  }
  if (!sel) {
    const m = presets(edition)[0].selector!,
      n = 100 - Number(s.reserve_pct)
    return (
      <section className="card eq-setup">
        <Gauge />
        <h2>当前方案只含固定持仓</h2>
        <p>为股票选股预留一半的可投资资金，保留原固定标的的相对比例。保存前可随时恢复。</p>
        <Button
          disabled={n <= 0}
          tone="solid"
          onClick={() => edit({ ...s, selector: m, fixed: fit(s.fixed, n / 2) })}
        >
          在草稿中开启多因子选股
        </Button>
        <Button onClick={back}>返回固定配比</Button>
      </section>
    )
  }
  const basis = features[field][6],
    long = features[field][2],
    quant = data?.distribution
  const unavailable = fundamental(field) && (!fin || fin.through < date)
  const size = data?.screen.base
  const age = sel.max_report_days ?? 240
  const locked = !!invalid || !!error
  const remove = () => change({ bounds: sel.bounds?.filter((b) => b.field !== rule) })
  return (
    <div className="fl-page">
      <div className="fl-toolbar">
        <Button className="fl-mobile-catalog" onClick={() => library(true)}>
          <ListFilter />
          因子库
        </Button>
        <div className="fl-day">
          <span>信号日</span>
          <IconButton
            title="前一交易日"
            disabled={idx <= 0 || date <= edition.first}
            onClick={() => setDate(dates[idx - 1])}
          >
            <ChevronLeft />
          </IconButton>
          <input
            aria-label="研究信号日"
            type="date"
            min={edition.first}
            max={edition.last}
            value={date}
            onChange={(e) => {
              const day = e.target.value
              if (day >= edition.first && day <= edition.last) setDate(todayOrBefore(dates, day) ?? date)
            }}
          />
          <IconButton
            title="后一交易日"
            disabled={idx < 0 || idx === dates.length - 1}
            onClick={() => setDate(dates[idx + 1])}
          >
            <ChevronRight />
          </IconButton>
          <button
            className="fl-link"
            title="回测首次调仓的信号日"
            disabled={!initial || date === initial}
            onClick={() => testDay(initial)}
          >
            首次信号
          </button>
          <button className="fl-link" disabled={date === edition.last} onClick={() => setDate(edition.last)}>
            最新
          </button>
        </div>
        <button
          className="fl-jump"
          onClick={() => document.getElementById("fl-rules")?.scrollIntoView({ block: "start" })}
        >
          <SlidersHorizontal />
          筛选与评分
        </button>
        <button className="fl-source" onClick={props.data}>
          <Database />
          {fin ? "财报至 " + fin.latest + " · " + fin.periods + " 季" : "准备历史财报"}
          <ChevronRight />
        </button>
        <small>
          {date > s.end
            ? "晚于回测结束日，仅预览该日截面"
            : sel.require_calendar
              ? "仅用日历核验财报"
              : "公告次交易日起可用"}{" "}
          · 数据截止所选收盘
        </small>
        <Button tone="link" onClick={back}>
          <ArrowLeft />
          回到策略
        </Button>
        {pane.toggle}
      </div>
      <div className="fl-grid" {...pane.layout}>
        <Library field={field} select={select} data={data} ready={!!fin} model={sel} />
        <div className="fl-center" id="fl-panel">
          <section className="card fl-detail">
            <div className="fl-intro">
              <div className="fl-title">
                <h2>{label(field)}</h2>
                <span className="fl-chip">{family(field)}</span>
                <span className="fl-term">{basis}</span>
                <button
                  className="fl-direction"
                  onClick={() => modify(dir === "high" ? "low" : "high")}
                  title={selected ? "切换当前策略评分方向" : "切换研究方向"}
                >
                  {dir === "high" ? <ArrowUp /> : <ArrowDown />}
                  {dir === "high" ? "高值" : "低值"}优先
                </button>
              </div>
              <div className="fl-formula">{features[field][5]}</div>
              <p>{long}</p>
              <div className="fl-actions">
                <Button
                  tone={selected ? "soft" : ""}
                  disabled={
                    !!unavailable ||
                    (!selected && factors.length >= 8) ||
                    (!!selected && factors.length === 1)
                  }
                  onClick={() =>
                    change({
                      factors: selected
                        ? factors.filter((f) => f !== selected)
                        : [...factors, { ...factor(field), direction: dir }],
                    })
                  }
                >
                  {selected ? <Check /> : <Plus />}
                  {selected ? "已加入评分" : factors.length >= 8 ? "评分已满" : "加入评分"}
                </Button>
                <Button
                  disabled={!!unavailable || (!filter && (sel.bounds?.length ?? 0) >= 8)}
                  onClick={() => bound(field)}
                >
                  <Filter />
                  {filter ? labelBound(filter) : "设为条件"}
                </Button>
                <Button tone="link" disabled={!data || locked} onClick={() => expand(true)}>
                  查看全池
                  <ChevronRight />
                </Button>
              </div>
            </div>
            <div className="fl-tabs" aria-label="因子研究内容">
              <button aria-pressed={view === "profile"} onClick={() => tab("profile")}>
                截面分布
              </button>
              <button aria-pressed={view === "ic"} onClick={() => tab("ic")}>
                历史检验
              </button>
              <button aria-pressed={view === "blend"} onClick={() => tab("blend")}>
                组合贡献
              </button>
            </div>
            {unavailable ? (
              <div className="fl-install">
                <Database />
                <h3>{fin ? "财报未覆盖研究日期" : "接入按公告日记录的历史财报"}</h3>
                <p>
                  {fin
                    ? "请更新历史财报或选择更早日期。"
                    : "首次下载公开历史快照及分期报表，需约 1.8 GB 临时空间，支持停止和续传。完成后可离线使用。"}
                </p>
                <Button tone="solid" disabled={running} onClick={sync}>
                  {running ? "同步中" : fin ? "更新历史财报" : "同步历史财报"}
                </Button>
              </div>
            ) : locked ? (
              <div className="fl-install">
                <ErrorLine error={invalid || error} />
                <Button onClick={back}>调整策略参数</Button>
              </div>
            ) : view === "ic" ? (
              <HistoryCheck
                key={field}
                study={s}
                field={field}
                signal={date}
                direction={dir}
                fingerprint={edition.fingerprint}
                go={testDay}
              />
            ) : !data || !quant ? (
              <div role="status" className="eq-loading">
                <LoaderCircle className="spin" />
                读取截面…
              </div>
            ) : view === "profile" ? (
              <>
                <div className="fl-stats">
                  <div>
                    <small>有效覆盖</small>
                    <b>{size ? pct((quant.valid / size) * 100, 1) : "—"}</b>
                  </div>
                  <div>
                    <small>有效 / 缺失</small>
                    <b>
                      {count(quant.valid)} <small>/ {count(data.screen.base - quant.valid)}</small>
                    </b>
                  </div>
                  <div>
                    <small>池内中位</small>
                    <b>{figure(field, quant.quantiles[4])}</b>
                  </div>
                  <div>
                    <small>入选中位</small>
                    <b>{figure(field, data.median)}</b>
                  </div>
                </div>
                <Histogram data={data} field={field} key={field + date} />
              </>
            ) : (
              <div className="fl-exposures">
                <h3>入选股票的平均评分贡献</h3>
                <small>建仓预览 {data.screen.selected} 只 · 固定持仓与现金不参与评分</small>
                {data.exposure.map((e) => (
                  <button key={e.field} onClick={() => select(e.field)}>
                    <span>
                      {label(e.field)}
                      <small>权重 {pct(e.weight, 1)}</small>
                    </span>
                    <i>
                      <i style={{ width: (e.points ?? 0) + "%", background: color(family(e.field)) }} />
                    </i>
                    <b>{number(e.points)} 分</b>
                  </button>
                ))}
                <h3>与{label(field)}的秩相关</h3>
                <small>按筛选前各对共同有效样本计算，使用原值方向。较高绝对值提示可能重复计分。</small>
                {Object.entries(data.correlations).map(([k, x]) => (
                  <button key={k} onClick={() => select(k as Feature)}>
                    <span>{label(k as Feature)}</span>
                    <i>
                      <i
                        style={{
                          width: Math.abs(x ?? 0) * 100 + "%",
                          background: (x ?? 0) < 0 ? "var(--cyan)" : "var(--line)",
                        }}
                      />
                    </i>
                    <b>{number(x, 3)}</b>
                  </button>
                ))}
              </div>
            )}
          </section>
          {data && data.available && !locked && (
            <Ranking
              data={data}
              assets={assets}
              focus={field}
              inspect={inspect}
              tab={chosen}
              change={preview}
              model={sel}
            />
          )}
        </div>
        {pane.divider}
        <Draft
          study={s}
          profile={data}
          edit={change}
          choose={select}
          bound={bound}
          templates={() => templates(true)}
          pool={() => show(true)}
          invalid={invalid}
          run={run}
          busy={busy}
          dirty={dirty}
          reset={reset}
          ready={!!fin}
        />
      </div>
      {expanded && (
        <FullScreen
          preview
          snapshot={{ study: s, result: { fingerprint: edition.fingerprint } }}
          cycle={{ signal: date, prior: [] }}
          catalog={props.catalog}
          assets={assets}
          close={() => expand(false)}
        />
      )}
      {isOpen && (
        <Modal title="选择研究因子" onDismiss={() => library(false)}>
          <Library field={field} select={select} data={data} ready={!!fin} model={sel} />
        </Modal>
      )}
      {rule && (
        <Condition
          field={rule}
          prior={sel.bounds?.find((b) => b.field === rule)}
          remove={() => {
            remove()
            bound(undefined)
          }}
          apply={(b) => {
            change({ bounds: replaceBound(sel, b) })
            bound(undefined)
            preview(true)
          }}
          close={() => bound(undefined)}
        />
      )}
      {pool && (
        <Pool
          s={sel}
          budget={(+s.capital * left(s)) / 100 / sel.count}
          close={() => show(false)}
          change={(v) => {
            change(v)
            show(false)
          }}
        />
      )}
      {presetsOpen && (
        <Modal
          title="套用因子组合"
          subtitle="仅替换草稿中的评分因子和条件，保留股票池、固定持仓、资金及交易参数。"
          onDismiss={() => templates(false)}
        >
          <div className="fl-recipes">
            {recipes.map((r) => (
              <button
                key={r.name}
                onClick={() => {
                  change({ factors: r.factors, bounds: r.bounds })
                  select(r.factors[0].field)
                  templates(false)
                  preview(true)
                }}
              >
                <b>
                  {r.name}
                  <ChevronRight />
                </b>
                <span>{r.details}</span>
                <small>{r.factors.map((f) => label(f.field) + " " + f.weight + "%").join(" · ")}</small>
                <small>门槛　{r.bounds.map((b) => label(b.field) + " " + labelBound(b)).join(" · ")}</small>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {check && (
        <Evidence
          {...check}
          title={name(assets, check.symbol)}
          signal={date}
          maxAge={age}
          requireCalendar={sel.require_calendar}
          fingerprint={edition.fingerprint}
          close={() => explain(undefined)}
        />
      )}
    </div>
  )
}
