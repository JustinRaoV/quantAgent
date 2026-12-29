import { appendWeight } from "../weights"
import { DocumentList, JoinOptions, useSaveShortcut } from "./Library"
import { appKit } from "../desktop"
import { useInspector } from "../Inspector"
import { FileDesk, StudyFiles, type FileRequest } from "./StudyFile"
import type { StudyLaunch } from "../optimize/model"
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  ArrowDownToLine,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Database,
  FileInput,
  Gauge,
  Layers,
  LineChart,
  LoaderCircle,
  Plus,
  RotateCcw,
  Save,
  SlidersHorizontal,
  Trash2,
  Wallet,
  Waypoints,
} from "lucide-react"
import { api, err, HistoryRange, money, type Config, type Query, type ETFExperiment } from "../data"
import { Button, ErrorLine, Field, Header, Hint, Modal, useDesk, useNarrow } from "../ui"
import { Editor } from "./Editor"
import { Compare, checkComparison, comparisonLabel, passive } from "./Compare"
import { Results } from "./Results"
import {
  descriptions,
  distribute,
  fromMonthly,
  initial,
  label,
  modes,
  required,
  ruleText,
  template,
  unique,
  validate,
  type Inventory,
  type Mode,
  type Part,
  type Result,
  type Saved,
  type Snapshot,
  type Source,
  type Study,
} from "./model"
import "./lab.css"
import "./desktop.css"

const Equities = lazy(() => import("../equity/Workspace"))

