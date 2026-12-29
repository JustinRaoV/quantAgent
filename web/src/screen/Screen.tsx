import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import { Database, LoaderCircle, RefreshCw, SlidersHorizontal } from "lucide-react"
import type { Catalog, Reading, GridQuery } from "./catalog"
import type { MarketRequest } from "../markets/Markets"
import { Button, ErrorLine, Header, Hint, useDesk } from "../ui"
import { favorites } from "./Columns"
import { FilterBar } from "./Filters"
import { initialFilters, predicate, type Filters } from "./criteria"
import {
  dayOf,
  groupKey,
  ordered,
  scorePeers,
  searchText,
  type List,
  type Ratings,
  type Security,
} from "./model"
import { Assumptions, MatchSummary, readPrefs, type Preferences } from "./Match"
import { Table, type Sorting } from "./Table"
import { Tray, useResearch, useSelection } from "./Selection"
import { DataCenter, EmptyBoard, ProgressLine, Stale, type Actions } from "./Sync"

const empty: Security[] = []
const Inspect = lazy(() => import("./Detail").then((m) => ({ default: m.Inspect })))
interface ScreenProps extends Actions {
  visible: boolean
  reload: number
  focus: number
  pick?: MarketRequest
  tabs: React.ReactNode
  syncFailure: string
  catalog: Catalog
  other?: List
  basket: ReturnType<typeof useSelection>
  read?: (data: Reading) => void
  query?: GridQuery
}
export function Screen(p: ScreenProps) {
  const { kind, visible, reload, focus, job, busy, sync, stop } = p
  const { notify } = useDesk()
  const etf = kind === "etf"
  const { board, failure, retry, star } = p.catalog
  const [center, manage] = useState(false)
  const [prefs, setPrefs] = useState(readPrefs),
    [settings, configure] = useState(false)
  const input = useRef<HTMLInputElement>(null),
    lastFocus = useRef(0)
  const [filters, set] = useState(initialFilters),
    [previous, remember] = useState<Filters>()
  const [tab, choose] = useState("行情"),
    [sort, changeSort] = useState<Sorting>(null)
  const [inspected, view] = useState<string[]>([]),
    [metrics, showMetrics] = useState(false)
  const compare = useSelection("qa-compare-" + kind, 6)
  const basket = p.basket
  const action = useResearch(() => view([]), prefs)
  const applied = useRef<GridQuery>(undefined)
  useEffect(() => {
    if (!visible) return
    setPrefs(readPrefs())
    const q = p.query
    if (!q || q === applied.current) return
    applied.current = q
    apply(q.filters ?? { ...initialFilters(), q: q.text, watch: !!q.watch, peer: q.peer ?? "" })
    choose("行情")
  }, [p.query, visible])
  useEffect(() => {
    if (visible && input.current && focus > lastFocus.current) {
      input.current.focus()
      input.current.select()
      lastFocus.current = focus
    }
  }, [visible, focus, board])
  const seenPick = useRef<MarketRequest>(undefined)
  const peek = useRef(false)
  useEffect(() => {
    if (!visible) {
      peek.current = false
      view([])
    }
  }, [visible])
  const openPicked = useEffectEvent((symbol: string) => open(symbol))
  useEffect(() => {
    if (!visible || !board || !p.pick?.symbol || p.pick === seenPick.current) return
    seenPick.current = p.pick
    if (board.items.some((r) => r.symbol === p.pick!.symbol)) {
      openPicked(p.pick.symbol)
      peek.current = !!p.pick.peek
    } else notify("当前快照未收录该标的，请检查数据中心。")
  }, [visible, board, p.pick, notify])
  const items = board?.items ?? empty
  const day = board?.day ?? ""
  const { names, bySymbol, groups, asOf } = useMemo(() => {
    const groups = new Map<string, Security[]>()
    for (const item of items) {
      const key = groupKey(item)
      if (!key) continue
      const group = groups.get(key) ?? []
      group.push(item)
      groups.set(key, group)
    }
    return {
      groups,
      bySymbol: new Map(items.map((r) => [r.symbol, r])),
      names: items.map(searchText),
      asOf: dayOf(items),
    }
  }, [items])
  const all = useMemo(
    () =>
      basket.chosen.length && p.other
        ? new Map([...bySymbol, ...p.other.items.map((r) => [r.symbol, r] as const)])
        : bySymbol,
    [bySymbol, p.other, basket.chosen.length],
  )
  const watch = useMemo(() => new Set(board?.watch), [board?.watch])
  const watchCount = useMemo(() => items.filter((i) => watch.has(i.symbol)).length, [items, watch])
  const hits = useMemo(() => {
    const match = predicate(filters, kind, watch, asOf, day)
    return items.filter((r, i) => match(r, names[i]))
  }, [filters, kind, watch, items, names, asOf, day])
  const shortlisted = useMemo(() => {
    const peers = new Map<string, { r: Security; count: number }>()
    for (const r of hits) {
      const k = groupKey(r)
      if (!k) continue
      const g = peers.get(k) ?? { r, count: 0 }
      g.count++
      peers.set(k, g)
    }
    return [...peers.values()].sort((a, b) => b.count - a.count)
  }, [hits])
  const common = etf && shortlisted.length === 1 && shortlisted[0].count === hits.length
  const peers = common ? (groups.get(shortlisted[0].r.peer!) ?? empty) : empty
  const ratings = useMemo(
    () => scorePeers(peers, prefs.weights, asOf, day),
    [peers, prefs.weights, asOf, day],
  )
  const sorting =
    sort && (sort.key !== "score" || ratings.size)
      ? sort
      : { key: ratings.size ? ("score" as const) : ("amount" as const), desc: true }
  const rows = useMemo(
    () => ordered(hits, sorting.key, sorting.desc, ratings),
    [hits, sorting.key, sorting.desc, ratings],
  )
  const selected = inspected.map((s) => bySymbol.get(s)).filter((x) => x != null)
  const detailRatings = useMemo(() => {
    const peer = selected[0]?.peer
    if (!peer || selected.some((x) => x.peer !== peer)) return new Map() as Ratings
    if (peers[0]?.peer === peer) return ratings
    return scorePeers(groups.get(peer) ?? empty, prefs.weights, asOf, day)
  }, [selected, groups, prefs, ratings, asOf, day, peers])
  const position = inspected.length === 1 ? rows.findIndex((r) => r.symbol === inspected[0]) : -1
  const section = useRef<HTMLDivElement>(null)
  function apply(f: Filters) {
    remember(undefined)
    set(f)
    changeSort(null)
  }
  function reset() {
    apply(initialFilters())
    choose("行情")
  }
  function change(part: Partial<Filters>) {
    if ("peer" in part) {
      remember(undefined)
      changeSort(null)
    }
    set({ ...filters, ...part })
  }
  function preference(value: Preferences) {
    setPrefs(value)
    changeSort(null)
    try {
      localStorage.setItem("qa-screener-preferences", JSON.stringify(value))
    } catch {
      notify("偏好仅在此页面生效。")
    }
  }
  function close() {
    peek.current = false
    view([])
    action.clear()
  }
  function inspect(symbols: string[], metric = false) {
    action.clear()
    if (p.read) {
      p.read({ from: kind, symbols, results: rows.map((r) => r.symbol), metrics: metric })
      return
    }
    showMetrics(metric)
    view(symbols)
  }
  function open(s: string, m = false) {
    inspect([s], m)
  }
  function add(r: Security) {
    basket.toggle(r.symbol)
  }
  function peer(r: Security) {
    const key = groupKey(r)
    if (!key) return
    close()
    if (!filters.peer) remember(filters)
    set({ ...initialFilters(), peer: key })
    changeSort(null)
    choose(etf ? "成本与流动性" : "估值与规模")
    requestAnimationFrame(() => section.current?.scrollIntoView({ block: "start" }))
  }
  const grouped = peers.length > 1
  const explore =
    etf &&
    hits.length &&
    shortlisted.length > 1 &&
    shortlisted.length <= 12 &&
    shortlisted.some((x) => x.count > 1)
  return (
    <div className="market sc-page" ref={section}>
      <Header title="行情与估值" meta={p.tabs}>
        <button type="button" className="sc-asof" onClick={() => manage(true)} title="数据来源、时间与覆盖">
          <i />
          {asOf ? asOf + " 快照" : "本机资料"}
        </button>
        {etf && (
          <Button tone="quiet" aria-label="策略偏好" title="策略偏好" onClick={() => configure(true)}>
            <SlidersHorizontal />
            <span>策略偏好</span>
          </Button>
        )}
        <Button aria-label="数据中心" title="数据中心" onClick={() => manage(true)}>
          <Database />
          <span>数据中心</span>
        </Button>
        {!!items.length && (
          <Button
            tone="solid"
            aria-label="更新行情"
            title="更新行情"
            disabled={busy || action.busy}
            onClick={() => void sync("quotes")}
          >
            <RefreshCw />
            <span>更新行情</span>
          </Button>
        )}
      </Header>
      <ProgressLine job={job} stop={stop} />
      <ErrorLine error={p.syncFailure} />
      {failure && (
        <div className="sc-inline-error">
          <ErrorLine error={failure} />
          <Button onClick={retry}>重新读取</Button>
        </div>
      )}
      {job.failed > 0 && !job.running && (
        <Hint kind="warn">
          {job.phase}，{job.failed} 条资料未更新。
          <Button tone="link" onClick={() => manage(true)}>
            查看明细
          </Button>
        </Hint>
      )}
      {!board && !failure && (
        <div role="status" className="sc-empty">
          <LoaderCircle className="spin" />
          读取本机{etf ? " ETF" : "股票"}行情
        </div>
      )}
      {board && items.length === 0 && <EmptyBoard actions={p} center={() => manage(true)} />}
      {board && items.length > 0 && (
        <>
          <Stale board={board} asOf={asOf} open={() => manage(true)} />
          <FilterBar
            kind={kind}
            items={items}
            filters={filters}
            change={change}
            reset={reset}
            apply={apply}
            back={previous && filters.peer ? () => apply(previous) : undefined}
            search={input}
            watchCount={watchCount}
            matched={rows.length}
          />
          {filters.theme === "bond" && (
            <Hint>此处按国债关键词筛选，请核对跟踪市场与币种。境内人民币国债不提供美国国债敞口。</Hint>
          )}
          {tab === favorites && (
            <div className="sc-warning">
              <span>
                {etf
                  ? "同指数共享估值。参考折溢价可能使用滞后净值，配对日为收盘价与净值共有日期。"
                  : "财务指标按各自已披露的报告期显示，跨公司比较请核对公告日和币种。"}
              </span>
              <Button tone="link" onClick={() => manage(true)}>
                查看来源
              </Button>
            </div>
          )}
          {etf && tab === "指数估值" && (
            <div className="sc-warning">
              <span>
                同指数共享估值。中证 PE 和股息率按总股本计算，第二组按计算用股本计算。不同来源的口径有别。
              </span>
              <Button tone="link" onClick={() => manage(true)}>
                查看来源
              </Button>
            </div>
          )}
          {!!explore && (
            <div className="sc-explore">
              <span>按基准细分</span>
              <div className="sc-scroll">
                {shortlisted.map(({ r, count }) => (
                  <button key={r.peer} title={r.indexCode} onClick={() => peer(r)}>
                    {r.tracker}
                    {shortlisted.some((s) => s.r.tracker === r.tracker && s.r.indexCode !== r.indexCode)
                      ? " · " + r.indexCode
                      : ""}
                    {r.style === "增强" ? " · 增强" : ""}
                    <small>{count}</small>
                  </button>
                ))}
              </div>
            </div>
          )}
          {grouped && (
            <MatchSummary
              peers={peers}
              filtered={hits}
              ratings={ratings}
              prefs={prefs}
              apply={preference}
              configure={() => configure(true)}
              open={open}
              compare={inspect}
              day={day}
              asOf={asOf}
              limit={() => change({ liquid: true, bounds: { ...filters.bounds, premium: prefs.warning } })}
            />
          )}
          {action.failure && !inspected.length && (
            <div className="sc-inline-error">
              <ErrorLine error={action.failure} />
              {action.retry && (
                <Button onClick={action.retry} disabled={busy || action.busy}>
                  联网核对并继续
                </Button>
              )}
            </div>
          )}
          <Table
            visible={visible}
            kind={kind}
            ordered={rows}
            all={items.length}
            ratings={ratings}
            weights={prefs.weights}
            day={day}
            asOf={asOf}
            watch={watch}
            star={star}
            counts={groups}
            activeGroup={filters.peer}
            peer={peer}
            selected={compare.chosen}
            toggle={compare.toggle}
            open={open}
            basket={basket.chosen}
            add={add}
            reset={reset}
            tab={tab}
            choose={(name) => {
              choose(name)
              changeSort(null)
            }}
            sort={sorting}
            changeSort={changeSort}
          />
          <p className="sc-summary">
            {etf
              ? "折溢价按同一快照或同一收盘日分别展示。跨境参考净值可能滞后。"
              : "财务金额为人民币，行情按交易币种显示。沪市 B 股为美元，深市 B 股为港元。"}{" "}
            ≈ 为估算，缺失值以 — 显示。{!grouped && etf && "匹配分仅在同组内计算。"}
            <button onClick={() => manage(true)}>数据口径与来源</button>
          </p>
          <Tray
            basket={basket}
            compare={compare}
            rows={all}
            busy={busy || action.busy}
            select={(s) => {
              if (bySymbol.has(s)) open(s)
              else p.read?.({ symbols: [s], from: kind })
            }}
            study={(s) => action.deep(s, s.every((code) => all.get(code)?.kind === "etf") ? "lab" : "mixed")}
            show={(s) => {
              if (s.every((code) => bySymbol.has(code))) inspect(s)
              else p.read?.({ symbols: s, from: kind })
            }}
          />
          {visible && selected.length > 0 && selected.length === inspected.length && (
            <Suspense fallback={<div role="status">载入行情详情…</div>}>
              <Inspect
                key={inspected.join()}
                metrics={metrics}
                all={bySymbol}
                items={selected}
                close={() => {
                  const goBack = peek.current
                  close()
                  if (goBack) window.history.back()
                }}
                prefs={prefs}
                ratings={detailRatings}
                configure={() => configure(true)}
                deep={action.deep}
                busy={action.busy}
                failure={action.failure}
                retry={action.retry}
                sync={sync}
                syncing={busy}
                watch={watch}
                star={star}
                peer={peer}
                reload={reload}
                day={day}
                asOf={asOf}
                add={add}
                basket={basket.chosen.filter((code) => bySymbol.has(code))}
                move={
                  position >= 0 && rows.length > 1
                    ? (offset) => open(rows[(position + offset + rows.length) % rows.length].symbol, metrics)
                    : undefined
                }
              />
            </Suspense>
          )}
        </>
      )}
      {visible && settings && (
        <Assumptions prefs={prefs} apply={preference} dismiss={() => configure(false)} />
      )}
      {visible && center && <DataCenter board={board} asOf={asOf} actions={p} close={() => manage(false)} />}
    </div>
  )
}
