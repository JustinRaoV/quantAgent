import { presentSheet } from "./desktop"
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react"
import {
  ArrowUpRight,
  ChevronRight,
  CircleX,
  Compass,
  History,
  Layers,
  Search,
  SquareChartGantt,
  X,
  type LucideIcon,
} from "lucide-react"
import { api } from "./data"
import { menu } from "./allocation/history/model"
import { startStudy } from "./studyRoute"
import { matchesAll, norm, printed, searchText, type List, type Security, type View } from "./screen/model"
import { Spark } from "./screen/Spark"
import { tone } from "./markets/model"
import { dialogOrigin, pages, useDesk } from "./ui"
import "./finder.css"

type Action = {
  title: string
  detail: string
  Icon: LucideIcon
  visit: () => void
  row?: Security
}
type Pick = (view: Exclude<View, "watch">, symbol?: string) => void

// Search against the two local catalogues. No keystrokes sent over the
// network and no history of the user's searches kept between sessions.
function useIndex(needed: boolean) {
  const [index, store] = useState<{ row: Security; text: string }[]>()
  const [problem, note] = useState("")
  useEffect(() => {
    if (!needed || index) return
    let closed = false
    const delay = setTimeout(async () => {
      const result = await Promise.allSettled(["etf", "stock"].map((v) => api<List>("screen/list/" + v)))
      if (closed) return
      const items = result.flatMap((r) => (r.status === "fulfilled" ? r.value.items : []))
      if (result.some((r) => r.status === "rejected")) note("部分目录读取失败，请在行情页检查本机服务。")
      else if (!items.length) note("尚无本机行情。可在行情与估值中准备数据。")
      store(items.map((row) => ({ row, text: searchText(row) })))
    }, 80)
    return () => {
      closed = true
      clearTimeout(delay)
    }
  }, [needed, index])
  return { index, problem }
}

function priority(row: Security, key: string) {
  if (row.symbol === key || row.symbol.split(".")[0] === key || norm(row.name) === key) return 0
  if (row.symbol.startsWith(key) || norm(row.name).startsWith(key)) return 1
  return norm(row.name).includes(key) ? 2 : 3
}

export function Finder({ close, pick }: { close: () => void; pick: Pick }) {
  const { navigate, open } = useDesk()
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const id = useId()
  const [query, edit] = useState("")
  const [cursor, move] = useState(0)
  const value = query.trim()
  const { index, problem } = useIndex(!!value)
  const commands: Action[] = [
    { title: "ETF 筛选", detail: "行情与估值", Icon: Layers, visit: () => pick("etf") },
    { title: "股票筛选", detail: "行情与估值", Icon: SquareChartGantt, visit: () => pick("stock") },
    {
      title: "长周期研究",
      detail: "资产配置",
      Icon: History,
      visit: () => {
        navigate("资产配置", true)
        startStudy()
      },
    },
    ...pages.map((title) => ({ title, detail: "工作台", Icon: Compass, visit: () => navigate(title) })),
    { title: "深度行情", detail: "行情与估值", Icon: SquareChartGantt, visit: () => pick("detail") },
    ...menu.map((title) => ({
      title,
      detail: "长周期研究",
      Icon: History,
      visit: () => {
        navigate("资产配置", true)
        startStudy(title)
      },
    })),
    {
      title: "设置与备份",
      detail: "外观 · 涨跌配色 · 账本",
      Icon: Compass,
      visit: () => open({ name: "settings" }),
    },
    { title: "提醒中心", detail: "工作台", Icon: Compass, visit: () => open({ name: "alerts" }) },
  ]
  const hits = useMemo(() => {
    if (!value || !index) return []
    const key = norm(value)
    return index
      .filter(({ text }) => matchesAll(text, value))
      .map(({ row }) => ({ row, priority: priority(row, key) }))
      .sort((a, b) => a.priority - b.priority)
  }, [value, index])
  const securities: Action[] = hits.slice(0, 40).map(({ row }) => ({
    title: row.name,
    detail: row.symbol,
    Icon: SquareChartGantt,
    row,
    visit: () => pick(row.kind, row.symbol),
  }))
  const links = value
    ? commands.filter((x) => matchesAll(norm(x.title + "\n" + x.detail), value))
    : commands.slice(0, 11)
  const options = [...links, ...securities]
  const position = Math.min(cursor, Math.max(0, options.length - 1))
  const active = options[position]
  function change(text: string) {
    edit(text)
    move(0)
  }
  function run(item: Action) {
    close()
    item.visit()
  }
  useLayoutEffect(() => {
    const el = dialog.current!
    const previous = dialogOrigin()
    const dismiss = presentSheet(el)
    input.current!.focus()
    return () => {
      dismiss()
      previous?.focus({ preventScroll: true })
    }
  }, [])
  useEffect(() => {
    document.getElementById(id + position)?.scrollIntoView({ block: "nearest" })
  }, [position, id, value])
  return (
    <dialog
      className="finder"
      ref={dialog}
      aria-label="搜索与快速前往"
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return
        const box = e.currentTarget.getBoundingClientRect()
        if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom)
          close()
      }}
    >
      <div className="find-bar">
        <Search aria-hidden="true" />
        <input
          ref={input}
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-label="搜索代码、名称或页面"
          aria-expanded="true"
          aria-autocomplete="list"
          aria-controls={id}
          aria-activedescendant={active ? id + position : undefined}
          placeholder="搜索代码、名称或页面"
          value={query}
          onChange={(e) => change(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
            if (e.key === "Enter" && active) {
              e.preventDefault()
              run(active)
            } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && options.length) {
              e.preventDefault()
              move((position + (e.key === "ArrowDown" ? 1 : -1) + options.length) % options.length)
            }
          }}
        />
        {query && (
          <button
            aria-label="清空搜索"
            onClick={() => {
              change("")
              input.current?.focus()
            }}
          >
            <CircleX />
          </button>
        )}
        <button aria-label="关闭搜索" onClick={close}>
          <X />
        </button>
      </div>
      <div className="find-list" id={id} role="listbox" aria-label="搜索结果">
        {options.map(({ title, detail, row, Icon }, i) => (
          <div
            key={detail + title}
            role="option"
            id={id + i}
            aria-selected={position === i}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => run(options[i])}
          >
            {row ? (
              <span className="find-symbol">{row.kind === "etf" ? "ETF" : "股票"}</span>
            ) : (
              <span>
                <Icon />
              </span>
            )}
            <div>
              <strong>{title}</strong>
              <small>
                {detail}
                {row && " · " + (row.at?.slice(0, 16).replace("T", " ") || "暂无快照")}
              </small>
            </div>
            {row ? (
              <>
                {row.spark?.length && row.end ? <Spark r={row} /> : null}
                <div className="find-price">
                  <b>{printed(row, "price")}</b>
                  <small className={tone(row.pct)}>
                    {row.traded === false ? "无成交" : printed(row, "pct")}
                  </small>
                </div>
                <ChevronRight />
              </>
            ) : (
              <ArrowUpRight />
            )}
          </div>
        ))}
      </div>
      <div className="find-status" role="status">
        {!value
          ? "快速前往"
          : !index
            ? "查找本机标的…"
            : problem ||
              (!options.length
                ? "没有匹配项，试试其他名称或代码"
                : hits.length > 40
                  ? `共 ${hits.length} 只 · 显示前 40 只`
                  : hits.length
                    ? `本机快照 · ${hits.length} 只`
                    : `${links.length} 个页面`)}
        <span aria-hidden="true">↑↓ 选择　↵ 打开　Esc 关闭</span>
      </div>
    </dialog>
  )
}
