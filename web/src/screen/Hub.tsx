import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useRef, useState } from "react"
import { ChevronLeft } from "lucide-react"
import { useMarketSync } from "./useMarketSync"
import { ErrorLine, useNarrow } from "../ui"
import type { MarketRequest } from "../markets/Markets"
import "../markets/markets.css"
import { Screen } from "./Screen"
import { useCatalog, type GridQuery, type Reading, type ReaderState } from "./catalog"
import { useSelection } from "./Selection"
import { Watch } from "./Watch"
import { countText, type Kind, type View } from "./model"
import "./screen.css"
const Markets = lazy(() => import("../markets/Markets").then((m) => ({ default: m.Markets })))
const views = { watch: "看盘", etf: "ETF 筛选", stock: "股票筛选", detail: "深度行情" }
function sessionView(counts?: Record<string, number>): View {
  try {
    const saved = sessionStorage.getItem("qa-screen-view")
    if (saved && Object.hasOwn(views, saved)) return saved as View
  } catch {
    /* use default */
  }
  return counts ? (matchMedia("(min-width: 900px)").matches ? "watch" : "etf") : "detail"
}
export function MarketHub({ visible, request }: { visible: boolean; request?: MarketRequest }) {
  const { status, job, failure, busy, reload, sync, stop } = useMarketSync(visible)
  const [view, set] = useState<View>(),
    [loaded, mark] = useState<Set<View>>(new Set())
  const [focus, find] = useState({ stock: 0, etf: 0, watch: 0 })
  const [detail, select] = useState<MarketRequest>()
  const last = useRef<MarketRequest>(undefined)
  const counts = status?.meta.counts
  const etf = (counts?.["沪市 ETF"] ?? 0) + (counts?.["深市 ETF"] ?? 0)
  const stock = Object.values(counts ?? {}).reduce((n, x) => n + x, 0) - etf
  const [reading, read] = useState<Reading>()
  const [query, search] = useState<GridQuery>()
  const [origin, setOrigin] = useState<Kind>()
  const narrow = useNarrow(899)
  const desktop = !narrow
  const basket = useSelection("qa-screen-basket", 12)
  const showList = visible && !!view && view !== "detail"
  const funds = useCatalog("etf", showList && (desktop || view !== "stock" || !!basket.chosen.length), reload)
  const shares = useCatalog(
    "stock",
    showList && (desktop || view !== "etf" || !!basket.chosen.length),
    reload,
  )
  const catalogs = { etf: funds, stock: shares }
  const activate = useCallback((v: View) => {
    mark((prev) => (prev.has(v) ? prev : new Set([...prev, v])))
    set(v)
  }, [])
  const gridTop = useRef(0)
  // System Back follows changes of workspace, not every row or keystroke.
  // Store only the presentation mode. The selection lives in this window.
  const steps = useRef(new Map<number, Reading>())
  const state = useRef<ReaderState>(undefined)
  const sequence = useRef(0)
  function remember(next: Reading) {
    const step = ++sequence.current
    steps.current.set(step, next)
    if (steps.current.size > 24) steps.current.delete(step - 24)
    return step
  }
  function showQuote(next: Reading, inside = true) {
    gridTop.current = window.scrollY
    setOrigin(next.from)
    read(next)
    choose("watch", inside, next)
  }
  function returnToGrid() {
    if (!origin) return
    if (history.state?.quoteFrom === origin) history.back()
    else {
      choose(origin)
      requestAnimationFrame(() => window.scrollTo(0, gridTop.current))
    }
  }
  function choose(v: View, inside = true, next?: Reading) {
    if (visible && desktop) {
      if (inside && view && view !== v) {
        if (view === "watch" && state.current) {
          const quoteStep = remember({ symbols: [], ...reading, restore: state.current })
          history.replaceState({ ...history.state, marketView: view, quoteStep }, "")
        } else history.replaceState({ ...history.state, marketView: view }, "")
        history.pushState({ marketView: v, quoteFrom: next?.from }, "")
      }
      const step = next ? remember(next) : history.state?.quoteStep
      history.replaceState({ ...history.state, marketView: v, quoteStep: step }, "")
    }
    if (v !== "watch" || !next) setOrigin(undefined)
    activate(v)
    try {
      sessionStorage.setItem("qa-screen-view", v)
    } catch {
      /* use current state */
    }
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    if (!desktop) return
    const pop = (event: PopStateEvent) => {
      const target: unknown = event.state?.marketView
      if (typeof target !== "string" || !Object.hasOwn(views, target)) return
      const step = steps.current.get(event.state?.quoteStep)
      setOrigin(step?.from)
      if (target === "watch") read(step)
      activate(target as View)
      sessionStorage.setItem("qa-screen-view", target)
      if (target === "stock" || target === "etf")
        requestAnimationFrame(() => window.scrollTo(0, gridTop.current))
    }
    window.addEventListener("popstate", pop)
    return () => window.removeEventListener("popstate", pop)
  }, [desktop, activate])
  useEffect(() => {
    if (!visible || view || (!status && !failure)) return
    const initial = sessionView(counts)
    activate(initial === "etf" && !etf && stock ? "stock" : initial)
  }, [visible, status, view, failure, activate, counts, etf, stock])
  const openRequest = useEffectEvent((request: MarketRequest, view: View) => {
    if (desktop && request.symbol && request.screen && request.screen !== "detail") {
      showQuote({ symbols: [request.symbol], peek: request.peek }, false)
    } else if (request.screen) {
      choose(request.screen, false)
    } else if (request.symbol || request.scope || view === "detail" || !counts) {
      select(request)
      choose("detail", false)
    } else find((prev) => ({ ...prev, [view]: prev[view] + 1 }))
  })
  useEffect(() => {
    if (!visible || !view || !request || request === last.current) return
    last.current = request
    openRequest(request, view)
  }, [visible, request, view])
  const tabs = (
    <nav className="sc-views" aria-label="行情视图">
      {(Object.keys(views) as View[])
        .filter((v) => v !== "watch" || (!!counts && desktop))
        .map((v) => (
          <button
            key={v}
            className={v === "watch" ? "to-reader" : undefined}
            type="button"
            onClick={() => choose(v)}
            aria-pressed={view === v}
          >
            {v === "watch" && <ChevronLeft aria-hidden="true" />}
            {views[v]}
            {v !== "detail" && v !== "watch" && !!(v === "etf" ? etf : stock) && (
              <small>{countText(v === "etf" ? etf : stock)}</small>
            )}
          </button>
        ))}
    </nav>
  )
  return (
    <div className="sc-hub">
      {!view && visible && (
        <div role="status" className="sc-empty">
          读取本机数据…
        </div>
      )}
      {loaded.has("watch") && (
        <div hidden={view !== "watch"}>
          <Watch
            visible={visible && view === "watch"}
            catalogs={catalogs}
            reading={reading}
            remember={(v) => {
              state.current = v
            }}
            basket={basket}
            sync={sync}
            job={job}
            busy={busy}
            stop={() => void stop()}
            reload={reload}
            focus={focus.watch}
            syncFailure={failure}
            grid={(kind, q) => {
              if (q) search(q)
              choose(kind)
            }}
            back={origin ? returnToGrid : undefined}
            detail={() => choose("detail")}
          />
        </div>
      )}
      {(["etf", "stock"] as const).map(
        (k) =>
          loaded.has(k) && (
            <div key={k} hidden={view !== k}>
              <Screen
                visible={visible && view === k}
                kind={k}
                catalog={catalogs[k]}
                other={k === "etf" ? shares.board : funds.board}
                basket={basket}
                read={desktop ? showQuote : undefined}
                query={query?.kind === k ? query : undefined}
                sync={(mode, s) => sync(k, mode, s)}
                job={job}
                busy={busy}
                stop={() => void stop()}
                reload={reload}
                focus={focus[k]}
                pick={!desktop && request?.screen === k ? request : undefined}
                tabs={tabs}
                syncFailure={failure}
              />
            </div>
          ),
      )}
      {loaded.has("detail") && (
        <div hidden={view !== "detail"}>
          <ErrorLine error={failure} />
          <Suspense
            fallback={
              <div className="sc-empty" role="status">
                载入深度行情…
              </div>
            }
          >
            <Markets
              visible={visible && view === "detail"}
              request={detail}
              tabs={tabs}
              available={{ etf: etf > 0, stock: stock > 0 }}
              browse={(kind) => {
                const screen = kind === "all" ? "etf" : kind
                choose(screen)
                if (!busy && (kind === "all" || !(kind === "etf" ? etf : stock)))
                  void sync(screen, kind === "all" ? "all" : "listings")
              }}
            />
          </Suspense>
        </div>
      )}
    </div>
  )
}
