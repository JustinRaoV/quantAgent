import { studyable } from "./Selection"
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { useInspector } from "../Inspector"
import { Preview } from "./Preview"
import { MetricUpdate } from "./MetricUpdate"
import { Spark } from "./Spark"
import "./preview.css"
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  Columns3,
  List,
  Table2,
  ChevronLeft,
  ChevronRight,
  Download,
  Layers,
  Plus,
  Star,
} from "lucide-react"
import { Button, IconButton, useNarrow } from "../ui"
import { tone } from "../markets/model"
import {
  colored,
  countText,
  eligibility,
  exportRows,
  groupKey,
  groups,
  iso,
  labels,
  printed,
  type Column,
  type Kind,
  type Ratings,
  type Security,
  type Sync,
} from "./model"
import { EmptyList } from "./Filters"
import { ColumnEditor, favorites, useColumns, withDates } from "./Columns"

const notes: Partial<Record<Column, string>> = {
  price: "行情快照，可能延迟。按各自交易币种展示",
  trend: "最近 21 个交易日，按 20 日收益排序",
  pe: "行情源滚动市盈率，亏损值保留",
  pb: "行情源市净率",
  cost: "年化管理费和托管费之和，不含经纪佣金、交易及其他费用",
  rank: "最近最多 250 个可配对日的历史分位",
  p50: "最近最多 250 个配对日的折溢价中位数",
  abs20: "最近 20 个配对日的绝对折溢价中位数",
  marketValue: "最新价 × 场内份额，与基金披露的净资产口径不同",
  amount: "当日快照成交额，按交易币种展示。北交所部分股票含盘后大宗交易，点开标的可查看拆分",
  med20: "近 20 个交易日，以每日收盘价 × 成交量估算",
  avg20: "近 20 个交易日，以每日收盘价 × 成交量估算",
  spread: "(卖一 − 买一) / 买卖中间价 × 10,000。1 bp = 0.01%",
  premium: "最新价相对同一快照的参考净值，跨境品种可能滞后",
  pair: "同一交易日的收盘价相对单位净值，跳过折算日",
  roe: "最新报告期的累计加权净资产收益率，未年化",
  r250: "250 个日收益，ETF 按分红再投资，股票按前复权",
  drawdown: "最近 250 个日收益区间内，从峰值到谷底的最大跌幅",
  volatility: "最近 250 个日收益的样本标准差年化",
  score: "同跟踪标的、相同管理方式内评分。点击数字看明细",
}

