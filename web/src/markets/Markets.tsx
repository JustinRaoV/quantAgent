import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react"
import {
  Globe2,
  BellPlus,
  Bot,
  ChartCandlestick,
  ChevronRight,
  PieChart,
  Search,
  ChevronDown,
  Database,
  FolderSync,
  LoaderCircle,
  Plus,
  RefreshCw,
  X,
} from "lucide-react"
import { api, err, fmt, listedTicker, researchable } from "../data"
import { Button, ErrorLine, Header, Hint, useDesk, useAction } from "../ui"
import { FundPicker } from "../lab/Editor"
import { Trend } from "./Trend"
import { Facts, Insight, Monitor, type InfoPage } from "./Insight"
import { Favorite, Universe } from "./Universe"
import {
  limit,
  peerKey,
  sign,
  stamp,
  stillCurrent,
  studyFrom,
  tone,
  wideNumber,
  type Update,
  type Board,
  type ChartMode,
  type Detail,
  type FieldKey,
  type Item,
  type Scope,
} from "./model"

const Holdings = lazy(() => import("./Holdings"))
export interface MarketRequest {
  screen?: "stock" | "etf" | "detail"
  peek?: boolean
  symbol?: string
  compare?: string[]
  scope?: "持仓" | "计划"
}
type Task = "quotes" | "funds" | "indicator"
const findDefault = (items: Item[]) =>
  items.find((q) => q.symbol === sessionStorage.getItem("qa-market-active")) ?? items[0]

function useDetails(items: Item[], visible: boolean) {
  const cache = useRef(new Map<string, Detail>())
  const [bundle, change] = useState<{ requested: Item[]; result: Detail[] }>({ requested: [], result: [] })
  const { result, requested } = bundle
  const [error, fail] = useState("")
  const [attempt, retry] = useState(0)
  useEffect(() => {
    if (!visible || !items.length) return
    let cancelled = false
    fail("")
    void Promise.all(
      items.map(async (item) => {
        const existing = cache.current.get(item.symbol)
        if (existing && stillCurrent(item, existing.item)) return existing
        const next = await api<Detail>("markets/" + item.symbol)
        if (!cancelled) {
          if (cache.current.size >= 10) cache.current.delete(cache.current.keys().next().value!)
          cache.current.set(item.symbol, next)
        }
        return next
      }),
    )
      .then((rows) => {
        if (!cancelled) change({ requested: items, result: rows })
      })
      .catch((e) => {
        if (!cancelled) fail(err(e))
      })
    return () => {
      cancelled = true
    }
  }, [items, visible, attempt])
  const loading =
    items.length !== result.length ||
    items.some((q, i) => requested[i]?.symbol !== q.symbol || !stillCurrent(q, requested[i]))
  return { result, error, loading, retry: () => retry((i) => i + 1) }
}

