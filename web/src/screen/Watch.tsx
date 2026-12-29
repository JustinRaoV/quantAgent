import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { ChevronLeft, Database, ListFilter, LoaderCircle, RefreshCw, SlidersHorizontal } from "lucide-react"
import {
  appKit,
  sendDesktop,
  useSourceList,
  type DesktopAction,
  type ListEntry,
  type Folder,
  type SourceList,
} from "../desktop"
import { Button, ErrorLine, IconButton, useDesk } from "../ui"
import { predicate } from "./criteria"
import {
  type Catalog,
  type GridQuery,
  type Reading,
  type ReaderState,
  type Peer,
  useScreens,
} from "./catalog"
import { Assumptions, readPrefs, type Preferences } from "./Match"
import {
  countText,
  dayOf,
  groupKey,
  matchesAll,
  ordered,
  printed,
  quoteBadges,
  scorePeers,
  searchText,
  type Kind,
  type Progress,
  type Security,
  type SyncMode,
} from "./model"
import { Tray, studyable, useResearch, type useSelection } from "./Selection"
import { DataCenter, ProgressLine, EmptyBoard } from "./Sync"
import { QuoteList } from "./QuoteList"
import "./watch.css"

const Inspect = lazy(() => import("./Detail").then((m) => ({ default: m.Inspect })))
const orders = [
  { id: "default", title: "默认顺序" },
  { id: "amount", title: "成交额从高到低" },
  { id: "pct", title: "涨幅从高到低" },
  { id: "loss", title: "跌幅从大到小" },
  { id: "symbol", title: "按代码" },
  { id: "name", title: "按名称" },
]
const empty: Security[] = []
const noCodes: string[] = []
type Props = {
  visible: boolean
  catalogs: Record<Kind, Catalog>
  reading?: Reading
  remember: (state: ReaderState) => void
  basket: ReturnType<typeof useSelection>
  sync: (kind: Kind, mode: SyncMode, symbols?: string[]) => Promise<void>
  job: Progress
  busy: boolean
  stop: () => void
  reload: number
  focus: number
  syncFailure: string
  grid: (kind: Kind, next?: GridQuery) => void
  back?: () => void
  detail: () => void
}
function marketOrder(rows: Security[], order: string, fixed: boolean) {
  if (fixed && order === "default") return rows
  const key =
    order === "symbol" || order === "name" || order === "amount"
      ? order
      : order === "pct" || order === "loss"
        ? "pct"
        : "amount"
  return ordered(rows, key, order !== "loss" && key !== "symbol" && key !== "name", new Map())
}
function byCode(symbols: string[], lookup: Map<string, Security>) {
  return symbols.map((symbol) => lookup.get(symbol)).filter((r) => r != null)
}
export function Watch(p: Props) {
  const { data, notify } = useDesk()
  const { visible, reading, catalogs, basket } = p
  const funds = catalogs.etf.board,
    stocks = catalogs.stock.board
  const etfs = funds?.items ?? empty,
    shares = stocks?.items ?? empty
  const screens = useScreens()
  const [group, scope] = useState(() => sessionStorage.getItem("qa-watch-group") || "")
  const [query, search] = useState("")
  const [order, sort] = useState("default")
  const [picked, pick] = useState(() => sessionStorage.getItem("qa-watch-active") || "")
  const [comparing, mark] = useState<string[]>([])
  const [peer, narrow] = useState<Peer>()
  const [center, manage] = useState<Kind>()
  const [settings, configure] = useState(false)
  const [prefs, prefer] = useState(readPrefs)
  const [firstTab, metrics] = useState(false)
  const [last, visit] = useState<Reading>()
  const input = useRef<HTMLInputElement>(null)
  const action = useResearch(() => {}, prefs)
  const items = useMemo(() => [...etfs, ...shares], [etfs, shares])
  const all = useMemo(() => new Map(items.map((r) => [r.symbol, r])), [items])
  const names = useMemo(() => items.map(searchText), [items])
  const watch = useMemo(
    () => new Set([...(funds?.watch ?? []), ...(stocks?.watch ?? [])]),
    [funds?.watch, stocks?.watch],
  )
  const saved = useMemo(() => [...watch].filter((s) => all.has(s)), [watch, all])
  const targets = useMemo(
    () => [...new Set(data.strategy.routes.map((r) => r.symbol).filter((s) => all.has(s)))],
    [all, data.strategy.routes],
  )
  const result = reading?.results ?? noCodes
  const groups = useMemo<Folder[]>(
    () => [
      { id: "watch", title: "我的自选" },
      ...(targets.length ? [{ id: "targets", title: "调仓标的" }] : []),
      { id: "etf", title: "场内 ETF" },
      { id: "stock", title: "全部股票" },
      ...(result.length ? [{ id: "result", title: "筛选结果" }] : []),
      ...(peer ? [{ id: "peer", title: peer.name }] : []),
      ...screens.map(({ id, title }) => ({ id, title })),
    ],
    [targets.length, result.length, peer, screens],
  )
  const settled = !!(funds || catalogs.etf.failure) && !!(stocks || catalogs.stock.failure)
  const from = all.get(picked)
  const selectedGroup = groups.some((g) => g.id === group)
    ? group
    : saved.length
      ? "watch"
      : targets.length
        ? "targets"
        : (from?.kind ?? (etfs.length ? "etf" : "stock"))
  const preset = screens.find((x) => x.id === selectedGroup)
  const q = query.trim()
  const currentGroup = q ? "search" : selectedGroup
  const shownGroups = useMemo(
    () => (currentGroup === "search" ? [{ id: "search", title: "搜索结果" }, ...groups] : groups),
    [currentGroup, groups],
  )
  const rows = useMemo(() => {
    if (q) {
      const hits = /^\d{6}\.(SH|SZ|BJ)$/i.test(q)
        ? items.filter((row) => row.symbol === q.toUpperCase())
        : items.filter((_, i) => matchesAll(names[i], q))
      const matches = marketOrder(hits, order, false)
      if (order !== "default") return matches
      const exact = (r: Security) => r.symbol.startsWith(q.toUpperCase()) || r.name.startsWith(q)
      return matches.sort((a, b) => Number(exact(b)) - Number(exact(a)))
    }
    if (preset) {
      const board = catalogs[preset.kind].board
      if (!board) return empty
      const hit = predicate(preset.filters, preset.kind, watch, dayOf(board.items), board.day)
      return marketOrder(
        items.filter((r, i) => r.kind === preset.kind && hit(r, names[i])),
        order,
        false,
      )
    }
    switch (selectedGroup) {
      case "result":
        return marketOrder(byCode(result, all), order, true)
      case "watch":
        return marketOrder(byCode(saved, all), order, true)
      case "targets":
        return marketOrder(byCode(targets, all), order, true)
      case "peer":
        return marketOrder(
          items.filter((r) => peer && r.kind === peer.kind && groupKey(r) === peer.key),
          order,
          false,
        )
      default:
        return marketOrder(selectedGroup === "etf" ? etfs : shares, order, false)
    }
  }, [
    q,
    order,
    items,
    names,
    selectedGroup,
    result,
    all,
    saved,
    targets,
    peer,
    etfs,
    shares,
    preset,
    funds,
    stocks,
    watch,
  ])
  const pinned = byCode(comparing, all)
  const focus = rows.find((r) => r.symbol === picked) ?? rows[0]
  const chosen = pinned.length ? pinned : focus ? [focus] : []
  const first = chosen[0]
  const kind = first?.kind ?? preset?.kind ?? (selectedGroup === "stock" ? "stock" : "etf")
  const board = catalogs[kind].board
  const day = board?.day ?? ""
  const asOf = useMemo(() => dayOf(board?.items ?? empty), [board?.items])
  const selectedId = chosen.map((r) => r.symbol).join()
  const peers = useMemo(() => {
    const key = first && groupKey(first)
    return key ? (first.kind === "etf" ? etfs : shares).filter((r) => groupKey(r) === key) : empty
  }, [first, etfs, shares])
  const ratings = useMemo(
    () => scorePeers(kind === "etf" ? peers : empty, prefs.weights, asOf, day),
    [kind, peers, prefs.weights, asOf, day],
  )
  // A requested symbol (including a new native tab) takes priority over the
  // default group on the render where both catalogues become available.
  const opening = !!reading && reading !== last
  const canRead = !opening && !!selectedId && pinned.length === comparing.length
  const pending = useRef(0)
  useEffect(() => {
    if (visible) prefer(readPrefs())
  }, [visible])
  useLayoutEffect(() => {
    if (!visible || !settled || !reading || !opening) return
    visit(reading)
    if (reading.restore) {
      const r = reading.restore
      action.clear()
      search(r.query)
      scope(r.group)
      sort(r.order)
      pick(r.picked)
      mark(r.marked)
      narrow(r.peer)
      metrics(!!reading.metrics)
      return
    }
    const next = byCode(reading.symbols, all)
    if (!next.length || next.length !== reading.symbols.length || next.some((r) => r.kind !== next[0].kind)) {
      if (reading.symbols.length === 1 && !next.length) {
        action.clear()
        mark([])
        search(reading.symbols[0])
      }
      notify("当前快照无法打开全部所选标的。请核对数据中心。")
      return
    }
    action.clear()
    narrow(undefined)
    search("")
    sort("default")
    pick(next[0].symbol)
    scope(reading.results?.some((s) => s === next[0].symbol) ? "result" : next[0].kind)
    mark(next.length > 1 ? reading.symbols : [])
    metrics(!!reading.metrics)
  }, [visible, settled, reading, opening, all])
  useEffect(() => {
    if (visible && settled && !opening && selectedGroup !== group) scope(selectedGroup)
  }, [visible, settled, opening, group, selectedGroup])
  useEffect(() => {
    if (visible && settled && !opening && first && !q) {
      sessionStorage.setItem("qa-watch-active", first.symbol)
      if (selectedGroup !== "peer" && selectedGroup !== "result")
        sessionStorage.setItem("qa-watch-group", selectedGroup)
    }
  }, [visible, settled, opening, first, q, selectedGroup])
  useLayoutEffect(() => {
    if (visible && settled && !opening)
      p.remember({ query, group: selectedGroup, order, picked, marked: comparing, peer })
  }, [visible, settled, opening, query, selectedGroup, order, picked, comparing, peer])
  useEffect(() => {
    if (!visible || !appKit || p.focus <= pending.current) return
    pending.current = p.focus
    sendDesktop({ kind: "focus" })
  }, [visible, p.focus])
  function setPrefs(next: Preferences) {
    prefer(next)
    try {
      localStorage.setItem("qa-screener-preferences", JSON.stringify(next))
    } catch {
      notify("偏好仅在此页面生效。")
    }
  }
  function open(r: Security) {
    action.clear()
    metrics(false)
    pick(r.symbol)
    mark([])
    if (!rows.some((x) => x.symbol === r.symbol)) {
      scope(r.kind)
      search("")
    }
  }
  function endCompare() {
    if (first) open(first)
    else mark([])
  }
  function toggle(r: Security) {
    action.clear()
    if (comparing.includes(r.symbol)) {
      const rest = comparing.filter((s) => s !== r.symbol)
      if (!rest.length) open(r)
      else {
        mark(rest)
        pick(rest[0])
      }
    } else if (pinned.length && pinned[0].kind !== r.kind)
      notify("请在同一类证券中对比。股票与 ETF 可一起加入待回测列表。")
    else if (comparing.length >= 6) notify("最多可比较 6 只，请先移除一只。")
    else {
      if (!comparing.length) sendDesktop({ kind: "reveal" })
      mark([...comparing, r.symbol])
      pick(r.symbol)
    }
  }
  function same(r: Security) {
    const key = groupKey(r)
    if (!key || !items.some((x) => x !== r && x.kind === r.kind && groupKey(x) === key))
      return notify("该标的暂无可比较的同类标的。")
    action.clear()
    narrow({ kind: r.kind, key, name: r.tracker || r.industry || "同类标的" })
    search("")
    scope("peer")
    sort("amount")
    mark([r.symbol])
    pick(r.symbol)
    sendDesktop({ kind: "reveal" })
  }
  function showGrid() {
    const next: GridQuery = {
      kind,
      text: q,
      filters: !q ? preset?.filters : undefined,
      peer: !q && selectedGroup === "peer" ? peer?.key : undefined,
      watch: !q && selectedGroup === "watch",
    }
    if (!q && selectedGroup === "result" && p.back) p.back()
    else p.grid(kind, next)
  }
  function handle({ action: code, value }: DesktopAction) {
    if (code === "end") return endCompare()
    if (code === "filter") return showGrid()
    if (code === "search") {
      if (query !== value) {
        action.clear()
        search(value.slice(0, 80))
        metrics(false)
      }
      return
    }
    if (code === "group" && groups.some((t) => t.id === value)) {
      action.clear()
      scope(value)
      search("")
      metrics(false)
      const targetKind =
        screens.find((x) => x.id === value)?.kind ?? (value === "etf" || value === "stock" ? value : null)
      if (targetKind && first?.kind !== targetKind) mark([])
      return
    }
    if (code === "sort" && orders.some((x) => x.id === value)) return sort(value)
    const row = all.get(value)
    if (!row) return
    switch (code) {
      case "select":
        return comparing.length ? toggle(row) : open(row)
      case "mark":
        return toggle(row)
      case "star":
        return void catalogs[row.kind].star(row)
      case "stage":
        if (studyable(row)) basket.toggle(row.symbol)
        else notify("回测支持沪深 A 股和非货币 ETF。")
        break
      case "peer":
        same(row)
        break
    }
  }
  // Keep identity across scopes, sort changes and incremental searches.
  // A refreshed security gets its own row. Old snapshots can be collected.
  const nativeRows = useRef(new WeakMap<Security, ListEntry>())
  const entries = useMemo(
    () =>
      appKit
        ? rows.map((r) => {
            let entry = nativeRows.current.get(r)
            if (!entry) {
              entry = {
                id: r.symbol,
                title: r.name,
                subtitle: r.currency === "CNY" ? r.symbol : r.symbol + " · " + r.currency,
                price: printed(r, "price"),
                ...quoteBadges(r),
                line: r.spark,
                studyable: studyable(r),
                peer: groupKey(r) ? (r.kind === "etf" ? "同指数" : "同行") : undefined,
              }
              nativeRows.current.set(r, entry)
            }
            return entry
          })
        : [],
    [rows],
  )
  const source: SourceList = {
    mode: "quotes",
    query,
    order,
    entries,
    group: currentGroup,
    groups: shownGroups,
    sort: orders,
    saved,
    staged: basket.chosen,
    active: opening ? "" : comparing.length ? picked : (focus?.symbol ?? ""),
    marked: comparing,
    status:
      countText(rows.length) +
      " 只" +
      (asOf ? "  ·  " + asOf + " 快照" : "") +
      (comparing.length ? "  ·  对比 " + comparing.length + "/6" : ""),
  }
  useSourceList(visible, source, handle)
  useLayoutEffect(() => {
    if (!visible) return
    function key(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.key !== "Escape" ||
        document.querySelector("dialog[open]") ||
        (event.target instanceof Element &&
          event.target.closest(
            "input:not([type=checkbox]):not([type=radio]),textarea,select,[contenteditable]",
          )) ||
        document.querySelector('.overflow-btn[aria-expanded="true"]')
      )
        return
      if (p.back) p.back()
      else if (comparing.length) endCompare()
      else if (reading?.peek) history.back()
      else return
      event.preventDefault()
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  })
  const panel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (visible && panel.current) panel.current.scrollTop = 0
  }, [selectedId])
  const busy = p.busy || action.busy
  return (
    <div className="market watch">
      <h1 className="sr-only">行情与估值</h1>
      {!appKit && <QuoteList source={source} rows={rows} send={handle} search={input} focus={p.focus} />}
      <div className="watch-main">
        {!canRead && (
          <div className="watch-controls">
            {p.back ? (
              <Button tone="link" onClick={p.back}>
                <ChevronLeft />
                返回筛选
              </Button>
            ) : (
              <Button tone="quiet" onClick={showGrid}>
                <ListFilter />
                筛选表
              </Button>
            )}
            <span className="watch-gap" />
            <IconButton title="策略偏好" onClick={() => configure(true)}>
              <SlidersHorizontal />
            </IconButton>
            <IconButton title="数据中心" onClick={() => manage(kind)}>
              <Database />
            </IconButton>
            <IconButton
              title={"更新" + (kind === "etf" ? "ETF" : "股票") + "行情"}
              disabled={busy}
              onClick={() => void p.sync(kind, "quotes")}
            >
              <RefreshCw />
            </IconButton>
          </div>
        )}
        <ProgressLine job={p.job} stop={p.stop} />
        <ErrorLine error={p.syncFailure} />
        {(Object.keys(catalogs) as Kind[]).map(
          (k) =>
            catalogs[k].failure && (
              <div key={k} className="sc-inline-error">
                <ErrorLine error={catalogs[k].failure} />
                <Button onClick={catalogs[k].retry}>重新读取</Button>
              </div>
            ),
        )}
        {p.job.failed > 0 && !p.job.running && (
          <button className="sc-warning" onClick={() => manage(kind)}>
            {p.job.failed} 条资料未更新，查看明细
          </button>
        )}
        <div ref={panel} className="watch-scroll">
          {opening || (!settled && !first) ? (
            <div className="sc-empty" role="status">
              读取本机行情…
            </div>
          ) : !items.length && funds && stocks ? (
            <EmptyBoard
              actions={{
                kind,
                job: p.job,
                busy,
                stop: p.stop,
                sync: (mode, symbols) => p.sync(kind, mode, symbols),
              }}
              center={() => manage(kind)}
            />
          ) : !canRead ? (
            <div className="watch-empty">
              <h2>
                {comparing.length
                  ? "部分对比标的已移出快照"
                  : q
                    ? "未找到匹配的股票或 ETF"
                    : selectedGroup === "watch"
                      ? "还没有自选标的"
                      : preset
                        ? "当前快照没有符合条件的标的"
                        : "此列表暂无标的"}
              </h2>
              {preset && !q && (
                <Button tone="solid" onClick={showGrid}>
                  调整筛选条件
                </Button>
              )}
              <Button
                onClick={() => {
                  mark([])
                  scope("etf")
                  search("")
                }}
              >
                浏览场内 ETF
              </Button>
              <Button
                onClick={() => {
                  mark([])
                  scope("stock")
                  search("")
                }}
              >
                浏览股票
              </Button>
              <Button tone="link" onClick={() => manage(kind)}>
                查看本机数据
              </Button>
            </div>
          ) : (
            visible && (
              <Suspense fallback={<LoaderCircle className="spin" />}>
                <Inspect
                  key={selectedId}
                  items={chosen}
                  all={all}
                  metrics={firstTab}
                  prefs={prefs}
                  configure={() => configure(true)}
                  ratings={ratings}
                  close={endCompare}
                  deep={action.deep}
                  busy={action.busy}
                  failure={action.failure}
                  retry={action.retry}
                  syncing={p.busy}
                  sync={(mode, s) => p.sync(kind, mode, s)}
                  watch={watch}
                  star={(r) => void catalogs[r.kind].star(r)}
                  peer={same}
                  reload={p.reload}
                  day={day}
                  asOf={asOf}
                  add={(r) => {
                    if (studyable(r)) basket.toggle(r.symbol)
                  }}
                  basket={basket.chosen}
                  reader={{
                    compare: toggle,
                    comparing: !!comparing.length,
                    peerCount: peers.length,
                    grid: showGrid,
                    detail: p.detail,
                    center: () => manage(kind),
                    back: p.back ?? (reading?.peek ? () => history.back() : undefined),
                  }}
                />
              </Suspense>
            )
          )}
        </div>
        <Tray
          basket={basket}
          rows={all}
          busy={busy}
          select={(s) => {
            const row = all.get(s)
            if (row) open(row)
          }}
          show={
            selectedId === basket.chosen.join()
              ? undefined
              : (codes) => {
                  pick(codes[0])
                  mark(codes)
                }
          }
          study={(codes) =>
            action.deep(codes, codes.every((s) => all.get(s)?.kind === "etf") ? "lab" : "mixed")
          }
        />
      </div>
      {visible && settings && <Assumptions prefs={prefs} apply={setPrefs} dismiss={() => configure(false)} />}
      {visible && center && (
        <DataCenter
          board={catalogs[center].board}
          asOf={dayOf(catalogs[center].board?.items ?? empty)}
          actions={{
            kind: center,
            job: p.job,
            busy: p.busy,
            stop: p.stop,
            sync: (mode, s) => p.sync(center, mode, s),
          }}
          close={() => manage(undefined)}
        />
      )}
    </div>
  )
}
