import { useLayoutEffect, useRef, useState } from "react"
import { ArrowUpDown, Check, Search, Star, X } from "lucide-react"
import { IconButton } from "../ui"
import { tone } from "../markets/model"
import type { DesktopAction, SourceList } from "../desktop"
import { printed, type Security } from "./model"
import { Spark } from "./Spark"

const height = 62

// The browser counterpart to NSTableView. Keep a single focus stop and
// render just the rows around the viewport, even for the full A-share list.
export function QuoteList({
  rows,
  source,
  send,
  search,
  focus,
}: {
  rows: Security[]
  source: SourceList
  send: (command: DesktopAction) => void
  search: React.RefObject<HTMLInputElement | null>
  focus: number
}) {
  const { active, query, group, groups, marked, saved, sort, order, status } = source
  const scroller = useRef<HTMLDivElement>(null)
  const [top, scroll] = useState(0)
  const [visible, fit] = useState(18)
  const [cursor, move] = useState("")
  const action = (action: string, value = "") => send({ action, value })
  const comparing = marked.length > 0
  const current = rows.findIndex((r) => r.symbol === (comparing && cursor ? cursor : active))
  const start = Math.max(0, Math.min(rows.length - visible, Math.floor(top / height)) - 5)
  useLayoutEffect(() => {
    const element = scroller.current!
    const observer = new ResizeObserver(() => {
      if (element.clientHeight) fit(Math.ceil(element.clientHeight / height))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const el = scroller.current!
    if (!el.clientHeight) return
    if (current < 0) el.scrollTop = 0
    else if (
      current * height > el.scrollTop + el.clientHeight + height ||
      (current + 2) * height < el.scrollTop
    )
      el.scrollTop = Math.max(0, current - Math.floor(visible / 2)) * height
    else if (current * height < el.scrollTop) el.scrollTop = current * height
    else if ((current + 1) * height > el.scrollTop + el.clientHeight)
      el.scrollTop = (current + 1) * height - el.clientHeight
    scroll(el.scrollTop)
  }, [current, rows, visible])
  useLayoutEffect(() => {
    if (focus) {
      search.current?.focus()
      search.current?.select()
    }
  }, [focus, search])
  const browse = (index: number) => {
    const row = rows[Math.max(0, Math.min(index, rows.length - 1))]
    if (!row) return
    move(row.symbol)
    if (!comparing) action("select", row.symbol)
  }
  function moveList(e: React.KeyboardEvent) {
    if (e.nativeEvent.isComposing || e.ctrlKey || e.altKey || e.metaKey) return
    const moves: Record<string, number> = {
      ArrowDown: current + 1,
      ArrowUp: current - 1,
      Home: 0,
      End: rows.length - 1,
      PageDown: current + visible - 1,
      PageUp: current - visible + 1,
    }
    if (Object.hasOwn(moves, e.key)) browse(moves[e.key])
    else if (e.key === "Escape" && comparing) action("end")
    else if (current >= 0 && (e.key === " " || e.key === "Enter"))
      action(e.key === " " ? "mark" : "select", rows[current].symbol)
    else return
    e.preventDefault()
  }
  return (
    <aside className="watch-sidebar" aria-label="证券列表">
      <div className="watch-search">
        <Search />
        <input
          ref={search}
          aria-label="搜索股票和 ETF"
          placeholder="代码、名称或指数"
          value={query}
          maxLength={80}
          onChange={(e) => {
            move("")
            action("search", e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === "Escape" && query) {
              e.preventDefault()
              action("search")
            }
            if (!rows.length || !["ArrowDown", "Enter"].includes(e.key)) return
            e.preventDefault()
            scroller.current?.focus()
            if (e.key === "Enter") action("select", rows[0].symbol)
            else browse(0)
          }}
        />
        {query && (
          <IconButton
            title="清除搜索"
            onClick={() => {
              action("search")
              search.current?.focus()
            }}
          >
            <X />
          </IconButton>
        )}
      </div>
      <div className="watch-scope">
        <select
          aria-label="关注列表"
          value={group}
          onChange={(e) => {
            move("")
            action("group", e.target.value)
          }}
        >
          {groups.map((x) => (
            <option key={x.id} value={x.id}>
              {x.title}
            </option>
          ))}
        </select>
        <label title={"排序 · " + sort.find((t) => t.id === order)?.title}>
          <ArrowUpDown />
          <select aria-label="列表排序" value={order} onChange={(e) => action("sort", e.target.value)}>
            {sort.map((x) => (
              <option key={x.id} value={x.id}>
                {x.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div
        ref={scroller}
        className="watch-list"
        role={rows.length ? "listbox" : "status"}
        tabIndex={rows.length ? 0 : -1}
        aria-label={rows.length ? "行情标的" : undefined}
        aria-multiselectable={rows.length ? comparing : undefined}
        aria-activedescendant={
          current >= start && current < start + visible + 10 ? "quote-" + current : undefined
        }
        onKeyDown={moveList}
        onScroll={(e) => scroll(e.currentTarget.scrollTop)}
      >
        {!rows.length && (
          <p className="watch-no-match">
            {query ? "没有匹配的标的" : group === "watch" ? "点按标的旁的星号加入自选" : "暂无标的"}
          </p>
        )}
        <div role="presentation" style={{ height: rows.length * height }}>
          {rows.slice(start, start + visible + 10).map((row, j) => {
            const i = start + j
            const checked = comparing ? marked.includes(row.symbol) : active === row.symbol
            return (
              <div
                key={row.symbol}
                id={"quote-" + i}
                role="option"
                aria-selected={checked}
                aria-posinset={i + 1}
                aria-setsize={rows.length}
                data-current={current === i || undefined}
                title={[row.name, row.symbol, row.tracker || row.industry].filter(Boolean).join(" · ")}
                className="watch-row"
                style={{ top: i * height, height }}
                onClick={(e) => {
                  scroller.current?.focus({ preventScroll: true })
                  move(row.symbol)
                  action(e.metaKey || e.ctrlKey ? "mark" : "select", row.symbol)
                }}
              >
                <span>
                  <b>{row.name}</b>
                  <small>
                    {comparing && checked ? (
                      <Check />
                    ) : saved.includes(row.symbol) ? (
                      <Star fill="currentColor" />
                    ) : null}
                    {row.symbol}
                  </small>
                </span>
                <div>
                  <Spark r={row} />
                </div>
                <span>
                  <b>{printed(row, "price")}</b>
                  <small className={row.traded === false ? "" : tone(row.pct)}>
                    {row.traded === false ? "无成交" : printed(row, "pct")}
                  </small>
                </span>
              </div>
            )
          })}
        </div>
      </div>
      <footer>{status}</footer>
    </aside>
  )
}