function UpdateMenu({
  one,
  watch,
  selection,
  all,
  task,
  refresh,
}: {
  one: string
  watch: string[]
  selection: string[]
  all: string[]
  task: string
  refresh: (symbols: string[], kind: Task) => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [on, toggle] = useState(false)
  useEffect(() => {
    if (!on) return
    const off = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) toggle(false)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") toggle(false)
    }
    window.addEventListener("pointerdown", off)
    window.addEventListener("keydown", esc)
    return () => {
      window.removeEventListener("pointerdown", off)
      window.removeEventListener("keydown", esc)
    }
  }, [on])
  const opt = (title: string, symbols: string[], kind: Task = "funds") => (
    <button
      type="button"
      disabled={!symbols.length}
      onClick={() => {
        toggle(false)
        refresh(symbols, kind)
      }}
    >
      {title}
      <span>{symbols.length} 只</span>
    </button>
  )
  return (
    <div className="m-update" ref={ref}>
      <Button tone="solid" busy={!!task} onClick={() => refresh(all, "quotes")}>
        {!task && <RefreshCw />}
        {task ? "更新中" : "更新快照"}
      </Button>
      <button
        type="button"
        className="m-more"
        aria-expanded={on}
        aria-label="更多更新方式"
        title="更多更新方式"
        disabled={!!task}
        onClick={() => toggle(!on)}
      >
        <ChevronDown />
      </button>
      {on && (
        <div className="m-menu">
          <b>更新日线、净值、估值、重仓和公告</b>
          {opt("当前标的 " + one.slice(0, 6), [one])}
          {opt("更新所选", selection)}
          {opt("更新自选", watch)}
          {opt("更新全部资料", all)}
          <hr />
          {opt("仅更新估值与参考", all, "indicator")}
          <small>联网查询公开市场数据，仅发送公开代码及日期。</small>
        </div>
      )}
    </div>
  )
}
function Headline({
  q,
  watch,
  busy,
  star,
  search,
  alert,
}: {
  alert: () => void
  q: Item
  watch: string[]
  busy: boolean
  star: (q: Item) => void
  search: () => void
}) {
  return (
    <div className="m-headline">
      <div className="m-head-group">
        <div className="m-symbol">
          <h2>
            <button type="button" onClick={search}>
              <span className="sr-only">切换标的，当前 </span>
              <b title={q.name}>{q.name}</b> <span>{q.symbol}</span>
              <ChevronDown />
            </button>
          </h2>
          <div className="m-mini-actions">
            <Favorite q={q} watch={watch} busy={busy} toggle={star} />
            <button
              className="m-monitor"
              type="button"
              aria-label="设置折溢价提醒"
              title="设置折溢价提醒"
              onClick={alert}
            >
              <BellPlus />
            </button>
          </div>
        </div>
        <div className="m-quote">
          <strong>{fmt(q.price, 3)}</strong>
          <b className={tone(q.change)}>{sign(q.change, 3, "")}</b>
          <b className={tone(q.pct)}>{sign(q.pct)}</b>
        </div>
      </div>
      <dl className="m-ohlc">
        <div>
          <dt>开盘</dt>
          <dd>{fmt(q.open, 3)}</dd>
        </div>
        <div>
          <dt>最高</dt>
          <dd className={tone(q.high == null ? null : Number(q.high) - Number(q.previous))}>
            {fmt(q.high, 3)}
          </dd>
        </div>
        <div>
          <dt>最低</dt>
          <dd className={tone(q.low == null ? null : Number(q.low) - Number(q.previous))}>{fmt(q.low, 3)}</dd>
        </div>
        <div>
          <dt>成交额</dt>
          <dd>{wideNumber(q.amount)}</dd>
        </div>
      </dl>
    </div>
  )
}
function FirstRun({
  load,
  browse,
  search,
  disabled,
  registered,
}: {
  load: () => void
  browse: () => void
  search: () => void
  disabled: boolean
  registered: boolean
}) {
  const { data, navigate, open } = useDesk()
  const actions = [
    {
      icon: ChartCandlestick,
      title: registered ? "打开全市场筛选" : "联网同步全市场",
      caption: registered
        ? "筛选沪深 ETF 和沪深北股票，查看同类标的。"
        : "下载沪深 ETF、沪深北股票的名单、报价和最新财报。历史日线可按需补齐。",
      action: browse,
    },
    {
      icon: Search,
      title: "查找一只 ETF",
      caption: "按名称或代码查找，选择后再下载日线、净值和持仓披露。",
      action: search,
    },
    {
      icon: PieChart,
      title: "先看四类资产",
      caption: "联网读取纳指、场内黄金、人民币国债（511010）和红利低波 ETF。",
      action: load,
    },
  ]
  return (
    <section className="m-intro" aria-labelledby="market-setup-title">
      <div className="m-intro-lead">
        <h2 id="market-setup-title">建立本机行情库</h2>
        <p>暂未下载深度行情。选择需要的公开数据，或先离线记账。</p>
      </div>
      <div className="m-options">
        {actions.map(({ icon: Icon, title, caption, action }) => (
          <button key={title} type="button" disabled={disabled} onClick={action}>
            <Icon aria-hidden="true" />
            <span>
              <b>{title}</b>
              <small>{caption}</small>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        ))}
      </div>
      <div className="m-intro-offline">
        <Button
          tone="link"
          onClick={() => {
            navigate("账户持仓")
            if (!data.portfolio.accounts.length) open({ name: "newAccount" })
          }}
        >
          {data.portfolio.accounts.length ? "查看账户持仓" : "添加第一个账户"}
        </Button>
        <Button tone="link" onClick={() => navigate("月度调仓")}>
          {data.strategies.length ? "查看月度计划" : "制定月度计划"}
        </Button>
      </div>
    </section>
  )
}

