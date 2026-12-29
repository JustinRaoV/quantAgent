import { useEffect, useState } from "react"
import { ArrowLeft, ArrowRight, Check, Columns3, GripVertical, Search, X } from "lucide-react"
import { Button, IconButton, Modal } from "../ui"
import { groups, labels, norm, type Column, type Kind } from "./model"

export const favorites = "常看指标"
const defaults: Record<Kind, Column[]> = {
  etf: ["price", "pct", "premium", "cost", "med20", "indexPE", "indexYield"],
  stock: ["price", "pct", "amount", "pe", "pb", "roe", "profitGrowth"],
}
const key = (kind: Kind) => "qa-columns-" + kind
function available(kind: Kind) {
  return [...new Set(Object.values(groups[kind]).flat())].filter((k) => k !== "trend")
}
function savedColumns(kind: Kind): Column[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key(kind)) ?? "null")
    const allowed = new Set(available(kind))
    const saved = Array.isArray(raw) ? [...new Set<Column>(raw.filter((k) => allowed.has(k)))] : []
    if (saved.length) return saved
  } catch {
    /* Ignore malformed or obsolete preferences. */
  }
  return defaults[kind]
}
// Saved column order is a display preference shared between windows.
// A currently open editor keeps its own unapplied selection.
export function useColumns(kind: Kind) {
  const [columns, set] = useState(() => savedColumns(kind))
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (event.key === key(kind) || event.key === null) set(savedColumns(kind))
    }
    window.addEventListener("storage", update)
    return () => window.removeEventListener("storage", update)
  }, [kind])
  return [columns, set] as const
}
// Keep the original timestamps next to the custom metrics even when they
// weren't selected. A NAV, valuation and financial report may have different dates.
export function withDates(input: Column[]) {
  const result = new Set(input)
  const has = (...set: Column[]) => set.some((k) => input.includes(k))
  if (
    has(
      "price",
      "pct",
      "premium",
      "iopv",
      "spread",
      "amount",
      "volume",
      "turnover",
      "open",
      "previous",
      "high",
      "low",
      "cap",
      "floatCap",
      "marketValue",
      "pe",
      "pb",
    )
  )
    result.add("at")
  if (has("size")) result.add("sizeDay")
  if (has("pair", "rank", "p50", "abs20", "pairCount")) result.add("pairDay")
  if (has("r5", "r20", "r60", "r120", "r250", "count", "drawdown", "volatility", "med20", "avg20"))
    result.add("end")
  if (has("indexPE", "indexPE2", "indexPB", "indexYield", "indexYield2")) {
    result.add("valueBasis")
    result.add("valueDay")
  }
  if (has("roe", "grossMargin", "profit", "profitGrowth", "eps", "cashPerShare", "sales", "salesGrowth")) {
    result.add("period")
    result.add("published")
  }
  return [...result]
}

export function ColumnEditor({
  kind,
  initial,
  save,
  close,
}: {
  kind: Kind
  initial: Column[]
  save: (columns: Column[]) => void
  close: () => void
}) {
  const [choice, set] = useState(initial)
  const [drag, move] = useState<{ from: number; to: number }>()
  const [query, search] = useState("")
  const [error, problem] = useState("")
  const entries = available(kind)
  const visible = entries.filter((k) => norm(labels[k] ?? k).includes(norm(query)))
  const added = withDates(choice).slice(choice.length)
  function toggle(k: Column) {
    set(choice.includes(k) ? choice.filter((c) => c !== k) : [...choice, k])
  }
  function reorder(i: number, delta: number) {
    const copy = choice.slice()
    const [column] = copy.splice(i, 1)
    copy.splice(i + delta, 0, column)
    set(copy)
  }
  return (
    <Modal
      title={"自定义" + (kind === "etf" ? " ETF " : "股票") + favorites}
      onDismiss={close}
      wide
      subtitle="用于筛选表和横向对比。股票与 ETF 分别设置，同一客户端的窗口共享。"
    >
      <div className="sc-columns">
        <div className="sc-columns-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label="查找指标"
            placeholder="搜索指标"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <div className="sc-options" role="group" aria-label="可用指标">
          {visible.map((k) => (
            <button key={k} type="button" onClick={() => toggle(k)} aria-pressed={choice.includes(k)}>
              {labels[k]}
              {choice.includes(k) && <Check />}
            </button>
          ))}
          {!visible.length && <small>没有找到该指标。</small>}
        </div>
        <h3>显示顺序 · {choice.length}</h3>
        <div className="sc-order">
          {choice.map((k, i) => (
            <div
              key={k}
              data-moving={drag?.from === i || undefined}
              data-target={
                drag?.to === i && drag.from !== i ? (drag.from < i ? "after" : "before") : undefined
              }
              onDragOver={(e) => {
                if (!drag) return
                e.preventDefault()
                e.dataTransfer.dropEffect = "move"
                if (drag.to !== i) move({ ...drag, to: i })
              }}
              onDrop={(e) => {
                if (!drag) return
                e.preventDefault()
                reorder(drag.from, i - drag.from)
                move(undefined)
              }}
            >
              <span
                draggable
                title="拖动调整顺序"
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", labels[k] ?? k)
                  e.dataTransfer.effectAllowed = "move"
                  move({ from: i, to: i })
                }}
                onDragEnd={() => move(undefined)}
              >
                <GripVertical aria-hidden="true" />
                {labels[k]}
              </span>
              <IconButton title={"前移" + labels[k]} disabled={!i} onClick={() => reorder(i, -1)}>
                <ArrowLeft />
              </IconButton>
              <IconButton
                title={"后移" + labels[k]}
                disabled={i === choice.length - 1}
                onClick={() => reorder(i, 1)}
              >
                <ArrowRight />
              </IconButton>
              <IconButton title={"移除" + labels[k]} onClick={() => toggle(k)}>
                <X />
              </IconButton>
            </div>
          ))}
          {!choice.length && <small>请至少选择一项指标。</small>}
        </div>
        {added.length > 0 && <small>自动附带{added.map((k) => labels[k]).join("、")}。</small>}
        {error && (
          <p className="error-line" role="alert">
            {error}
          </p>
        )}
        <div className="modal-footer">
          <Button tone="quiet" onClick={() => set(defaults[kind])}>
            恢复默认
          </Button>
          <Button
            tone="solid"
            disabled={!choice.length}
            onClick={() => {
              try {
                localStorage.setItem(key(kind), JSON.stringify(choice))
              } catch {
                problem("未能保存设置，请检查本机存储权限。")
                return
              }
              save(choice)
            }}
          >
            <Columns3 />
            应用指标
          </Button>
        </div>
      </div>
    </Modal>
  )
}
