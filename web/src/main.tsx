import { useDark, setTheme } from "./theme"
import "./style.css"
import "./chartWindow.css"
import "./shell.css"
import "./desk.css"
import "./workspace.css"
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"
import { createRoot } from "react-dom/client"
import { LoaderCircle, CheckCircle2, LockKeyhole } from "lucide-react"
import { Navigation, viewIds, type SimpleView } from "./Navigation"
import type { ResearchDraft } from "./research"
import { Finder } from "./Finder"
import { isMacWindow, singleKey } from "./keys"
import { appKit, sendDesktop } from "./desktop"
import { endStudy, studyQuery, useTopic } from "./studyRoute"
import type { StudyLaunch, StudyView } from "./optimize/model"
import mark from "./mark.svg"
import { acceptSession, active, api, err, Locked, type Data, type Query } from "./data"
import { Context, pages, Button, type Page, type Panel } from "./ui"
import { Monthly, MonthPanel } from "./monthly"
import { Ledger, LedgerPanel } from "./ledger"
import { Journal, GeneralPanel } from "./journal"
import type { MarketRequest } from "./markets/Markets"

acceptSession()
const MarketHub = lazy(() => import("./screen/Hub").then((m) => ({ default: m.MarketHub })))
const Everyday = lazy(() => import("./Everyday"))
const Research = lazy(() => import("./research").then((m) => ({ default: m.Research })))
const ResearchPanel = lazy(() => import("./research").then((m) => ({ default: m.ResearchPanel })))
const References = lazy(() => import("./markets/References").then((m) => ({ default: m.References })))
const Lab = lazy(() => import("./lab/Lab").then((module) => ({ default: module.Lab })))
const Allocation = lazy(() => import("./allocation/Allocation"))
const currentPage = () =>
  pages[viewIds.indexOf(new URLSearchParams(location.search).get("view") || "markets")] ?? pages[0]