interface Draft {
  study: Study
  base: Study
  id?: string
  version?: number
  sample: boolean
  snapshot?: Snapshot
  other?: Snapshot
  error?: string
  available?: { start: string; end: string }
}
type Popup = "select" | "new" | "add" | "save" | "delete" | "compare" | "controls" | "combine" | "import"
const icons = {
  hold: Wallet,
  rebalance: RotateCcw,
  ma: LineChart,
  momentum: Waypoints,
  band: Gauge,
  buy_only: ArrowDownToLine,
}
const draft = (study: Study, saved?: Saved, sample = false): Draft => ({
  study,
  sample,
  base: study,
  id: saved?.id,
  version: saved?.version,
})
const defaultDraft = (inv: Inventory, today: string, multi: boolean) => {
  const last = sessionStorage.getItem(multi ? "qa-open-combo" : "qa-open-strategy")
  const items = inv.studies.filter((x) => x.study.parts.length > 1 === multi)
  const saved = items.find((x) => x.id === last) ?? items[0]
  return draft(saved?.study ?? initial(today, multi), saved, !saved)
}
function missingFor(study: Study, inv: Inventory) {
  return required(study).filter((s) => !inv.series.some((t) => t.symbol === s))
}
function changed(a: Study, b: Study) {
  return JSON.stringify(a) !== JSON.stringify(b)
}
function revised(snapshot: Snapshot, inv: Inventory) {
  return snapshot.result.sources.some(
    (t) => !inv.series.some((s) => s.symbol === t.symbol && s.fingerprint === t.fingerprint),
  )
}
function describe(study: Study) {
  return (
    (study.parts.length > 1 ? study.parts.length + " 条子策略" : ruleText(study.parts[0])) +
    " · " +
    money(study.capital, "CNY", 0)
  )
}
function singleChoice(s: Study): Part {
  return { ...s.parts[0], name: s.name }
}
function nextWith(p: Part, s: Study) {
  const next = {
    ...p,
    name: unique(
      p.name,
      s.parts.map((a) => a.name),
    ),
  }
  return { ...s, parts: appendWeight(s.parts, next) }
}
// Updating a study already inside a portfolio must not add a second
// allocation for the same rule. Only the new draft is changed.
function includesStrategy(portfolio: Study, source: Study) {
  return portfolio.parts.some((row) => row.name === source.name)
}
function updatePortfolio(portfolio: Study, source: Study, savedNames: string[]): Study {
  const part = singleChoice(source)
  const replace = includesStrategy(portfolio, source)
  return {
    ...portfolio,
    name: unique(portfolio.name + (replace ? " · 副本" : " + " + part.name), savedNames),
    parts: replace
      ? portfolio.parts.map((row) => (row.name === part.name ? { ...part, weight: row.weight } : row))
      : appendWeight(portfolio.parts, part),
  }
}
const options = (Object.keys(modes) as Mode[]).map(template)
function Choices({
  saved,
  choose,
  allowCombo = false,
  templates = true,
  current,
}: {
  saved: Saved[]
  choose: (study: Study, saved?: Saved) => void
  allowCombo?: boolean
  templates?: boolean
  current?: string
}) {
  const { data } = useDesk()
  return (
    <div className="stack tight">
      {saved.length > 0 && (
        <>
          <h3>本机保存</h3>
          <div className="picker-list">
            {saved.map((item) => (
              <button type="button" key={item.id} onClick={() => choose(item.study, item)}>
                <span>
                  <b>{item.study.name}</b>
                  <small>{describe(item.study)}</small>
                </span>
                {current === item.id ? <Check /> : <ChevronRight />}
              </button>
            ))}
          </div>
        </>
      )}
      {templates && (
        <>
          <h3 className="choice-subtitle">内置示例</h3>
          <div className="template-list">
            {allowCombo && (
              <button type="button" onClick={() => choose(initial(data.today, true))}>
                <Layers />
                <span>
                  <b>核心与轮动</b>
                  <small>70% 四资产等权，30% 动量轮动，独立管理现金。</small>
                </span>
                <ChevronRight />
              </button>
            )}
            {options.map((p) => {
              const Icon = icons[p.mode]
              return (
                <button type="button" key={p.mode} onClick={() => choose(initial(data.today, false, p.mode))}>
                  <Icon />
                  <span>
                    <b>{modes[p.mode]}</b>
                    <small>{descriptions[p.mode]}</small>
                  </span>
                  <ChevronRight />
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
function ComboPicker({ saved, create }: { saved: Saved[]; create: (parts: Part[]) => void }) {
  const parts = [...saved.map((x) => singleChoice(x.study)), ...options]
  const [selected, setSelected] = useState<number[]>([])
  const [filter, setFilter] = useState("")
  const make = () => {
    const items: Part[] = []
    for (const i of selected) {
      const p = parts[i]
      items.push({
        ...p,
        name: unique(
          p.name,
          items.map((x) => x.name),
        ),
      })
    }
    create(distribute(items))
  }
  return (
    <>
      {saved.length > 2 && (
        <input
          type="search"
          placeholder="查找已保存策略、规则或代码"
          aria-label="筛选子策略"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="combo-picker">
        {parts.map((p, i) => {
          const checked = selected.includes(i)
          const desc = [p.name, ruleText(p), ...p.targets.map((t) => t.symbol)]
          if (!desc.join("").toLowerCase().includes(filter.toLowerCase().trim())) return null
          return (
            <label key={i} className={checked ? "chosen" : ""}>
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && selected.length >= 8}
                onChange={(e) =>
                  setSelected(e.target.checked ? [...selected, i] : selected.filter((j) => i !== j))
                }
              />
              <span>
                <b>{p.name}</b>
                <small>
                  {ruleText(p)} · {p.targets.length} 只 ETF
                </small>
              </span>
              <small>{i < saved.length ? "已保存" : "内置"}</small>
            </label>
          )
        })}
      </div>
      <div className="modal-footer">
        <span className="small">已选 {selected.length} / 8</span>
        <Button tone="solid" disabled={selected.length < 2} onClick={make}>
          创建等权组合
        </Button>
      </div>
    </>
  )
}

function Starter({
  study,
  sources,
  run,
  missing,
  busy,
  disabled,
}: {
  study: Study
  sources: Source[]
  run: () => void
  missing: string[]
  busy: boolean
  disabled: boolean
}) {
  const symbols = required(study)
  return (
    <section className="card starter">
      <div className="starter-art">
        <ChartNoAxesCombined />
      </div>
      <h2>{missing.length ? "准备历史行情" : "开始历史回测"}</h2>
      <p>
        {study.start} — {study.end} · {money(study.capital, "CNY", 0)}
      </p>
      <div className="starter-pool">
        {symbols.map((s) => (
          <div key={s}>
            <span>{label(s, sources)}</span>
            <small>{s}</small>
            {missing.includes(s) ? <small>待获取</small> : <Check />}
          </div>
        ))}
      </div>
      <Button tone="solid" busy={busy} disabled={disabled} onClick={run}>
        {missing.length ? (
          <>
            <Database />
            获取公开行情并回测
          </>
        ) : (
          "运行回测"
        )}
      </Button>
      <small>
        {missing.length
          ? "联网查询基金目录、公开日线和分红。只发送证券代码。"
          : "使用本机已缓存行情，无需连接账户。"}
      </small>
    </section>
  )
}

type View = {
  multi: boolean
  visible: boolean
  fromMarket?: boolean
  direct?: boolean
  revisit?: ETFExperiment
  switcher?: ReactNode
}
export function Lab({
  multi,
  visible,
  revisit,
  fromMarket,
  direct,
  costs,
  seed,
  joining,
  launch,
}: Omit<View, "revisit"> & {
  revisit?: Query["experiment"]
  seed?: string[]
  costs?: { etf_fee_bps: string; etf_min_fee: string }
  joining?: import("../equity/model").Study
  launch?: StudyLaunch
}) {
  const [inv, setInv] = useState<Inventory>()
  const { navigate } = useDesk()
  const [file, fileRequest] = useState<FileRequest>()
  useEffect(() => {
    if (!visible) fileRequest(undefined)
  }, [visible])
  const [preference, prefer] = useState<string | null>(
    () => new URLSearchParams(location.search).get("engine") || sessionStorage.getItem("qa-lab-mode"),
  )
  const [opened, show] = useState(false)
  const imported =
    seed || joining ? "stocks" : revisit ? ("parts" in revisit.study ? "etf" : "stocks") : undefined
  const factorMode = (imported ?? preference) === "factors"
  const optimization = (imported ?? preference) === "optimize"
  const factors = !multi && factorMode
  const mixed =
    optimization ||
    factorMode ||
    (imported ?? preference) === "stocks" ||
    (!(imported ?? preference) && !!inv?.equity_ready && !inv.series.length && !inv.studies.length)
  useEffect(() => {
    if (visible && imported) choose(imported)
  }, [imported, visible])
  useEffect(() => {
    if (mixed) show(true)
  }, [mixed])
  function choose(value: string) {
    prefer(value)
    sessionStorage.setItem("qa-lab-mode", value)
    const url = new URL(location.href)
    url.searchParams.set("engine", value)
    history.replaceState(history.state, "", url)
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    if (launch) choose("optimize")
  }, [launch])
  const switcher = (
    <div className="segments engine-switch" role="group" aria-label="回测类型">
      <button aria-pressed={!mixed} onClick={() => choose("etf")}>
        ETF 规则
      </button>
      <button aria-pressed={mixed && !factors && (!optimization || multi)} onClick={() => choose("stocks")}>
        股票与 ETF
      </button>
      {!multi && (
        <button aria-pressed={factors} onClick={() => choose("factors")}>
          因子研究
        </button>
      )}
      {!multi && (
        <button aria-pressed={optimization} onClick={() => choose("optimize")}>
          策略优化
        </button>
      )}
    </div>
  )
  const [error, setError] = useState("")
  const [checked, check] = useState<Query["experiment"]>()
  const incoming = direct && fromMarket ? revisit : undefined
  const reading = useRef(0)
  const commit = (value: Inventory) => {
    reading.current++
    setInv(value)
  }
  useEffect(() => {
    function refresh() {
      const request = ++reading.current
      void api<Inventory>("lab")
        .then((s) => {
          if (request === reading.current) {
            setInv(s)
            check(incoming)
            setError("")
          }
        })
        .catch((e) => {
          if (request === reading.current) setError(err(e))
        })
    }
    if (!visible) return
    refresh()
    window.addEventListener("focus", refresh)
    return () => {
      reading.current++
      window.removeEventListener("focus", refresh)
    }
  }, [visible, incoming])
  if (!inv)
    return (
      <div className="lab-loading">
        <h1>{multi ? "策略组合" : "策略工作台"}</h1>
        {error ? (
          <>
            <ErrorLine error={error} />
            <Button onClick={() => location.reload()}>重新加载</Button>
          </>
        ) : (
          <LoaderCircle className="spin" aria-label="正在读取策略" />
        )}
      </div>
    )
  return (
    <FileDesk.Provider
      value={{
        request: file,
        set: fileRequest,
        move: (v) => {
          const multi = v.target === "portfolio" || v.target === "basket"
          navigate(multi ? "策略组合" : "策略工作台")
          choose(v.target === "mixed" || v.target === "basket" ? "stocks" : "etf")
          fileRequest(v)
        },
        mixedReady: !!inv.equity_ready,
      }}
    >
      {(opened || mixed) && (
        <div
          hidden={!mixed}
          className={multi || (!factors && !optimization) ? "simulation-frame" : undefined}
        >
          <Suspense fallback={<LoaderCircle className="spin" aria-label="加载股票与 ETF" />}>
            <Equities
              launch={launch}
              research={factors}
              optimizing={optimization && !multi}
              changeMode={choose}
              visible={visible && mixed}
              multi={multi}
              seed={seed}
              costs={costs}
              direct={direct}
              inbound={joining}
              basketReview={
                revisit && "sleeves" in revisit.study
                  ? { study: revisit.study, fingerprints: revisit.fingerprints }
                  : undefined
              }
              revisit={
                revisit && "fixed" in revisit.study
                  ? { study: revisit.study, fingerprints: revisit.fingerprints }
                  : undefined
              }
              switcher={switcher}
            />
          </Suspense>
        </div>
      )}
      <div hidden={mixed} className="simulation-frame">
        <Workspace
          fromMarket={fromMarket}
          direct={direct}
          pending={!!incoming && checked !== incoming && !error}
          multi={multi}
          visible={visible && !mixed}
          switcher={switcher}
          revisit={
            revisit && "parts" in revisit.study
              ? { study: revisit.study, fingerprints: revisit.fingerprints }
              : undefined
          }
          inv={inv}
          onInventory={commit}
        />
      </div>
    </FileDesk.Provider>
  )
}

function Workspace({
  switcher,
  multi,
  visible,
  revisit,
  fromMarket,
  direct,
  pending,
  inv,
  onInventory,
}: View & {
  pending: boolean
  inv: Inventory
  onInventory: (s: Inventory) => void
}) {
  const { data, navigate, notify, close: dismissRevisit } = useDesk()
  const today = data.today
  const pane = useInspector({
    id: "rules",
    label: "规则参数",
    main: 510,
    min: 314,
    max: 490,
    initial: 350,
    breakpoint: 950,
  })
  const [single, setSingle] = useState(() => defaultDraft(inv, today, false))
  const [portfolio, setPortfolio] = useState(() => defaultDraft(inv, today, true))
  const current = multi ? portfolio : single
  const set = multi ? setPortfolio : setSingle
  const { id, study: s, snapshot, other } = current
  const dirty = changed(current.base, s) || (!id && !current.sample)
  const obsolete = id && inv.studies.find((x) => x.id === id)?.version !== current.version
  const edited = [single, portfolio].some((a) => changed(a.base, a.study) || (!a.id && !a.sample))
  useEffect(() => {
    if (!edited) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [edited])
  const sample = current.sample && !dirty
  const stale =
    !!snapshot &&
    (changed(snapshot.study, s) ||
      revised(snapshot, inv) ||
      !!current.error ||
      (!!other && revised(other, inv)))
  const [modal, setModal] = useState<Popup | null>(null)
  const [confirm, setConfirm] = useState<{ title: string; action: () => void } | null>(null)
  const [failure, setFailure] = useState("")
  const [progress, setProgress] = useState("")
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setModal(null)
    setConfirm(null)
    setFailure("")
  }, [visible, multi])
  const gate = useRef(false)
  const picked = useRef({ single: false, combo: false })
  const filtered = useMemo(
    () => inv.studies.filter((item) => item.study.parts.length > 1 === multi),
    [inv.studies, multi],
  )
  const singles = inv.studies.filter((item) => item.study.parts.length === 1)
  const portfolioDirty = changed(portfolio.study, portfolio.base) || (!portfolio.id && !portfolio.sample)
  const destinations = [
    ...(portfolioDirty ? [{ id: "draft", study: portfolio.study, draft: true }] : []),
    ...inv.studies.filter((t) => !portfolioDirty || t.id !== portfolio.id),
  ].filter((t) => t.study.parts.length > 1 && (t.study.parts.length < 8 || includesStrategy(t.study, s)))
  const missing = missingFor(s, inv)
  const issue = validate(s, today)
  const item = multi ? "组合" : "策略"
  const small = useNarrow(950)
  const phone = useNarrow(620)
  const singlePane = small && (appKit || !phone) && !!snapshot
  const [editorFor, showEditor] = useState("")
  const viewingRules = singlePane && editorFor === item
  useEffect(() => {
    if (!small) showEditor("")
  }, [small])
  const close = () => {
    if (!gate.current) {
      setModal(null)
      setConfirm(null)
      setFailure("")
    }
  }
  const open = (what: Popup) => {
    setFailure("")
    setModal(what)
  }
  const patch = (v: Partial<Draft>) => set((prev) => ({ ...prev, ...v }))
  function guard(needed: boolean, action: () => void) {
    if (needed) setConfirm({ title: "放弃当前未保存的修改？", action })
    else action()
  }
  async function work(action: () => Promise<void>, target?: typeof set) {
    if (gate.current) return
    gate.current = true
    setBusy(true)
    setProgress("")
    setFailure("")
    try {
      await action()
    } catch (e) {
      if (target)
        target((d) => ({ ...d, error: err(e), available: e instanceof HistoryRange ? e.dates : undefined }))
      else setFailure(err(e))
    } finally {
      gate.current = false
      setBusy(false)
      setProgress("")
    }
  }
  async function sync(symbols: string[]) {
    const updated = new Map(inv.series.map((t) => [t.symbol, t]))
    const failures: string[] = []
    let count = 0
    for (let i = 0; i < symbols.length; i += 2) {
      const pair = symbols.slice(i, i + 2)
      setProgress("获取行情 " + (count + 1) + " / " + symbols.length)
      await Promise.all(
        pair.map(async (symbol) => {
          try {
            updated.set(symbol, await api<Source>("lab/history", { symbol }))
          } catch (e) {
            failures.push(symbol + " · " + err(e))
          } finally {
            count++
          }
        }),
      )
    }
    onInventory({
      ...inv,
      series: [...updated.values()],
      invalid: inv.invalid.filter((k) => !updated.has(k)),
    })
    if (failures.length) throw new Error(failures.join("。"))
  }
  async function run(study: Study, refresh = false, target = set, expected?: Record<string, string>) {
    if (validate(study, today)) return
    await work(async () => {
      target((d) => ({ ...d, error: "", available: undefined }))
      const fetch = refresh ? required(study) : missingFor(study, inv)
      if (fetch.length && expected) throw new Error("本机缺少当时的行情，已保留参数，请自行获取行情后重算。")
      if (fetch.length) await sync(fetch)
      setProgress("计算中")
      const result = await api<Result>("lab/backtest", study)
      if (expected && result.sources.some((t) => t.fingerprint !== expected[t.symbol])) {
        onInventory(await api<Inventory>("lab"))
        throw new Error("行情已变更，未复用旧结果。请核实数据后重新回测。")
      }
      target((d) => ({ ...d, snapshot: { study, result }, other: undefined, error: "" }))
    }, target)
  }
  useEffect(() => {
    const type = multi ? "combo" : "single"
    if (!visible || busy || revisit || picked.current[type]) return
    picked.current[type] = true
    if (!missing.length && !issue && !snapshot) void run(s)
  }, [visible, multi, revisit, busy, snapshot, missing.length, issue, s])
  function load(next: Draft) {
    guard(dirty, () => activate(next))
  }
  function activate(next: Draft) {
    showEditor("")
    setConfirm(null)
    setModal(null)
    set(next)
    if (!missingFor(next.study, inv).length) void run(next.study)
    window.scrollTo(0, 0)
  }
  function edit(study: Study) {
    if (!id && current.sample && !multi) {
      const p = study.parts[0]
      const name =
        p.mode === "rebalance" && JSON.stringify(p.targets) === JSON.stringify(template("rebalance").targets)
          ? "四资产等权"
          : modes[p.mode]
      if (p.name !== name) study = { ...study, name, parts: [{ ...p, name }] }
    }
    patch({ study, error: "", available: undefined })
  }
  function compare(study: Study) {
    if (!snapshot || stale) return
    const config = { ...snapshot.study, parts: study.parts, name: study.name }
    const needed = missingFor(config, inv)
    const go = () =>
      void work(async () => {
        setConfirm(null)
        if (needed.length) await sync(needed)
        const res = await api<Result>("lab/backtest", config)
        checkComparison(snapshot.result, res)
        patch({ other: { study: config, result: res } })
        setModal(null)
      })
    if (needed.length)
      setConfirm({ title: "对比需要联网获取 " + needed.join("、") + " 的公开行情，继续吗？", action: go })
    else go()
  }
  function add(study: Study) {
    const p = singleChoice(study)
    edit(nextWith(p, s))
    setModal(null)
  }
  function combine(study: Study, append = false) {
    const a = singleChoice(s),
      b = singleChoice(study)
    const combined = append
      ? updatePortfolio(
          study,
          s,
          inv.studies.map((t) => t.study.name),
        )
      : {
          ...s,
          name: unique(
            (a.name + " + " + b.name).slice(0, 60),
            inv.studies.map((t) => t.study.name),
          ),
          parts: distribute([a, { ...b, name: unique(b.name, [a.name]) }]),
        }
    guard(portfolioDirty && (!append || study !== portfolio.study), () => {
      setConfirm(null)
      setModal(null)
      setPortfolio(draft(combined))
      picked.current.combo = true
      navigate("策略组合")
      if (!missingFor(combined, inv).length && !validate(combined, today))
        void run(combined, false, setPortfolio)
    })
  }
  function newCombo(parts: Part[]) {
    load(
      draft({
        ...initial(today, true),
        name: unique(
          "新策略组合",
          filtered.map((f) => f.study.name),
        ),
        parts,
      }),
    )
  }
  function importPlan(plan: Config) {
    try {
      load(draft(fromMonthly(plan, today)))
    } catch (e) {
      setFailure(err(e))
    }
  }
  function save(name: string, copy: boolean) {
    void work(async () => {
      const next = {
        ...s,
        name: name.trim(),
        parts: multi ? s.parts : [{ ...s.parts[0], name: name.trim() }],
      }
      const recalc = !!snapshot && !stale && !multi && s.parts[0].name !== next.name
      const replay = recalc ? await api<Result>("lab/backtest", next) : null
      const overwrite = id && !copy
      const result = await api<Saved>(
        overwrite ? "lab/studies/" + id + "?version=" + current.version : "lab/studies",
        next,
        overwrite ? "PUT" : "POST",
      )
      onInventory({ ...inv, studies: [result, ...inv.studies.filter((t) => t.id !== result.id)] })
      set({
        ...current,
        ...draft(next, result),
        snapshot: replay
          ? { study: next, result: replay }
          : snapshot && !changed(snapshot.study, s) && (multi || s.parts[0].name === next.name)
            ? { ...snapshot, study: next }
            : snapshot,
      })
      setModal(null)
      notify("已保存「" + result.study.name + "」")
    })
  }
  function remove() {
    void work(async () => {
      await api("lab/studies/" + id + "?version=" + current.version, {}, "DELETE")
      const updated = { ...inv, studies: inv.studies.filter((t) => t.id !== id) }
      onInventory(updated)
      set(defaultDraft(updated, today, multi))
      picked.current[multi ? "combo" : "single"] = false
      setModal(null)
      notify("已删除本机" + item)
    })
  }
  const pinned =
    revisit &&
    required(revisit.study).every(
      (symbol) =>
        !!revisit.fingerprints[symbol] &&
        inv.series.some((t) => t.symbol === symbol && t.fingerprint === revisit.fingerprints[symbol]),
    )
  // Only a deliberate Run from the market reader may skip the second
  // confirmation. Nothing can be fetched by a fingerprint-pinned run.
  function accept(incoming: ETFExperiment) {
    if (gate.current) return
    picked.current[multi ? "combo" : "single"] = true
    dismissRevisit()
    set(draft(incoming.study))
    if (pinned) void run(incoming.study, false, set, incoming.fingerprints)
  }
  const auto = !!(
    visible &&
    !multi &&
    direct &&
    fromMarket &&
    revisit &&
    !dirty &&
    !validate(revisit.study, today) &&
    pinned
  )
  useEffect(() => {
    if (auto && !pending && !busy && revisit) accept(revisit)
  }, [auto, pending, busy, revisit])
  useEffect(() => {
    if (visible && id && !obsolete) sessionStorage.setItem(multi ? "qa-open-combo" : "qa-open-strategy", id)
  }, [id, multi, visible, obsolete])
  const templates = useMemo(
    () => (multi ? [initial(today, true)] : options.map((p) => initial(today, false, p.mode))),
    [today, multi],
  )
  useSaveShortcut(visible && !revisit, () => open("save"), busy, item + (id ?? s.name))
  if (revisit && (auto || pending))
    return (
      <div className="lab-loading" role="status">
        <LoaderCircle className="spin" />
        正在核对「{revisit.study.name}」的本机历史数据
      </div>
    )
  const hasBond = required(s).includes("511010.SH")
  const hasGold = required(s).includes("518880.SH")
  return (
    <div
      className="lab rule-workspace"
      data-view={singlePane ? (viewingRules ? "rules" : "result") : undefined}
    >
      {appKit && visible && (
        <DocumentList
          key={item}
          title={item}
          study={s}
          record={id && current.version != null ? { id, version: current.version } : undefined}
          dirty={dirty}
          saved={filtered}
          templates={templates}
          describe={describe}
          locked={busy || !!modal || !!revisit}
          choose={(v, row) => activate(draft(v, row, !row))}
        />
      )}
      <Header
        title={multi ? "策略组合" : "策略工作台"}
        meta={
          <>
            <button
              type="button"
              className="lab-switch"
              onClick={() => open("select")}
              disabled={busy}
              title={"切换" + item}
              aria-description={"切换" + item}
            >
              <b>{s.name}</b>
              {!id && <span className="sample-label">{sample ? "示例" : "草稿"}</span>}
              {dirty && id && <i aria-label="尚未保存" title="尚未保存" />}
              <ChevronDown />
            </button>
            {switcher}
          </>
        }
      >
        {visible && (
          <StudyFiles
            target={multi ? "portfolio" : "etf"}
            current={s}
            dirty={dirty}
            locked={busy || !!revisit || !!modal}
            apply={(study) => {
              picked.current[multi ? "combo" : "single"] = true
              set(draft(study))
              showEditor("")
              setFailure("")
              notify("已载入新的" + item + "草稿，请核对参数")
            }}
          />
        )}
        {!multi && data.strategies.some((t) => !t.archived) && (
          <Button
            className="rule-import"
            tone="quiet"
            aria-label="导入调仓方案"
            title="导入调仓方案"
            disabled={busy}
            onClick={() => open("import")}
          >
            <FileInput />
            <span>导入调仓方案</span>
          </Button>
        )}
        <Button disabled={busy} onClick={() => open("new")}>
          <Plus />
          新建{item}
        </Button>
        <Button tone="soft" disabled={busy} onClick={() => open("save")} aria-keyshortcuts="Meta+s Control+s">
          <Save />
          保存{item}
        </Button>
        <Button
          className="show-editor"
          tone="solid"
          data-inspector={singlePane ? "rules" : undefined}
          aria-controls="lab-editor"
          aria-expanded={singlePane ? viewingRules : undefined}
          onClick={() => {
            if (!singlePane) return document.getElementById("lab-editor")?.scrollIntoView({ block: "start" })
            showEditor(viewingRules ? "" : item)
            window.scrollTo(0, 0)
          }}
        >
          <SlidersHorizontal />
          {viewingRules ? "查看结果" : "调参数"}
        </Button>
        {snapshot && pane.toggle}
      </Header>
      {obsolete && (
        <Hint kind="warn">
          其他页面已修改或删除此{item}，请从左上角切换到最新版本，或将当前参数另存为新方案。
        </Hint>
      )}
      {inv.invalid.length > 0 && (
        <Hint kind="warn">以下缓存未通过校验，使用时需要重新获取。{inv.invalid.join(" · ")}</Hint>
      )}
      <div className="lab-grid" {...(snapshot ? pane.layout : {})}>
        <div className="lab-primary">
          {current.error && (
            <div className="stack tight" role="status">
              <ErrorLine error={current.error} />
              {current.available && (
                <Button
                  tone="soft"
                  disabled={busy}
                  onClick={() => {
                    const next = { ...s, ...current.available }
                    edit(next)
                    void run(next)
                  }}
                >
                  按可用区间回测 · {current.available.start} 至 {current.available.end}
                </Button>
              )}
            </div>
          )}
          {snapshot ? (
            <Results
              key={snapshot.result.start + "-" + snapshot.result.end + "-" + snapshot.result.stats.ending}
              snapshot={snapshot}
              stale={stale}
              busy={busy}
              other={other}
              compare={() => open("compare")}
              controls={() => open("controls")}
              remove={() => patch({ other: undefined })}
              combine={() => open("combine")}
            />
          ) : busy && !missing.length ? (
            <section className="card starter">
              <LoaderCircle className="spin" />
              <b>正在计算历史表现</b>
            </section>
          ) : (
            <Starter
              study={s}
              sources={inv.series}
              missing={missing}
              busy={busy}
              disabled={!!issue}
              run={() => void run(s)}
            />
          )}
        </div>
        {snapshot && pane.divider}
        <div className="lab-side">
          <Editor
            key={id ?? current.base.name}
            study={s}
            sources={inv.series}
            update={edit}
            busy={busy}
            progress={progress}
            error={issue}
            run={(refresh) =>
              void run(s, refresh).then(() => {
                if (singlePane) {
                  showEditor("")
                  window.scrollTo(0, 0)
                } else if (window.matchMedia("(max-width: 950px)").matches) {
                  requestAnimationFrame(() =>
                    document.querySelector(".lab-primary")?.scrollIntoView({ block: "start" }),
                  )
                }
              })
            }
            add={() => open("add")}
            missing={missing}
            notice={
              hasBond || hasGold
                ? [
                    hasBond && "511010 跟踪人民币国债，与美国国债的风险敞口不同。",
                    hasGold && "518880 为场内黄金 ETF，和京东积存金分开计算。",
                  ]
                    .filter(Boolean)
                    .join("")
                : undefined
            }
          />
        </div>
      </div>
      {revisit && (
        <Modal
          title={fromMarket ? "用所选标的回测" : "打开回测参数"}
          subtitle={
            fromMarket
              ? "创建独立策略草稿，在本机用共同覆盖区间回测。"
              : "使用报告中的规则和参数创建一份独立草稿。"
          }
          onDismiss={dismissRevisit}
        >
          <div className="stack">
            <div>
              <h3>{revisit.study.name}</h3>
              <p>
                {describe(revisit.study)} · {revisit.study.start} 至 {revisit.study.end}
              </p>
            </div>
            {fromMarket ? (
              <>
                <p>
                  {revisit.study.parts[0].targets.map((t) => t.symbol + " " + t.weight + "%").join(" · ")}
                </p>
                <Hint kind={pinned ? "info" : "warn"}>
                  {pinned
                    ? "按上方实际区间和权重回测，计入佣金和滑点。可在策略工作台修改。"
                    : "行情发生变化，只导入参数，请重新核对后回测。"}
                </Hint>
              </>
            ) : pinned ? (
              <Hint>行情指纹与报告一致，打开后在本机重新计算。</Hint>
            ) : (
              <Hint kind="warn">
                本机行情与当时不同或不完整。仅导入参数，请核对数据后自行回测。原报告保持不变。
              </Hint>
            )}
            {dirty && <p className="warning-text">继续会替换当前{item}中尚未保存的修改。</p>}
            <div className="modal-footer">
              <Button onClick={dismissRevisit}>取消</Button>
              <Button tone="solid" disabled={busy} onClick={() => accept(revisit)}>
                打开为草稿
              </Button>
            </div>
          </div>
        </Modal>
      )}
      {modal && (
        <Modal
          key={modal}
          wide={modal === "controls"}
          title={
            confirm
              ? "请确认"
              : {
                  select: "切换" + item,
                  new: "新建" + item,
                  add: "选择子策略",
                  save: "保存" + item,
                  delete: "删除" + item,
                  compare: "对比策略",
                  controls: comparisonLabel(multi),
                  combine: "加入策略组合",
                  import: "导入调仓方案",
                }[modal]
          }
          onDismiss={close}
          subtitle={
            confirm
              ? undefined
              : (
                  {
                    select: "打开后可调整参数并重新回测。",
                    new: multi
                      ? "选 2 至 8 条策略。创建后可以调整每条策略的资金占比和参数。"
                      : "从基础规则创建，标的、频率与权重均可修改。",
                    add:
                      "新策略分配约 " + (100 / (s.parts.length + 1)).toFixed(2) + "%，原有策略按比例缩放。",
                    combine: "选择与「" + s.name + "」搭配的策略。两条策略各占 50%，可再调整。",
                    compare: "按当前资金、日期、基准和费用回测。内置示例各有自己的标的池。",
                    controls:
                      (multi ? "同一本金" : "相同标的") +
                      " · " +
                      snapshot?.result.start +
                      " 至 " +
                      snapshot?.result.end,
                    import: "仅读取目标、代码与计划规模。回测按月初模拟，费用可自行设置。",
                  } as Partial<Record<Popup, string>>
                )[modal]
          }
        >
          <div className="stack">
            {confirm ? (
              <>
                <p>{confirm.title}</p>
                <div className="modal-footer">
                  <Button onClick={() => setConfirm(null)}>返回</Button>
                  <Button tone="solid" onClick={confirm.action}>
                    确认
                  </Button>
                </div>
              </>
            ) : modal === "controls" && snapshot ? (
              <Compare
                snapshot={snapshot}
                stale={stale}
                select={(other) => {
                  patch({ other })
                  close()
                }}
                back={() => open("compare")}
              />
            ) : modal === "new" && multi ? (
              <ComboPicker saved={singles} create={newCombo} />
            ) : modal === "import" ? (
              <div className="picker-list">
                {data.strategies
                  .filter((t) => !t.archived)
                  .map((c) => (
                    <button key={c.id} onClick={() => importPlan(c)}>
                      <span>
                        <b>{c.name}</b>
                        <small>{c.targets.map((t) => t.label).join(" · ")}</small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
              </div>
            ) : modal === "save" ? (
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault()
                  const submit = (e.nativeEvent as SubmitEvent).submitter
                  save(
                    String(new FormData(e.currentTarget).get("name")),
                    submit?.getAttribute("value") === "copy",
                  )
                }}
              >
                <Field label={item + "名称"}>
                  <input
                    name="name"
                    data-select-name
                    maxLength={60}
                    defaultValue={
                      id
                        ? s.name
                        : unique(
                            s.name,
                            filtered.map((t) => t.study.name),
                          )
                    }
                    required
                  />
                </Field>
                <small>
                  {multi
                    ? "保存每条子策略的参数副本。原策略后续的修改不会改变这个组合。"
                    : "保存规则、标的和回测设置。重开时按本机行情重新计算。"}
                </small>
                <ErrorLine error={issue} />
                <div className="modal-footer">
                  {id && (
                    <>
                      <Button
                        tone="quiet"
                        className="delete-study"
                        disabled={!!obsolete}
                        onClick={() => open("delete")}
                      >
                        <Trash2 />
                        删除
                      </Button>
                      <Button type="submit" value="copy" disabled={busy || !!issue}>
                        <Copy />
                        另存为
                      </Button>
                    </>
                  )}
                  <Button tone="solid" type="submit" busy={busy} disabled={!!issue || !!obsolete}>
                    <Save />
                    {id ? "保存修改" : "确认保存"}
                  </Button>
                </div>
              </form>
            ) : modal === "delete" ? (
              <>
                <p>永久删除「{s.name}」及其本机参数。此操作不会改动已保存的其他组合和账本。</p>
                <div className="modal-footer">
                  <Button onClick={close}>取消</Button>
                  <Button tone="danger" busy={busy} onClick={remove}>
                    确认删除
                  </Button>
                </div>
              </>
            ) : modal === "select" && multi ? (
              <>
                <Choices
                  saved={filtered}
                  current={id}
                  choose={(s, saved) => load(draft(s, saved))}
                  templates={false}
                />
                <Button onClick={() => load(draft(initial(today, true), undefined, true))}>
                  <Layers />
                  核心与轮动 · 内置示例
                </Button>
              </>
            ) : (
              <>
                {modal === "combine" && (
                  <JoinOptions
                    items={destinations}
                    describe={(t) =>
                      includesStrategy(t, s)
                        ? "替换同名策略，保留资金比例"
                        : t.parts.length +
                          " 条子策略 · 新策略约 " +
                          (100 / (t.parts.length + 1)).toFixed(2) +
                          "%"
                    }
                    choose={(t) => combine(t, true)}
                  />
                )}
                {modal === "compare" && !busy && (
                  <div className="row wrapline">
                    <Button tone="soft" disabled={stale} onClick={() => open("controls")}>
                      <ChartNoAxesCombined />
                      {comparisonLabel(multi)}
                    </Button>
                    {s.parts.some((p) => p.mode !== "hold") && (
                      <Button disabled={stale} onClick={() => compare(passive(s))}>
                        <Wallet />
                        {passive(s).name}
                      </Button>
                    )}
                  </div>
                )}
                {busy ? (
                  <div className="row">
                    <LoaderCircle className="spin" />
                    {progress || "计算中"}
                  </div>
                ) : (
                  <Choices
                    current={id}
                    saved={
                      modal === "compare"
                        ? inv.studies
                        : modal === "new" && !multi
                          ? []
                          : modal === "combine"
                            ? singles.filter((a) => a.id !== id)
                            : singles
                    }
                    allowCombo={modal === "compare"}
                    choose={(study, saved) => {
                      if (modal === "compare") compare(study)
                      else if (modal === "add") add(study)
                      else if (modal === "combine") combine(study)
                      else load(draft(study, saved, !saved))
                    }}
                  />
                )}
              </>
            )}
            <ErrorLine error={failure} />
          </div>
        </Modal>
      )}
    </div>
  )
}