export function Markets({
  visible,
  request,
  tabs,
  browse,
  registered,
}: {
  visible: boolean
  request?: MarketRequest
  tabs?: React.ReactNode
  registered: boolean
  browse: () => void
}) {
  const { data, notify, navigate, open, ask } = useDesk()
  const { busy: asking, run: submit, error: reviewError } = useAction()
  const [monitor, setMonitor] = useState(false)
  const [board, put] = useState<Board>()
  const [symbol, pick] = useState("")
  const [mode, setMode] = useState<ChartMode>("price")
  const [scope, setScope] = useState<Scope>("全部")
  const [group, setGroup] = useState<FieldKey>("price")
  const [query, setQuery] = useState("")
  const [selected, choose] = useState<string[]>([])
  const [task, progress] = useState("")
  const [problem, fail] = useState("")
  const [issues, warn] = useState<string[]>([])
  const [starBusy, mark] = useState(false)
  const [search, find] = useState<string | null>(null)
  const [info, show] = useState<InfoPage>()
  const [reports, setReports] = useState(false)
  const gate = useRef(false),
    stop = useRef(false),
    order = useRef(0)
  const owned = useMemo(
    () => [...new Set(data.portfolio.positions.filter(researchable).map((p) => p.symbol))],
    [data.portfolio.positions],
  )
  const planned = useMemo(
    () => [...new Set(data.strategy.routes.map((t) => t.symbol).filter(listedTicker))],
    [data.strategy.routes],
  )
  const seen = useRef<MarketRequest>(undefined)
  const [ready, setReady] = useState<MarketRequest>()
  const lastSnapshot = data.runs.find(
    (r) => r.request.mode === "etf" && r.request.online && r.finished,
  )?.finished
  const read = useCallback(async () => {
    const id = ++order.current
    const next = await api<Board>("markets")
    if (id !== order.current) return
    put(next)
    setReady(request)
    choose((sel) => sel.filter((s) => next.items.some((q) => q.symbol === s)))
    pick((s) => next.items.find((q) => q.symbol === s)?.symbol || findDefault(next.items)?.symbol || "")
    return next
  }, [request])
  useEffect(() => {
    if (!visible) {
      show(undefined)
      find(null)
      setMonitor(false)
      setReports(false)
      return
    }
    void read().catch((e) => fail(err(e)))
    const reread = () => {
      if (!gate.current) void read().catch((e) => fail(err(e)))
    }
    window.addEventListener("focus", reread)
    window.addEventListener("qa-reference-updated", reread)
    return () => {
      window.removeEventListener("focus", reread)
      window.removeEventListener("qa-reference-updated", reread)
    }
  }, [visible, read, lastSnapshot])
  useEffect(() => {
    if (!visible || !request || !board || seen.current === request || ready !== request) return
    seen.current = request
    if (request.scope) {
      activateScope(request.scope)
      return
    }
    const q = board.items.find((q) => q.symbol === request.symbol)
    if (q) {
      focus(q, true)
      if (request.compare?.length && request.compare.length > 1) {
        const list = request.compare.filter((s) => board.items.some((row) => row.symbol === s))
        if (list.length === request.compare.length) {
          choose(list)
          setScope("已选")
          setMode("compare")
        } else fail("部分历史标的尚未下载，暂时只显示首只。")
      }
    } else find(request.symbol ?? "")
  }, [visible, request, board, ready])
  const tracked = scope === "计划" ? planned : scope === "持仓" ? owned : null
  const available = tracked ? board?.items.filter((q) => tracked.includes(q.symbol)) : board?.items
  const primary = available?.find((row) => row.symbol === symbol) ?? available?.[0]
  const comparison = useMemo(
    () => selected.map((s) => board?.items.find((q) => q.symbol === s)).filter((q): q is Item => !!q),
    [selected, board],
  )
  const together =
    mode === "compare" &&
    comparison.length > 1 &&
    (!tracked || comparison.every((q) => tracked.includes(q.symbol)))
  const current = together ? comparison[0] : primary
  const wanted = useMemo(
    () => (together ? comparison : primary ? [primary] : []),
    [together, comparison, primary],
  )
  const details = useDetails(wanted, visible)
  const single = details.loading ? undefined : details.result[0]
  const peers = useMemo(() => {
    const key = primary && peerKey(primary)
    if (!key || !primary || !board) return []
    return [primary, ...board.items.filter((i) => i.symbol !== primary.symbol && peerKey(i) === key)]
  }, [primary, board])
  const chart = useRef<HTMLDivElement>(null)
  const scroll = () =>
    requestAnimationFrame(() => {
      const el = chart.current
      if (el && el.getBoundingClientRect().top < 60) el.scrollIntoView({ block: "start" })
    })
  function select(s: string) {
    pick(s)
    sessionStorage.setItem("qa-market-active", s)
  }
  function focus(q: Item, reset = false) {
    select(q.symbol)
    if (reset) fail("")
    if (
      mode === "compare" ||
      reset ||
      (mode === "valuation" && (q.index === "AU9999" || q.index === "CGB5Y"))
    )
      setMode("price")
    if (reset || (scope === "同标的" && !peerKey(q))) {
      setScope("全部")
      setQuery("")
    }
    show(undefined)
    scroll()
  }
  function activateScope(value: Scope, source = board) {
    setScope(value)
    if (value === "计划" || value === "持仓") {
      const list = value === "计划" ? planned : owned
      const targets = list.filter((s) => source?.items.some((q) => q.symbol === s))
      choose(targets.length <= limit ? targets : [])
      setQuery("")
      setGroup("premium")
      if (targets.length) {
        select(targets[0])
        setMode(targets.length >= 2 && targets.length <= limit ? "compare" : "price")
      } else setMode("price")
      scroll()
    }
  }
  function showPeers() {
    if (!peers.length) return
    choose(peers.slice(0, limit).map((q) => q.symbol))
    if (peers.length > limit) notify("已选前 " + limit + " 只，可在列表更换对比标的。")
    setScope("同标的")
    setGroup("premium")
    setQuery("")
    setMode("compare")
    scroll()
  }
  function change(v: ChartMode) {
    if (v === "compare" && comparison.length < 2 && peers.length > 1) {
      showPeers()
      return
    }
    if (v === "valuation" && (primary?.index === "AU9999" || primary?.index === "CGB5Y")) {
      open({ name: "references", reference: primary.index })
      return
    }
    setMode(v)
    scroll()
  }
  function toggle(q: Item) {
    const list = selected.includes(q.symbol)
      ? selected.filter((x) => x !== q.symbol)
      : [...selected, q.symbol]
    choose(list)
    if (list.length < 2 && mode === "compare") setMode("price")
  }
  function clear() {
    choose([])
    if (scope === "已选" || scope === "同标的") setScope("全部")
    if (mode === "compare") setMode("price")
  }
  async function star(q: Item) {
    if (starBusy || !board) return
    mark(true)
    const watching = !board.watch.includes(q.symbol)
    try {
      const watch = await api<string[]>("markets/watch", { symbol: q.symbol, watching })
      put((previous) => (previous ? { ...previous, watch } : previous))
      localStorage.setItem("qa-watch-updated-etf", String(Date.now()))
      notify(q.name + (watching ? " 已加入自选" : " 已从自选移除"))
    } catch (e) {
      fail(err(e))
    } finally {
      mark(false)
    }
  }
  function backtest() {
    if (!board || !comparison.length) return
    const experiment = studyFrom(comparison, board.items)
    if (experiment.study.start >= experiment.study.end) {
      fail("所选标的没有足够的共同交易区间。")
      return
    }
    navigate("策略工作台")
    open({ name: "revisit", experiment, fromMarket: true })
  }

  async function refresh(symbols: string[], kind: Task, active?: string) {
    if (gate.current || !symbols.length) return
    gate.current = true
    stop.current = false
    fail("")
    warn([])
    show(undefined)
    const errors: string[] = []
    let ok = 0
    const call = async (path: string, body: { symbol: string } | { symbols: string[] }) => {
      try {
        const result = await api<Update>("markets/" + path, body)
        ok += result.updated.length
        errors.push(...result.issues)
      } catch (e) {
        errors.push(("symbol" in body ? body.symbol + " · " : "") + err(e))
      }
    }
    try {
      let targets = symbols
      if (kind === "funds") {
        targets = []
        for (let i = 0; i < symbols.length && !stop.current; i += 2) {
          const pair = symbols.slice(i, i + 2)
          progress("更新公开资料 " + (i + 1) + " / " + symbols.length)
          await Promise.all(pair.map((symbol) => call("fund", { symbol })))
          targets.push(...pair)
          if (symbols.length > 2) await read()
        }
      }
      for (let i = 0; i < targets.length && !stop.current; i += 30) {
        progress(kind === "quotes" ? "正在核对 " + targets.length + " 只行情快照" : "更新标的估值与参考")
        await call(kind === "quotes" ? "quotes" : "indicators", { symbols: targets.slice(i, i + 30) })
      }
      const next = await read()
      const fresh = next?.items.find((q) => q.symbol === active)
      if (fresh) focus(fresh, true)
      else if (
        next &&
        tracked &&
        kind === "funds" &&
        symbols.some((s) => tracked.includes(s) && !board?.items.some((q) => q.symbol === s))
      )
        activateScope(scope, next)
      warn([...new Set(errors)])
      if (stop.current) notify("已停止，保留已通过校验的数据")
      else if (ok) notify("已更新 " + ok + " 组公开数据" + (errors.length ? "，部分资料未更新" : ""))
      else if (!errors.length) notify("没有已核实的估值来源。请先更新基金资料。")
    } catch (e) {
      fail(err(e))
    } finally {
      progress("")
      gate.current = false
    }
  }
  const favorite = board?.watch ?? []
  const all = board?.items.map((q) => q.symbol) ?? []
  const watch = favorite.filter((s) => all.includes(s))
  const missingWatch = favorite.filter((s) => !all.includes(s))
  const missingTracked = (tracked ?? []).filter((s) => !all.includes(s))
  const busy = !!task
  const allInfo = () => {
    if (current) void refresh([current.symbol], "funds")
  }
  const fetchCommon = () => {
    if (board) void refresh(board.universe.slice(0, 4), "funds")
  }
  const openSearch = () => find("")
  const meta = together
    ? "共同交易日 · " + comparison.length + " 只"
    : current
      ? current.at
        ? stamp(current.at) + " 快照"
        : current.day + " 日线"
      : "本机公开资料"
  if (!visible && !board) return null
  return (
    <div className="market">
      <Header
        title="行情与估值"
        meta={
          <>
            {tabs}
            {current && (
              <div
                className={"m-status" + (current.issues.length ? " warn" : "")}
                title={
                  together
                    ? "图表取所选标的的交易日交集"
                    : "北京时间 · 数据可能延迟 · " + stamp(current.fetched.price) + " 读取"
                }
              >
                <i />
                {meta}
                {!together && <span> · 北京时间</span>}
              </div>
            )}
          </>
        }
      >
        <Button
          className="m-review m-references"
          tone="quiet"
          title="市场参考"
          aria-label="市场参考"
          onClick={() => open({ name: "references" })}
        >
          <Globe2 />
          <span>市场参考</span>
        </Button>
        {current && (
          <Button
            className="m-review"
            tone="quiet"
            title="助理复核"
            aria-label="助理复核"
            busy={asking}
            disabled={busy}
            onClick={() =>
              void submit(() =>
                ask({
                  mode: "etf",
                  symbols: wanted.map((i) => i.symbol),
                  online: false,
                  question: together
                    ? "复核所选 " + wanted.length + " 只 ETF 的同日价差与费用"
                    : current.name + " · 折溢价与估值复核",
                }),
              )
            }
          >
            <Bot />
            <span>助理复核</span>
          </Button>
        )}
        {board && (!!board.items.length || !!tracked) && (
          <Button disabled={busy} onClick={openSearch}>
            <Plus />
            添加 ETF
          </Button>
        )}
        {current && (
          <UpdateMenu
            one={current.symbol}
            task={task}
            watch={watch}
            selection={selected}
            all={all}
            refresh={refresh}
          />
        )}
      </Header>
      {busy && (
        <div role="status" className="m-progress">
          <LoaderCircle className="spin" />
          {task}
          <Button
            tone="link"
            onClick={() => {
              stop.current = true
              progress("等待当前请求完成")
            }}
          >
            停止后续更新
          </Button>
        </div>
      )}
      <ErrorLine error={reviewError} />
      {problem && (
        <div className="m-error">
          <ErrorLine error={problem} />
          <Button
            tone="link"
            onClick={() => {
              fail("")
              void read().catch((e) => fail(err(e)))
            }}
          >
            重新读取
          </Button>
        </div>
      )}
      {details.error && (
        <div className="m-error">
          <ErrorLine error={details.error} />
          <Button tone="link" onClick={details.retry}>
            重试图表
          </Button>
        </div>
      )}
      {issues.length > 0 && (
        <div className="m-error">
          <details>
            <summary>{issues.length} 项资料未更新，查看原因</summary>
            {issues.map((it) => (
              <small key={it}>{it}</small>
            ))}
          </details>
          <button type="button" aria-label="关闭更新反馈" onClick={() => warn([])}>
            <X />
          </button>
        </div>
      )}
      {!!board?.invalid.length && (
        <Hint kind="warn">以下日线缓存无法通过校验，请重新获取。{board.invalid.join(" · ")}</Hint>
      )}
      {current?.issues.length ? (
        <Hint kind="warn">
          {current.issues.join("。")}
          <Button disabled={busy} tone="link" onClick={allInfo}>
            更新本只
          </Button>
        </Hint>
      ) : null}
      {!board && !problem && (
        <div className="m-pending" role="status">
          <LoaderCircle className="spin" />
          正在读取本机行情
        </div>
      )}
      {board && tracked && (
        <div className="m-tracked">
          <div>
            <b>{scope === "计划" ? data.strategy.name + " · 计划" : "全部账户 · 持仓"}</b> ·{" "}
            {tracked.length - missingTracked.length} / {tracked.length} 只沪深 ETF
            已有日线。仅用于研究，账户核对价保持原样。
            {missingTracked.length > 0 && (
              <small>尚缺 {missingTracked.join("、")} · 下载仅发送公开代码与日期</small>
            )}
          </div>
          {missingTracked.length > 0 && (
            <Button disabled={busy} onClick={() => refresh(missingTracked, "funds")}>
              下载缺少的资料
            </Button>
          )}
          <Button
            tone="link"
            onClick={() => {
              clear()
              setScope("全部")
            }}
          >
            查看全部
          </Button>
        </div>
      )}
      {board && !board.items.length && !tracked && (
        <FirstRun
          registered={registered}
          load={fetchCommon}
          disabled={busy}
          search={openSearch}
          browse={browse}
        />
      )}
      {board && board.items.length > 0 && (
        <>
          {current && (
            <div ref={chart} className="m-work">
              <section className="card m-chart">
                {together ? (
                  <div className="m-compare-title">
                    <div>
                      <h2>
                        对比走势 <span>{comparison.length} 只 ETF</span>
                      </h2>
                      <small>仅比较共同交易日</small>
                    </div>
                    <Button onClick={backtest}>用所选回测</Button>
                    <Button aria-label="退出对比" onClick={() => setMode("price")}>
                      <X />
                    </Button>
                  </div>
                ) : (
                  <Headline
                    alert={() => setMonitor(true)}
                    q={current}
                    watch={watch}
                    busy={starBusy}
                    star={star}
                    search={openSearch}
                  />
                )}
                <Trend
                  items={details.result}
                  mode={mode === "compare" && !together && tracked ? "price" : mode}
                  change={change}
                  canCompare={comparison.length >= 2}
                  loading={details.loading || !!details.error}
                  info={() => show("数据来源")}
                />
              </section>
              <Insight
                stocks={() => setReports(true)}
                q={current}
                show={show}
                mode={change}
                onPeers={showPeers}
                peers={peers.length}
                comparison={together ? comparison : []}
                details={details.loading || details.error ? [] : details.result}
                open={(q) => focus(q)}
                refresh={allInfo}
                busy={busy}
              />
            </div>
          )}
          <Universe
            items={board.items}
            watch={watch}
            owned={owned}
            planned={planned}
            focus={current ?? board.items[0]}
            checking={starBusy}
            onStar={star}
            selected={selected}
            select={toggle}
            open={(q) => focus(q)}
            peers={peers}
            scope={scope}
            setScope={activateScope}
            group={group}
            setGroup={setGroup}
            compare={() => change("compare")}
            backtest={backtest}
            clear={clear}
            query={query}
            setQuery={setQuery}
          />
          <div className="m-bottom">
            <span>公开行情可能延迟 · 仅供研究</span>
            {missingWatch.length > 0 && (
              <Button disabled={busy} tone="link" onClick={() => refresh(missingWatch, "funds")}>
                补齐 {missingWatch.length} 只自选资料
              </Button>
            )}
            {board.universe.some((symbol) => !all.includes(symbol)) && (
              <Button
                disabled={busy}
                tone="link"
                onClick={() =>
                  refresh(
                    board.universe.filter((s) => !all.includes(s)),
                    "funds",
                  )
                }
              >
                <Database />
                补齐常用 ETF
              </Button>
            )}
            <Button tone="link" disabled={busy} onClick={() => refresh(all, "funds")}>
              <FolderSync />
              更新全部资料
            </Button>
          </div>
        </>
      )}
      {visible && search != null && (
        <FundPicker
          market
          initial={search}
          sources={board?.items ?? []}
          exclude={[]}
          close={() => find(null)}
          select={(fund) => {
            const local = board?.items.find((q) => q.symbol === fund.symbol)
            if (local) focus(local, true)
            else if (gate.current) fail("请先等待当前更新完成。")
            else void refresh([fund.symbol], "funds", fund.symbol)
          }}
        />
      )}
      {visible && reports && current && (
        <Suspense fallback={<LoaderCircle className="spin" aria-label="载入基金持仓" />}>
          <Holdings
            key={wanted.map((q) => q.symbol).join(",")}
            items={wanted}
            close={() => setReports(false)}
            updating={busy}
            update={(symbols) => void refresh(symbols, "funds")}
          />
        </Suspense>
      )}
      {visible && monitor && current && <Monitor q={current} close={() => setMonitor(false)} />}
      {visible && info && single && (
        <Facts detail={single} initial={info} busy={busy} close={() => show(undefined)} refresh={allInfo} />
      )}
    </div>
  )
}
