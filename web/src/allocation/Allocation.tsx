import { readSequence } from "../core/reads"
import { useInspector } from "../Inspector"
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { Selector, simpleChoices } from "./Selector"
import { Cadence } from "./Cadence"
import type { CadenceLaunch } from "./cadenceData"
import { initialSelection } from "../optimize/model"
import { Brief, hasBrief } from "./Brief"
import { Tradeoff } from "./Tradeoff"
import { Sensitivity } from "./Sensitivity"
import {
  ArrowRight,
  ArrowRightLeft,
  BookOpen,
  CalendarRange,
  Database,
  Download,
  Layers3,
  History as ClockHistory,
  LoaderCircle,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react"
import { api, err } from "../core/http"
import { fmt, pct } from "../core/format"
import { ActionGroup, Button, ErrorLine, IconButton, Modal, useDesk } from "../ui"
import { Detach } from "../DetachedChart"
import { Performance } from "./Chart"
import { Exposure } from "./Exposure"
import { Accounting, Matrix, MonthGrid, QuickCompare, Stocks, Table } from "./Compare"
import { Evidence, Method } from "./Evidence"
import { Export, ConfirmWatch, Watches, useOpenStudy } from "./Actions"
import {
  type Recipe,
  anchor,
  reportControl,
  cycles,
  describe,
  groups,
  isBasket,
  label,
  periods,
  root,
  spans,
  windowStudy,
  yuan,
  type AllocationData,
  type Freq,
  type Job,
  type Recorded,
  type Replay,
  type Span,
} from "./model"
import { Topics } from "../Topics"
import { endStudy, startStudy, useTopic } from "../studyRoute"
import "./allocation.css"

const LongHistory = lazy(() => import("./history/Local"))
const Customize = lazy(() => import("./Customize"))
const choices = [
  "方案对比",
  "研究结论",
  "风险收益",
  "调仓周期",
  "选股检验",
  "持仓归因",
  "样本外验证",
  "起投与成交",
  "前瞻观察",
] as const
type Tab = (typeof choices)[number]
type Popup = "method" | "export" | "watch" | "refresh"
type Props = { visible: boolean; ordinary?: boolean; professional?: () => void; launch?: CadenceLaunch }

export default function Allocation({ visible, ordinary, professional, launch }: Props) {
  const { navigate, notify, reviewStudy } = useDesk()
  const activeTopic = useTopic()
  const [study, remember] = useState<{ topic: NonNullable<typeof activeTopic>; initial: string[] }>()
  // Keep local weights and charts intact while a quick lookup covers the study.
  useLayoutEffect(() => {
    if (visible && activeTopic) remember({ topic: activeTopic, initial: window.history.state?.initial ?? [] })
    else if (visible) remember(undefined)
  }, [visible, activeTopic])
  const history = (pair: string[] = []) => startStudy(undefined, pair)
  const [d, receive] = useState<AllocationData>()
  const [quick, compareCadence] = useState(!!launch)
  useLayoutEffect(() => {
    if (launch) compareCadence(true)
  }, [launch])
  const [job, update] = useState<Job>({ running: false })
  const [error, fail] = useState("")
  const [request, busy] = useState(false)
  const [reads] = useState(readSequence)
  const load = useCallback(async () => {
    const current = reads.begin()
    try {
      const next = await api<AllocationData>(root)
      if (current()) {
        receive(next)
        update(next.job)
        fail("")
      }
    } catch (e) {
      if (current()) fail(err(e))
    }
  }, [reads])
  const viewingHistory = !!activeTopic
  useEffect(() => {
    if (visible && !viewingHistory) void load()
    return reads.invalidate
  }, [visible, viewingHistory, load, reads])
  useEffect(() => {
    if (!visible || ordinary || !job.running) return
    let active = true
    const polling = window.setInterval(async () => {
      try {
        const next = await api<Job>(root + "/status")
        if (!active) return
        update(next)
        if (!next.running) {
          active = false
          void load()
          if (!next.error && !next.cancelled) notify("研究已完成")
        }
      } catch (e) {
        if (active) fail(err(e))
      }
    }, 1500)
    return () => {
      active = false
      clearInterval(polling)
    }
  }, [job.running, visible, ordinary, load, notify])
  async function compute() {
    if (request || !d?.market) return
    busy(true)
    fail("")
    try {
      update(
        await api<Job>(
          root,
          job.running ? {} : { fingerprint: d.market.fingerprint },
          job.running ? "DELETE" : "POST",
        ),
      )
    } catch (e) {
      fail(err(e))
    } finally {
      busy(false)
    }
  }
  const ongoing = job.slot === "allocation" && job.running
  const needed = !!d && (!d.market || !d.market.financial || d.market.last < d.windows.full[1])
  return (
    <div className={"aa" + (ordinary ? " aa-ordinary" : "")}>
      {study && (
        <Suspense
          fallback={
            <div className="aa-empty" role="status">
              正在打开长周期研究…
            </div>
          }
        >
          <LongHistory topic={study.topic} initial={study.initial} simple={ordinary} back={endStudy} />
        </Suspense>
      )}
      <div hidden={!!study}>
        {error && (
          <div className="aa-notice">
            <ErrorLine error={error} />
            <Button tone="link" onClick={load}>
              重试
            </Button>
          </div>
        )}
        {!d && !error && (
          <div className="aa-empty">
            <LoaderCircle className="spin" />
            正在读取配置研究…
          </div>
        )}
        {d?.error && (
          <div className="aa-notice" role="alert">
            {d.error}
          </div>
        )}
        {!ordinary && job.slot === "cycles" && job.running && (
          <div className="aa-notice" role="status">
            <LoaderCircle className="spin" />
            长周期研究 · {job.phase}
          </div>
        )}
        {!ordinary && job.slot === "allocation" && job.error && <ErrorLine error={job.error} />}
        {!ordinary && ongoing && (
          <div className="aa-notice" role="status">
            <LoaderCircle className="spin" />
            {job.phase} · {job.progress}%<progress value={job.progress} max={100} />
            <Button tone="link" busy={request} onClick={compute}>
              取消计算
            </Button>
          </div>
        )}
        {d?.report && (
          <div hidden={quick}>
            <Dashboard
              data={d as Recorded}
              visible={visible && !quick}
              ordinary={ordinary}
              professional={professional}
              refresh={compute}
              historical={history}
              compareCadence={() => {
                compareCadence(true)
                window.scrollTo(0, 0)
              }}
              disabled={job.running || needed || request}
            />
          </div>
        )}
        {d && (!d.report || quick) && (
          <div className="cadence-start">
            <div className="aa-header">
              <h1>{ordinary ? "组合对比" : "资产配置"}</h1>
              <div className="aa-utilities">
                {d.report && <Button onClick={() => compareCadence(false)}>返回完整研究</Button>}
                <button className="aa-history" onClick={() => history([])}>
                  <ClockHistory aria-hidden />
                  长周期研究
                </button>
              </div>
            </div>
            <Cadence
              key={launch?.visit}
              launch={launch}
              visible={visible && !viewingHistory}
              ordinary={ordinary}
              professional={professional}
            />
            {!d.report && !ordinary && (
              <section className="cadence-advanced card">
                <Database aria-hidden />
                <div>
                  <h2>{needed ? "完整配置研究" : "准备好比较 115 个方案"}</h2>
                  <p>
                    四等份、全天候、永久组合、风险平价、ETF 轮动与股票增强。
                    {needed
                      ? "在策略优化中同步沪深历史库和按公告日整理的财报后，即可比较 115 个方案。"
                      : "已具备历史库和财报。"}
                  </p>
                </div>
                {needed ? (
                  <Button onClick={() => reviewStudy({ selection: initialSelection, split: "holdout" })}>
                    前往策略工作台 <ArrowRight aria-hidden />
                  </Button>
                ) : (
                  <Button tone="solid" busy={ongoing || request} disabled={job.running} onClick={compute}>
                    运行配置研究
                  </Button>
                )}
                {d.market && <Button onClick={() => navigate("策略组合")}>打开策略组合</Button>}
              </section>
            )}
          </div>
        )}
      </div>
    </div>
  )
}

type DashProps = Props & {
  historical: (pair: string[]) => void
  compareCadence: () => void
  data: Recorded
  refresh: () => void
  disabled: boolean
}
function savedPair(data: Recorded, key: string) {
  const [id, other, span, freq, tab, filter, source] = sessionStorage.getItem(key)?.split("|") ?? []
  if (id === other || ![id, other].every((k) => Object.hasOwn(data.report.rows, k))) return
  if (!periods.includes(span as Span)) return
  const cycle = data.report.rows[id].frequency
  return {
    id,
    other,
    span: span as Span,
    freq: cycles.includes(freq as Freq)
      ? (freq as Freq)
      : cycle && cycle !== "once"
        ? cycle
        : ("monthly" as const),
    tab: choices.includes(tab as Tab) ? (tab as Tab) : ("方案对比" as const),
    filter: Object.hasOwn(groups, filter) ? (filter as keyof typeof groups) : ("focus" as const),
    draft: source === "draft",
  }
}
function Dashboard({
  data,
  visible,
  ordinary,
  professional,
  refresh,
  disabled,
  historical,
  compareCadence,
}: DashProps) {
  const { notify } = useDesk()
  const inspect = useOpenStudy(data)
  const pane = useInspector({
    id: "allocation",
    label: "配置结构",
    main: 624,
    min: 268,
    max: 440,
    initial: 330,
    breakpoint: 975,
  })
  const { report } = data
  const [prior] = useState(() => savedPair(data, "qa-pair-pro"))
  const [resume] = useState(() => savedPair(data, "qa-pair-transfer") ?? prior)
  const [quick] = useState(() =>
    Array.from(
      new Set([
        ...simpleChoices,
        ...(prior ? [prior.id, prior.other] : []),
        ...(resume ? [resume.id, resume.other] : []),
      ]),
    ),
  )
  const [span, setSpan] = useState<Span>(resume?.span ?? "full")
  const [freq, setFreq] = useState<Freq>(resume?.freq ?? "monthly")
  const [id, setId] = useState(resume?.id ?? anchor)
  const [other, setOther] = useState(resume?.other ?? "weather.monthly")
  const [tab, setTab] = useState<Tab>(resume?.tab ?? "方案对比")
  const [filter, setFilter] = useState<keyof typeof groups | "focus">(resume?.filter ?? "focus")
  const [popup, open] = useState<Popup>()
  const [editor, edit] = useState(false)
  const [mixed, combine] = useState<Recipe>()
  const [watch, reveal] = useState<Replay>()
  const [edition, reset] = useState(0)
  useEffect(() => {
    if (ordinary || !visible) return
    if (tab === "研究结论" && !hasBrief(report)) setTab("方案对比")
    const source = editor || watch ? "draft" : ""
    sessionStorage.setItem("qa-pair-pro", [id, other, span, freq, tab, filter, source].join("|"))
  }, [id, other, span, freq, tab, filter, ordinary, visible, report, editor, watch])
  // The professional editor remains mounted while hidden. Move only the comparison,
  // never its unsaved draft, into or out of the read-only view.
  useLayoutEffect(() => {
    if (!visible || ordinary) return
    const incoming = savedPair(data, "qa-pair-transfer")
    if (!incoming) return
    sessionStorage.removeItem("qa-pair-transfer")
    setId(incoming.id)
    setOther(incoming.other)
    setSpan(incoming.span)
    setFreq(incoming.freq)
    setFilter(report.rows[incoming.id].group)
    setTab("方案对比")
    if (editor || watch) notify("已同步对比方案。返回配置研究即可查看，当前的参数仍保留。")
  }, [visible, ordinary, editor, watch, data, report.rows, notify])
  function transfer(a: string, b: string, period: Span) {
    if (ordinary) sessionStorage.setItem("qa-pair-transfer", [a, b, period].join("|"))
  }
  const top = useRef<HTMLDivElement>(null)
  const grid = useRef<HTMLDivElement>(null)
  const [revision, renew] = useState(0)
  const row = report.rows[id],
    ref = report.rows[other],
    result = row[span],
    benchmark = ref[span]
  const dates = report.calendar[span]
  const study = windowStudy(data.templates[id], ...data.windows[span])
  const scroll = (node: HTMLDivElement | null) =>
    node?.scrollIntoView({
      block: "start",
      behavior: window.matchMedia("(prefers-reduced-motion:reduce)").matches ? "instant" : "smooth",
    })
  function jump(t: Tab) {
    setTab(t)
    requestAnimationFrame(() => scroll(grid.current))
  }
  function choose(key: string) {
    if (other === key) setOther(id)
    setId(key)
    transfer(key, key === other ? id : other, span)
    const r = report.rows[key]
    if (r.frequency && r.frequency !== "once") setFreq(r.frequency)
    scroll(top.current)
  }
  function compare(key: string) {
    if (id === key) {
      setId(other)
      if (ref.frequency && ref.frequency !== "once") setFreq(ref.frequency)
    }
    setOther(key)
    transfer(key === id ? other : id, key, span)
    scroll(top.current)
  }
  function frequency(f: Freq) {
    setFreq(f)
    if (tab === "选股检验" && row.group !== "stock") return
    const next = row.family + "." + f
    if (report.rows[next]) {
      if (other === next) setOther(id)
      setId(next)
    }
  }
  function customize(pair = false) {
    const second = data.templates[other]
    if (pair && !isBasket(study) && !isBasket(second)) {
      combine({
        name: "双策略组合",
        start: study.start,
        end: study.end,
        capital: study.capital,
        benchmark: null,
        sleeves: [
          { study, weight: 50 },
          { study: { ...second, start: study.start, end: study.end }, weight: 50 },
        ],
      })
    } else combine(undefined)
    reset((x) => x + 1)
    edit(true)
    reveal(undefined)
    window.scrollTo(0, 0)
  }
  const props = { data, id, other, span, freq, choose, compare, frequency }
  const locked = () => {
    open(undefined)
    edit(false)
    setTab("前瞻观察")
    renew((v) => v + 1)
    notify("观察参数已锁定")
    requestAnimationFrame(() => scroll(grid.current))
  }
  if (editor || watch)
    return (
      <Suspense fallback={<LoaderCircle className="spin" aria-label="打开配置编辑器" />}>
        <Customize
          key={edition}
          data={data}
          initial={mixed ?? study}
          initialControl={mixed ? id : other}
          watch={watch}
          goBack={() => {
            edit(false)
            reveal(undefined)
          }}
          locked={locked}
        />
      </Suspense>
    )
  const sentence = describe(data, row)
  const mismatch = !data.current
  const title = ordinary ? "10 万元组合对比" : "资产配置"
  const range = dates[0] + " 至 " + dates.at(-1)
  const costDelta = result.ending - benchmark.ending
  return (
    <div ref={top} className="aa-dashboard">
      <div className="aa-header">
        <div>
          <h1>{title}</h1>
          <p>
            {ordinary ? "历史模拟，已扣成本" : "模拟本金 10 万元"}
            <i />
            {range}
          </p>
        </div>
        <div className="aa-utilities">
          <IconButton title="四资产调仓对比" onClick={compareCadence}>
            <CalendarRange />
          </IconButton>
          <button className="aa-history" onClick={() => historical([row.family, report.rows[other].family])}>
            <ClockHistory aria-hidden />
            长周期研究
          </button>
          {!ordinary && (
            <>
              {pane.toggle}
              <ActionGroup label="更多配置操作">
                <IconButton title="研究方法与来源" onClick={() => open("method")}>
                  <BookOpen />
                </IconButton>
                <IconButton title="导出配置研究" onClick={() => open("export")}>
                  <Download />
                </IconButton>
                <IconButton title="重算配置研究" disabled={disabled} onClick={() => open("refresh")}>
                  <RefreshCw />
                </IconButton>
              </ActionGroup>
              <Button
                tone="solid"
                disabled={!data.market}
                onClick={() => customize()}
                aria-label="自定义配置"
                title="自定义配置"
              >
                <SlidersHorizontal />
                <span>自定义配置</span>
              </Button>
            </>
          )}
        </div>
      </div>
      {mismatch && (
        <div className="aa-notice" role="status">
          当前展示原版历史结果。本机数据已变化，重算或编辑时使用新版本。
        </div>
      )}
      {ordinary && prior?.draft && (
        <p className="aa-notice" role="status">
          这里对比的是预设方案。自定义回测和前瞻观察请在专业模式中查看。
        </p>
      )}
      <div className="aa-hero" {...(!ordinary ? pane.layout : {})}>
        <Performance
          Detach={Detach}
          candidate={{
            name: row.name === ref.name ? label(row) : row.name,
            result,
            path: report.paths[id][span],
          }}
          baseline={{
            name: ref.name === row.name ? label(ref) : ref.name,
            result: benchmark,
            path: report.paths[other][span],
          }}
          dates={dates}
          ordinary={ordinary}
          controls={
            <div className="aa-top">
              <div className="aa-selectors">
                <Selector
                  data={data}
                  value={id}
                  select={choose}
                  caption="主方案"
                  span={span}
                  quick={ordinary ? quick : undefined}
                />
                <button aria-label="交换主方案和对照" title="交换主方案和对照" onClick={() => choose(other)}>
                  <ArrowRightLeft />
                </button>
                <Selector
                  data={data}
                  value={other}
                  select={compare}
                  caption="对照方案"
                  span={span}
                  quick={ordinary ? quick : undefined}
                />
              </div>
              <div className="segments aa-windows" role="group" aria-label="模拟区间">
                {periods.map((k) => (
                  <button
                    key={k}
                    aria-pressed={span === k}
                    title={spans[k] + " · " + data.windows[k].join(" 至 ")}
                    onClick={() => {
                      setSpan(k)
                      transfer(id, other, k)
                    }}
                  >
                    {k === "full"
                      ? ordinary
                        ? "全部"
                        : "全程"
                      : data.windows[k][0].slice(0, 4) + "–" + data.windows[k][1].slice(2, 4)}
                  </button>
                ))}
              </div>
            </div>
          }
        />
        {!ordinary && pane.divider}
        <Exposure
          data={data}
          result={result}
          inspect={ordinary ? undefined : () => jump("持仓归因")}
          ordinary={ordinary}
        />
      </div>
      <div className="aa-caption">
        <span>{sentence}</span>
        {!ordinary && data.market && (
          <div>
            {!isBasket(study) && !isBasket(data.templates[other]) && (
              <Button tone="link" onClick={() => customize(true)}>
                组合这两条
              </Button>
            )}
            <Button tone="link" onClick={() => inspect(study, true)}>
              <Layers3 />
              {isBasket(study) ? "打开策略组合" : "加入策略组合"}
            </Button>
            <Button tone="link" onClick={() => open("watch")}>
              锁定观察
              <ArrowRight />
            </Button>
          </div>
        )}
      </div>
      {ordinary ? (
        <div className="aa-simple-result">
          <p>
            这段时间，「{label(row)}」{costDelta === 0 ? "与" : "比"}「{label(ref)}」
            {costDelta === 0
              ? "期末金额相同"
              : "期末" + (costDelta > 0 ? "多" : "少") + yuan(Math.abs(costDelta))}
            。 两者从高点算起，最大跌幅分别为 {pct(Math.abs(result.max_drawdown))} 和{" "}
            {pct(Math.abs(benchmark.max_drawdown))}。换一个时期，结果可能改变。
          </p>
          <QuickCompare {...props} quick={quick} />
          <div className="aa-caption">
            <small>各期重新投入模拟资金，不代表真实账户收益。</small>
            <Button
              onClick={() => {
                transfer(id, other, span)
                professional?.()
              }}
            >
              在专业模式深入研究
              <ArrowRight />
            </Button>
          </div>
        </div>
      ) : (
        <>
          <section ref={grid} className="aa-detail">
            <div className="aa-detail-head">
              <Topics
                label="配置研究内容"
                className="aa-nav"
                items={choices.filter((t) => t !== "研究结论" || hasBrief(report))}
                value={tab}
                select={(t) => {
                  setTab(t)
                  if ((grid.current?.getBoundingClientRect().top ?? 0) < 0)
                    requestAnimationFrame(() => scroll(grid.current))
                }}
              />
              {tab === "方案对比" ? (
                <button className="aa-explain" onClick={() => jump("样本外验证")}>
                  {report.tests.contrasts} 组检验 · {report.tests.passed} 组通过 <ArrowRight />
                </button>
              ) : (
                <small>{label(row)}</small>
              )}
            </div>
            {tab === "方案对比" && <Table props={props} filter={filter} setFilter={setFilter} />}
            {tab === "研究结论" && hasBrief(report) && (
              <Brief
                data={data}
                detail={(t) => {
                  setFreq("monthly")
                  setSpan("full")
                  if (t === "起投与成交") {
                    setId(anchor)
                    setOther("weather.monthly")
                  }
                  jump(t)
                }}
                go={(key) => {
                  setSpan("full")
                  setId(key)
                  const n = report.rows[key].frequency
                  if (n && n !== "once") setFreq(n)
                  setOther(reportControl(key))
                  scroll(top.current)
                }}
              />
            )}
            {tab === "风险收益" && <Tradeoff {...props} />}
            {tab === "调仓周期" && <Matrix {...props} />}
            {tab === "选股检验" && <Stocks {...props} />}
            {tab === "持仓归因" && (
              <>
                <Accounting data={data} result={result} />
                <div className="aa-filters">
                  <h3>月度净收益（%）</h3>
                </div>
                <MonthGrid s={result} />
              </>
            )}
            {tab === "起投与成交" && <Sensitivity data={data} id={id} other={other} />}
            {tab === "样本外验证" && (
              <Evidence data={data} id={id} other={other} span={span} explain={() => open("method")} />
            )}
            {tab === "前瞻观察" && (
              <Watches
                key={revision}
                onLock={() => open("watch")}
                enabled={!!data.market}
                view={(v) => {
                  reveal(v)
                  window.scrollTo(0, 0)
                }}
              />
            )}
          </section>
          <div className="aa-caption">
            <span>历史模拟 · 区间曾被查看，未经未来数据验证。前后段各用 10 万元独立建仓。</span>
            <button onClick={() => open("method")}>方法与来源</button>
          </div>
        </>
      )}
      {visible && popup === "method" && <Method data={data} close={() => open(undefined)} />}
      {visible && popup === "export" && (
        <Export data={data} span={span} id={id} other={other} close={() => open(undefined)} />
      )}
      {visible && popup === "watch" && (
        <ConfirmWatch data={data} study={study} close={() => open(undefined)} done={locked} />
      )}
      {visible && popup === "refresh" && (
        <Modal title="重算全部方案？" onDismiss={() => open(undefined)}>
          <p>
            用本机最新历史库按相同规则重跑 {fmt(data.catalog.length, 0)}{" "}
            个方案，全部完成后替换展示结果。不会改动策略、前瞻观察或账本。
          </p>
          <div className="modal-footer">
            <Button onClick={() => open(undefined)}>取消</Button>
            <Button
              tone="solid"
              onClick={() => {
                open(undefined)
                refresh()
              }}
            >
              重新计算
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