type ColumnSort = { key: Column; desc: boolean }
export type Sorting = ColumnSort | null
interface TableProps {
  visible: boolean
  kind: Kind
  ordered: Security[]
  all: number
  ratings: Ratings
  weights: readonly number[]
  tab: string
  choose: (tab: string) => void
  changeSort: (sort: Sorting) => void
  sort: ColumnSort
  day: string
  asOf: string
  watch: Set<string>
  star: (r: Security) => void
  counts: Map<string, Security[]>
  activeGroup: string
  peer: (r: Security) => void
  selected: string[]
  toggle: (s: string) => void
  open: (s: string, metrics?: boolean) => void
  basket: string[]
  add: (r: Security) => void
  sync?: Sync
  hasReports: boolean
  reset: () => void
}
export function Table(p: TableProps) {
  const { kind, ordered: rows, tab, sort, ratings } = p
  const etf = kind === "etf"
  const pane = useInspector({
    id: "preview-" + kind,
    label: "行情预览",
    main: 546,
    min: 314,
    max: 504,
    initial: 374,
    breakpoint: 1010,
    defaultOpen: tab === "行情",
  })
  const [active, highlight] = useState("")
  const [months, period] = useState(3)
  const small = useNarrow(620)
  const [custom, setCustom] = useColumns(kind)
  const [editor, edit] = useState(false)
  const [full, setFull] = useState(() => localStorage.getItem("qa-phone-grid") === "yes")
  const list = small && !full && tab === "行情"
  const [num, setNum] = useState(1),
    [size, pageSize] = useState(40)
  const table = useRef<HTMLDivElement>(null)
  const pages = Math.ceil(rows.length / size)
  const page = Math.min(pages, num)
  const start = Math.max(0, (page - 1) * size)
  const subset = useMemo(() => rows.slice(start, start + size), [rows, start, size])
  const current = subset.find((r) => r.symbol === active) ?? subset[0]
  const pendingRow = useRef("")
  function point(r: Security) {
    highlight(r.symbol)
  }
  function read(r: Security) {
    point(r)
    pendingRow.current = r.symbol
    p.open(r.symbol)
  }
  function move(e: KeyboardEvent<HTMLDivElement>) {
    if (list || e.nativeEvent.isComposing || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !current)
      return
    const target = e.target as HTMLElement
    if (target !== e.currentTarget && !target.closest(".sc-name")) return
    if (e.key === "Enter") {
      e.preventDefault()
      read(current)
      return
    }
    if (e.key === " ") {
      e.preventDefault()
      if (!e.repeat && (p.selected.includes(current.symbol) || p.selected.length < 6))
        p.toggle(current.symbol)
      return
    }
    const i = start + subset.indexOf(current)
    const jump = Math.max(
      1,
      Math.floor(
        e.currentTarget.clientHeight / (e.currentTarget.querySelector("tbody tr")?.clientHeight || 44),
      ) - 1,
    )
    const n: Record<string, number> = {
      ArrowDown: i + 1,
      ArrowUp: i - 1,
      Home: start,
      End: start + subset.length - 1,
      PageDown: i + jump,
      PageUp: i - jump,
    }
    if (!Object.hasOwn(n, e.key)) return
    e.preventDefault()
    const to = Math.max(0, Math.min(rows.length - 1, n[e.key]))
    const destination = rows[to]
    point(destination)
    const nextPage = Math.floor(to / size) + 1
    if (nextPage !== page) {
      pendingRow.current = destination.symbol
      setNum(nextPage)
    } else focusRow(e.currentTarget, to - start)
  }
  function focusRow(container: HTMLDivElement, index: number) {
    const next = container.querySelectorAll<HTMLButtonElement>("tbody .sc-name")[index]
    next?.focus({ preventScroll: true })
    const row = next?.closest("tr")
    if (!row) return
    const { top, bottom } = container.getBoundingClientRect()
    const rect = row.getBoundingClientRect()
    const header = container.querySelector("thead")?.getBoundingClientRect().height ?? 0
    if (rect.top < top + header) container.scrollTop += rect.top - top - header
    else if (rect.bottom > bottom) container.scrollTop += rect.bottom - bottom
  }
  const columns: Column[] = [
    ...(ratings.size ? ["score" as const] : []),
    ...(tab === favorites ? withDates(custom) : groups[kind][tab]),
  ]
  // A fresh quote object, starring a row or returning from Detail must
  // not reset the page when the ordered set is unchanged.
  const sequence = useMemo(() => rows.map((r) => r.symbol).join(","), [rows])
  useEffect(() => {
    setNum(1)
  }, [sequence, size])
  useLayoutEffect(() => {
    if (table.current) table.current.scrollTop = 0
  }, [sequence, size, page])
  useLayoutEffect(() => {
    if (!p.visible || !table.current || !pendingRow.current) return
    const index = subset.findIndex((r) => r.symbol === pendingRow.current)
    pendingRow.current = ""
    if (index !== -1) focusRow(table.current, index)
  }, [p.visible, page, subset])
  useEffect(() => {
    if (table.current) table.current.scrollLeft = 0
  }, [tab])
  function go(n: number) {
    setNum(n)
    if (table.current && table.current.getBoundingClientRect().top < 55)
      table.current.scrollIntoView({ block: "start" })
  }
  function header(k: Column) {
    const sorted = sort.key === k
    const Arrow = sorted ? (sort.desc ? ArrowDown : ArrowUp) : ArrowUpDown
    return (
      <th
        key={k}
        data-col={k}
        scope="col"
        aria-sort={sorted ? (sort.desc ? "descending" : "ascending") : "none"}
      >
        <button
          type="button"
          title={notes[k] || labels[k]}
          onClick={() =>
            p.changeSort({
              key: k,
              desc: sorted
                ? !sort.desc
                : ![
                    "name",
                    "cost",
                    "fee",
                    "custody",
                    "spread",
                    "abs20",
                    "volatility",
                    "tracker",
                    "industry",
                    "manager",
                    "pe",
                    "pb",
                  ].includes(k),
            })
          }
        >
          {k === "name" ? "名称 / 代码" : labels[k]}
          <Arrow />
        </button>
      </th>
    )
  }
  function cell(r: Security, k: Column) {
    if (k === "trend")
      return (
        <td key={k} data-col={k}>
          <Spark r={r} />
        </td>
      )
    if (k === "score")
      return (
        <td
          key={k}
          data-col={k}
          title={ratings.has(r.symbol) ? "查看同组各项得分" : eligibility(r, p.asOf, p.day)}
        >
          <button className="sc-points" onClick={() => p.open(r.symbol, true)}>
            {printed(r, k, ratings)}
          </button>
        </td>
      )
    const value = r[k]
    const title =
      k === "at"
        ? r.at
        : k === "amount" && r.amountIssue
          ? "量价待核对"
          : k === "size" && r.sizeDay
            ? "截至 " + r.sizeDay
            : ["r5", "r20", "r60", "r120", "r250", "drawdown", "volatility"].includes(k)
              ? "日线截至 " + (r.end || "暂无")
              : k === "pair"
                ? r.pairDay
                : typeof value === "number"
                  ? String(value)
                  : typeof value === "string"
                    ? value
                    : undefined
    const cut = k === "tracker" || k === "manager" || k === "industry"
    const text = k === "pct" && r.traded === false ? "无成交" : printed(r, k)
    return (
      <td
        data-col={k}
        key={k}
        title={title}
        className={
          text === "—" || text === "无成交"
            ? "sc-null"
            : colored.has(k)
              ? tone(value as number)
              : k === "price"
                ? "sc-last"
                : ""
        }
      >
        {cut ? <span className="sc-clip">{text}</span> : text}
      </td>
    )
  }
  return (
    <section className="card sc-results" aria-label="筛选结果">
      <div className="sc-table-nav">
        <div className="m-nav" aria-label="指标分组">
          {[...Object.keys(groups[kind]), favorites].map((name) => (
            <button key={name} aria-pressed={name === tab} onClick={() => p.choose(name)}>
              {name}
            </button>
          ))}
        </div>
        <div className="sc-count" aria-live="polite">
          <strong>{countText(rows.length)}</strong> / {countText(p.all)} 只
        </div>
        {small && (
          <IconButton
            title={list ? "切换到表格" : "切换到列表"}
            onClick={() => {
              if (!list) p.choose("行情")
              localStorage.setItem("qa-phone-grid", list ? "yes" : "no")
              setFull(list)
            }}
          >
            {list ? <Table2 /> : <List />}
          </IconButton>
        )}
        {!!rows.length && pane.toggle}
        <IconButton title="自定义常看指标" aria-haspopup="dialog" onClick={() => edit(true)}>
          <Columns3 />
        </IconButton>
        <Button
          className="sc-export"
          tone="quiet"
          aria-label="导出 CSV"
          title="导出全部命中结果与各组指标"
          disabled={!rows.length}
          onClick={() => exportRows(rows, kind, ratings, p.day, p.weights)}
        >
          <Download />
          <span>导出 CSV</span>
        </Button>
      </div>
      <MetricUpdate
        page={subset}
        selected={p.selected}
        tab={tab}
        day={p.day}
        sync={p.sync}
        hasReports={p.hasReports}
      />
      {!rows.length ? (
        <EmptyList reset={p.reset} />
      ) : (
        <div className="sc-split" {...pane.layout}>
          <div className="sc-primary">
            <div
              className="sc-scrollbox"
              tabIndex={0}
              ref={table}
              role="region"
              aria-label="全市场行情表"
              aria-description={list ? undefined : "方向键切换标的，空格勾选对比，回车打开详情"}
              onKeyDown={move}
            >
              {list ? (
                <WatchRows p={p} subset={subset} />
              ) : (
                <table
                  className="sc-table"
                  data-glance={pane.open && tab === "行情" ? (ratings.size ? "ratings" : "quote") : undefined}
                >
                  <thead>
                    <tr>
                      {header("name")}
                      {columns.map(header)}
                    </tr>
                  </thead>
                  <tbody>
                    {subset.map((r) => {
                      const checked = p.selected.includes(r.symbol)
                      const starred = p.watch.has(r.symbol)
                      const kept = p.basket.includes(r.symbol)
                      const k = groupKey(r),
                        total = k ? p.counts.get(k)?.length : 0
                      const peers = etf ? "同指数" : "同行"
                      const label = "待回测 "
                      const stale = r.at && iso(r.at) !== p.asOf
                      return (
                        <tr
                          key={r.symbol}
                          className={checked ? "selected" : ""}
                          data-focused={r === current ? "" : undefined}
                          onClick={(e) => {
                            if (
                              (e.target as Element).closest("a,button,input,select") ||
                              window.getSelection()?.type === "Range"
                            )
                              return
                            point(r)
                            e.currentTarget
                              .querySelector<HTMLButtonElement>(".sc-name")
                              ?.focus({ preventScroll: true })
                          }}
                        >
                          <th scope="row">
                            <div className="sc-symbol">
                              <input
                                type="checkbox"
                                aria-label={"对比 " + r.symbol}
                                checked={checked}
                                disabled={!checked && p.selected.length >= 6}
                                onChange={() => p.toggle(r.symbol)}
                              />
                              <IconButton
                                title={(starred ? "移出自选 " : "加入自选 ") + r.symbol}
                                onClick={() => p.star(r)}
                              >
                                <Star
                                  className={starred ? "sc-favorite" : ""}
                                  fill={starred ? "currentColor" : "none"}
                                />
                              </IconButton>
                              <button
                                type="button"
                                className="sc-name"
                                onFocus={() => point(r)}
                                aria-current={r === current ? "true" : undefined}
                                onClickCapture={() => point(r)}
                                title={[r.full || r.company || r.name, r.tracker || r.industry, r.symbol]
                                  .filter(Boolean)
                                  .join(" · ")}
                                onClick={() => read(r)}
                              >
                                <b>{r.name}</b>
                                <small>
                                  {r.symbol}
                                  {r.currency !== "CNY" ? " · " + r.currency : ""}
                                  {stale
                                    ? " · 非最新"
                                    : r.amountIssue
                                      ? " · 量额异常"
                                      : r.blockVolume
                                        ? " · 含大宗"
                                        : !r.price
                                          ? " · 缺行情"
                                          : ""}
                                </small>
                              </button>
                              {total && total > 1 && !(k === p.activeGroup && total === rows.length) ? (
                                <button
                                  type="button"
                                  className="sc-peer"
                                  title={(r.tracker || r.industry) + " · " + total + " 只"}
                                  aria-label={peers + " " + total + " 只 " + r.symbol}
                                  onClick={() => p.peer(r)}
                                >
                                  {peers} {total}
                                </button>
                              ) : null}
                              {studyable(r) && (
                                <IconButton
                                  title={(kept ? "移出" : "加入") + label + r.symbol}
                                  onClick={() => p.add(r)}
                                >
                                  {kept ? <Check className="sc-kept" /> : <Plus />}
                                </IconButton>
                              )}
                            </div>
                          </th>
                          {columns.map((key) => cell(r, key))}
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}
            </div>
            <div className="sc-pages">
              <span>
                {countText(start + 1)}–{countText(start + subset.length)} / {countText(rows.length)}
              </span>
              <select value={size} aria-label="每页数量" onChange={(e) => pageSize(Number(e.target.value))}>
                {[20, 40, 80, 120].map((n) => (
                  <option key={n} value={n}>
                    {n} 只 / 页
                  </option>
                ))}
              </select>
              <span className="sc-tips">
                <Layers />
                {pane.open
                  ? "↑ ↓ 预览 · 空格对比 · 回车看详情"
                  : etf
                    ? "空格对比 · 回车看详情 · ＋ 加入待回测"
                    : "空格对比 · 回车看详情 · 点击同行查看同业公司"}
              </span>
              <IconButton title="上一页" disabled={page <= 1} onClick={() => go(page - 1)}>
                <ChevronLeft />
              </IconButton>
              <select value={page} aria-label="跳转到页" onChange={(e) => go(Number(e.target.value))}>
                {Array.from({ length: pages }, (_, i) => (
                  <option key={i} value={i + 1}>
                    {i + 1} / {pages}
                  </option>
                ))}
              </select>
              <IconButton title="下一页" disabled={page === pages} onClick={() => go(page + 1)}>
                <ChevronRight />
              </IconButton>
            </div>
          </div>
          {pane.divider}
          {pane.open && p.visible && current && (
            <Preview
              key={current.symbol}
              row={current}
              history={p.sync ? (symbol) => void p.sync?.("history", [symbol]) : undefined}
              asOf={p.asOf}
              starred={p.watch.has(current.symbol)}
              months={months}
              period={period}
              star={() => p.star(current)}
              open={() => p.open(current.symbol)}
            />
          )}
        </div>
      )}
      {editor && (
        <ColumnEditor
          kind={kind}
          initial={custom}
          close={() => edit(false)}
          save={(next) => {
            setCustom(next)
            edit(false)
            p.choose(favorites)
            requestAnimationFrame(() => {
              const bar = table.current?.closest(".sc-results")?.querySelector(".m-nav")
              if (bar) bar.scrollLeft = bar.scrollWidth
            })
          }}
        />
      )}
    </section>
  )
}

// A fixed-width list for phones. Keep the comparison checkboxes, stale
// snapshot markers and per-security shortcuts from the full table.
function WatchRows({ p, subset }: { p: TableProps; subset: Security[] }) {
  const etf = p.kind === "etf"
  const metrics: Column[] = etf
    ? ["pct", "r20", "premium", "cost", "amount", "indexPE"]
    : ["pct", "r20", "amount", "pe", "pb", "turnover"]
  const [metric, setMetric] = useState<Column>(() => {
    const saved = localStorage.getItem("qa-quote-" + p.kind) as Column
    return metrics.includes(saved) ? saved : "pct"
  })
  const sorting: Column[] = [...(p.ratings.size ? ["score" as const] : []), "price", "name", ...metrics]
  return (
    <table className="sc-list">
      <colgroup>
        <col />
        <col style={{ width: "21%" }} />
        <col style={{ width: "23%" }} />
        <col style={{ width: "10%" }} />
      </colgroup>
      <thead>
        <tr>
          <th scope="col">
            <div className="sc-list-head">
              <select
                aria-label="列表排序指标"
                value={p.sort.key}
                onChange={(e) => p.changeSort({ key: e.target.value as Column, desc: p.sort.desc })}
              >
                {sorting.map((k) => (
                  <option key={k} value={k}>
                    {labels[k]}
                  </option>
                ))}
              </select>
              <IconButton
                title={p.sort.desc ? "切换为升序" : "切换为降序"}
                onClick={() => p.changeSort({ ...p.sort, desc: !p.sort.desc })}
              >
                {p.sort.desc ? <ArrowDown /> : <ArrowUp />}
              </IconButton>
            </div>
          </th>
          <th scope="col">近 20 日</th>
          <th scope="col" colSpan={2}>
            <select
              aria-label="列表显示指标"
              value={metric}
              onChange={(e) => {
                const next = e.target.value as Column
                localStorage.setItem("qa-quote-" + p.kind, next)
                setMetric(next)
              }}
            >
              {metrics.map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
          </th>
        </tr>
      </thead>
      <tbody>
        {subset.map((r) => {
          const checked = p.selected.includes(r.symbol)
          const starred = p.watch.has(r.symbol)
          const k = groupKey(r),
            total = k ? p.counts.get(k)?.length : 0
          const q = r[metric as keyof Security]
          const value = metric === "pct" && r.traded === false ? "无成交" : printed(r, metric)
          const hint =
            r.at && iso(r.at) !== p.asOf
              ? "非最新"
              : r.amountIssue
                ? "量额异常"
                : r.blockVolume
                  ? "含大宗"
                  : !r.price
                    ? "缺行情"
                    : null
          return (
            <tr key={r.symbol} className={checked ? "selected" : ""}>
              <th scope="row">
                <div className="sc-row-head">
                  <label>
                    <input
                      type="checkbox"
                      aria-label={"对比 " + r.symbol}
                      checked={checked}
                      disabled={!checked && p.selected.length >= 6}
                      onChange={() => p.toggle(r.symbol)}
                    />
                  </label>
                  <button className="sc-list-name" type="button" onClick={() => p.open(r.symbol)}>
                    <b>{r.name}</b>
                    <small>
                      {r.symbol}
                      {r.currency !== "CNY" && " · " + r.currency}
                    </small>
                    {hint && <small className="sc-alert">{hint}</small>}
                  </button>
                </div>
              </th>
              <td>
                <button
                  className="sc-list-trend"
                  type="button"
                  aria-label={
                    total && total > 1
                      ? (etf ? "同指数 " : "同行 ") + total + " 只 " + r.symbol
                      : "查看走势 " + r.symbol
                  }
                  onClick={() => (total && total > 1 ? p.peer(r) : p.open(r.symbol))}
                >
                  <Spark r={r} />
                  {total && total > 1 ? (
                    <small>
                      {etf ? "同指数" : "同行"} {total}
                    </small>
                  ) : null}
                </button>
              </td>
              <td>
                <button
                  className="sc-list-price"
                  type="button"
                  onClick={() => p.open(r.symbol, metric !== "pct" && metric !== "r20")}
                >
                  <strong>{printed(r, "price")}</strong>
                  <span
                    className={
                      colored.has(metric) && typeof q === "number" && value !== "无成交" ? tone(q) : ""
                    }
                  >
                    {value}
                  </span>
                </button>
              </td>
              <td>
                <IconButton
                  title={(starred ? "移出自选 " : "加入自选 ") + r.symbol}
                  onClick={() => p.star(r)}
                >
                  <Star fill={starred ? "currentColor" : "none"} className={starred ? "sc-favorite" : ""} />
                </IconButton>
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