const defaultMode = () => {
  const view = new URLSearchParams(location.search).get("view")
  return view === "overview" || view === "compare"
    ? view
    : view || localStorage.getItem("qa-desk-mode") !== "simple"
      ? null
      : localStorage.getItem("qa-simple-page") === "overview"
        ? "overview"
        : "compare"
}
// Keep an unfinished question in memory across navigation. Neither the text
// nor the one-time permission to query a provider is written to storage.
function ResearchDesk({ visible }: { visible: boolean }) {
  const draft = useState<ResearchDraft>({ question: "", symbols: [] })
  const writing = Boolean(draft[0].question.trim() || draft[0].symbols.length)
  useEffect(() => {
    if (!writing) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [writing])
  if (!visible) return null
  return (
    <Suspense fallback={<LoaderCircle className="spin" aria-label="加载投资研究" />}>
      <Research draft={draft} />
    </Suspense>
  )
}
type ReadingPosition = { top: number; section: string; initial?: string[] }
function App() {
  const [ordinary, mode] = useState<SimpleView | null>(defaultMode)
  const [launch, openLab] = useState<StudyLaunch>()
  const wasPro = useRef(ordinary === null)
  const proUrl = useRef(ordinary ? "/?view=markets" : location.pathname + location.search)
  const simple = ordinary !== null
  const [data, setData] = useState<Data | null>(null),
    [problem, setProblem] = useState(""),
    [locked, setLocked] = useState(false)
  const [sawAllocation, rememberAllocation] = useState(false)
  const [page, setPage] = useState<Page>(currentPage),
    [panel, setPanel] = useState<Panel | null>(null)
  // Only the mounted research workspaces have a reliable scroll position.
  // Bookmarks live in this window alone and never include account details.
  const positions = useRef(new Map<Page, ReadingPosition>())
  const restoreTop = useRef<number | undefined>(undefined)
  useLayoutEffect(() => {
    if (restoreTop.current !== undefined) window.scrollTo({ top: restoreTop.current, behavior: "instant" })
    restoreTop.current = undefined
  }, [page])
  const allocationShown = !simple && page === "资产配置"
  useEffect(() => {
    if (allocationShown) rememberAllocation(true)
  }, [allocationShown])
  const labShown = !simple && (page === "策略工作台" || page === "策略组合")
  const marketShown = !simple && page === "行情与估值"
  const [openedMarket, hasMarket] = useState(marketShown)
  useEffect(() => {
    if (marketShown) hasMarket(true)
  }, [marketShown])
  const [openedLab, hasLab] = useState(labShown)
  useEffect(() => {
    if (labShown) hasLab(true)
  }, [labShown])
  const [notice, setNotice] = useState(""),
    [selectedRun, setSelectedRun] = useState<string | null>(null)
  const requestId = useRef(0)
  const [request, setRequest] = useState<MarketRequest | undefined>(() => {
    const symbol = new URLSearchParams(location.search).get("symbol")
    return symbol && /^\d{6}\.(SH|SZ|BJ)$/.test(symbol) ? { symbol, screen: "etf" } : undefined
  })
  const topic = useTopic()
  const [finding, find] = useState(false)
  const [factors, selectStudy] = useState(false)
  const dark = useDark()
  function toggleTheme() {
    setTheme(dark ? "light" : "dark")
  }
  function market(symbol?: string, compare?: string[], scope?: MarketRequest["scope"]) {
    navigate("行情与估值")
    setRequest({ symbol, compare, scope })
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.altKey ||
        !data ||
        simple ||
        locked ||
        document.querySelector("dialog[open]")
      )
        return
      const shortcut = (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k"
      const key = singleKey(event)
      if (appKit && (key === "[" || key === "?")) {
        event.preventDefault()
        if (!event.repeat) {
          if (key === "[") sendDesktop({ kind: "toggle" })
          else window.dispatchEvent(new CustomEvent("qa:action", { detail: { action: "keys", value: "" } }))
        }
        return
      }
      const target =
        key === "[" ? ".rail-fold" : key === "]" ? "[data-inspector]" : key === "?" ? ".shortcut-help" : ""
      if (target) {
        const button = Array.from(document.querySelectorAll<HTMLButtonElement>(target)).find(
          (el) => el.getClientRects().length && !el.disabled,
        )
        if (!button) return
        event.preventDefault()
        if (!event.repeat) button.click()
        return
      }
      if (!(shortcut || key === "/")) return
      event.preventDefault()
      if (page === "行情与估值" && shortcut && !event.shiftKey) market()
      else find(true)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  })
  // The optional AppKit menu only navigates. It never submits forms, sends
  // research questions or grants access to a data provider.
  useEffect(() => {
    const command = (event: Event) => {
      const id: unknown = (event as CustomEvent).detail
      if (
        !data ||
        locked ||
        typeof id !== "number" ||
        !Number.isInteger(id) ||
        id < 0 ||
        id > 9 ||
        document.querySelector("dialog[open]")
      )
        return
      const target = pages[id]
      if (simple) expert(target || "行情与估值")
      else if (target) visit(target)
      if (id === 8) setPanel({ name: "settings" })
      if (id === 9) find(true)
    }
    window.addEventListener("qa:desktop", command)
    return () => window.removeEventListener("qa:desktop", command)
  })
  const selected = useRef(sessionStorage.getItem("qa-strategy") || "main")
  const refresh = useCallback(async () => {
    const id = ++requestId.current
    try {
      const next = await api<Data>("state?strategy_id=" + encodeURIComponent(selected.current))
      if (id !== requestId.current) return
      if (selected.current !== next.strategy.id) setPanel(null)
      selected.current = next.strategy.id
      sessionStorage.setItem("qa-strategy", next.strategy.id)
      setData(next)
      setProblem("")
      setLocked(false)
    } catch (e) {
      if (id !== requestId.current) return
      if (e instanceof Locked) {
        setLocked(true)
        sendDesktop({ kind: "lock" })
        setData(null)
        setPanel(null)
      } else setProblem("暂时无法连接本机服务。请确认 QuantAgent 仍在运行。")
    }
  }, [])
  const running = data?.runs.some((r) => active(r.state))
  useEffect(() => {
    void refresh()
  }, [refresh])
  useEffect(() => {
    if (locked) return
    const fetchFresh = () => {
      if (!document.hidden) void refresh()
    }
    const id = setInterval(fetchFresh, running ? 2000 : 30000)
    window.addEventListener("focus", fetchFresh)
    return () => {
      clearInterval(id)
      window.removeEventListener("focus", fetchFresh)
    }
  }, [running, locked, refresh])
  useEffect(() => {
    if (notice) {
      const id = setTimeout(() => setNotice(""), 3800)
      return () => clearTimeout(id)
    }
  }, [notice])
  useEffect(() => {
    const pop = () => {
      find(false)
      setPage(currentPage())
      mode(defaultMode())
      setPanel(null)
    }
    window.addEventListener("popstate", pop)
    return () => window.removeEventListener("popstate", pop)
  }, [])
  useEffect(() => {
    document.title =
      (topic
        ? topic + " · 长周期研究"
        : simple
          ? ordinary === "overview"
            ? "我的资产"
            : "组合对比"
          : page) +
      (data?.status.preview ? " · 开发预览" : "") +
      " · QuantAgent"
  }, [page, ordinary, simple, topic, data?.status.preview])
  function everyday(tab: SimpleView) {
    if (!simple) proUrl.current = location.pathname + location.search
    if (tab === ordinary && topic) return endStudy()
    if (tab !== ordinary) history.pushState(null, "", "/?view=" + tab)
    localStorage.setItem("qa-desk-mode", "simple")
    localStorage.setItem("qa-simple-page", tab)
    setPanel(null)
    mode(tab)
    setNotice("")
    window.scrollTo(0, 0)
  }
  function expert(tab?: Page, optimize?: StudyView) {
    const url = tab
      ? "/?view=" + viewIds[pages.indexOf(tab)] + (optimize ? "&engine=optimize&pool=main" : "")
      : proUrl.current
    history.pushState(null, "", url)
    localStorage.setItem("qa-desk-mode", "expert")
    mode(null)
    wasPro.current = true
    setPanel(null)
    setPage(tab ?? currentPage())
    if (optimize) openLab((v) => ({ ...optimize, visit: (v?.visit ?? 0) + 1 }))
    window.scrollTo(0, 0)
  }
  function switchDesk() {
    selectStudy(false)
    if (simple) {
      expert(
        !wasPro.current && ordinary === "compare" && data?.status.allocation_ready ? "资产配置" : undefined,
      )
    } else if (allocationShown && data?.status.allocation_ready) {
      everyday("compare")
    } else {
      const last = localStorage.getItem("qa-simple-page")
      everyday(last === "overview" || (!last && data?.portfolio.count) ? "overview" : "compare")
    }
  }
  function visit(value: Page) {
    if (value === page && window.scrollY > 1) return window.scrollTo(0, 0)
    navigate(value, false, positions.current.get(value))
  }
  function navigate(value: Page, stay = false, resume?: ReadingPosition) {
    if (!stay && value === page && topic) return endStudy()
    if (value !== page) {
      if (allocationShown || marketShown || labShown) {
        positions.current.set(page, {
          top: window.scrollY,
          section: allocationShown && topic ? studyQuery(topic) : "",
          initial: topic ? window.history.state?.initial : undefined,
        })
      }
      // Returning to a section is a fresh history entry. The report's Back
      // control should open allocation, not a different workspace.
      history.pushState(
        resume?.section ? { initial: resume.initial } : null,
        "",
        "/?view=" + viewIds[pages.indexOf(value)] + (resume?.section ?? ""),
      )
      restoreTop.current = resume?.top
    }
    setPanel(null)
    setPage(value)
    if (!resume || value === page) window.scrollTo(0, 0)
  }
  async function switchStrategy(id: string) {
    selected.current = id
    setSelectedRun(null)
    navigate("月度调仓")
    await refresh()
  }
  function viewRun(id: string | null) {
    setSelectedRun(id)
    navigate("投资研究")
  }
  async function ask(req: Query) {
    const res = await api<{ id: string }>("runs", { strategy_id: data?.strategy.id, ...req })
    viewRun(res.id)
    await refresh()
  }
  if (!data)
    return (
      <main className="lock-screen">
        <img src={mark} alt="" width="50" />
        <h1>QuantAgent</h1>
        {locked ? (
          <>
            <LockKeyhole />
            <h2>请从本机启动器进入</h2>
            <p>
              {isMacWindow()
                ? "请按 ⌘Q 退出 QuantAgent，然后重新打开应用。"
                : "在项目里打开 QuantAgent.app，或双击「启动.command」在浏览器使用。"}
              <br />
              直接访问网址无法读取你的个人账本。
            </p>
          </>
        ) : problem ? (
          <>
            <p>{problem}</p>
            <Button onClick={() => void refresh()}>重试</Button>
          </>
        ) : (
          <LoaderCircle aria-label="正在读取本地账本" className="spin" />
        )}
      </main>
    )
  const { status } = data
  const ctx = {
    data,
    refresh,
    open: setPanel,
    close: () => setPanel(null),
    notify: setNotice,
    navigate,
    market,
    selectedRun,
    switchStrategy,
    viewRun,
    ask,
  }
  return (
    <Context.Provider value={ctx}>
      <a className="skip" href="#main-content">
        前往当前页面
      </a>
      <Navigation
        page={page}
        visit={visit}
        ordinary={ordinary}
        everyday={everyday}
        switchDesk={switchDesk}
        dark={dark}
        toggleTheme={toggleTheme}
        running={running}
        find={() => find(true)}
        factors={factors}
        selectStudy={(next) => {
          selectStudy(next)
          window.scrollTo(0, 0)
        }}
        showStudies={ordinary === "compare" && !topic && !!data.status.allocation_ready}
      />
      {finding && !simple && (
        <Finder
          close={() => find(false)}
          pick={(screen, symbol) => {
            navigate("行情与估值")
            setRequest({ screen, symbol, peek: !!symbol && page !== "行情与估值" })
          }}
        />
      )}
      {status.preview && (
        <div role="note" className="qa-dev">
          开发预览 · {status.preview === "sample" ? "合成行情" : "临时环境"} · 退出后清空，请勿录入真实资产
        </div>
      )}
      <main className="content" id="main-content" tabIndex={-1}>
        {(problem || status.clock_error || !status.worker) && (
          <div role="alert" className="hint warn">
            {problem || "后台任务暂未正常运行，请重新打开启动器检查。"}
            <Button tone="link" onClick={refresh}>
              重试
            </Button>
          </div>
        )}
        {simple && (
          <Suspense fallback={<LoaderCircle className="spin" aria-label="打开普通模式" />}>
            <Everyday
              other={factors}
              overview={ordinary === "overview"}
              review={() => everyday("compare")}
              open={expert}
            />
          </Suspense>
        )}
        <div hidden={!marketShown}>
          {(marketShown || openedMarket) && (
            <Suspense fallback={<LoaderCircle className="spin" aria-label="加载本机行情" />}>
              <MarketHub visible={marketShown} request={request} />
            </Suspense>
          )}
        </div>
        {(allocationShown || sawAllocation) && (
          <div hidden={!allocationShown}>
            <Suspense fallback={<LoaderCircle className="spin" aria-label="加载资产配置" />}>
              <Allocation visible={allocationShown} />
            </Suspense>
          </div>
        )}
        <div hidden={!labShown}>
          {(labShown || openedLab) && (
            <Suspense fallback={<LoaderCircle className="spin" aria-label="加载策略工作台" />}>
              <Lab
                launch={launch}
                multi={page === "策略组合"}
                visible={labShown}
                fromMarket={panel?.name === "revisit" && panel.fromMarket}
                direct={(panel?.name === "revisit" || panel?.name === "equitySeed") && panel.direct}
                costs={panel?.name === "equitySeed" ? panel.costs : undefined}
                revisit={panel?.name === "revisit" ? panel.experiment : undefined}
                seed={panel?.name === "equitySeed" ? panel.symbols : undefined}
                joining={panel?.name === "allocationJoin" ? panel.study : undefined}
              />
            </Suspense>
          )}
        </div>
        <ResearchDesk visible={!simple && page === "投资研究"} />
        {!simple && (
          <>
            {page === "月度调仓" && <Monthly key={data.strategy.id} />}
            {page === "账户持仓" && <Ledger />}
            {page === "投资记录" && <Journal />}
          </>
        )}
      </main>
      {panel &&
        panel.name !== "revisit" &&
        panel.name !== "equitySeed" &&
        panel.name !== "allocationJoin" && (
          <Suspense fallback={<LoaderCircle className="spin" aria-label="加载资料" />}>
            <Popup key={panel.name} panel={panel} />
          </Suspense>
        )}
      {notice && (
        <div role="status" className="toast">
          <CheckCircle2 />
          {notice}
        </div>
      )}
    </Context.Provider>
  )
}
function Popup({ panel }: { panel: Exclude<Panel, { name: "revisit" | "equitySeed" | "allocationJoin" }> }) {
  switch (panel.name) {
    case "references":
      return <References initial={panel.reference} />
    case "templates":
    case "library":
    case "brokers":
    case "lots":
    case "quick":
    case "plan":
    case "month":
    case "reviewMonth":
    case "login":
    case "statement":
    case "bucket":
      return <MonthPanel panel={panel} />
    case "newAccount":
    case "newAsset":
    case "entry":
    case "quote":
    case "void":
    case "rename":
    case "import":
      return <LedgerPanel panel={panel} />
    case "scenario":
    case "task":
      return <ResearchPanel panel={panel} />
    default:
      return <GeneralPanel panel={panel} />
  }
}

function panic(event: PromiseRejectionEvent) {
  const output = document.getElementById("warning")
  if (output) output.textContent = err(event.reason)
}
window.addEventListener("unhandledrejection", panic)
createRoot(document.getElementById("root")!).render(
  <>
    <App />
    <div id="warning" role="alert" />
  </>,
)
