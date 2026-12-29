import { useState } from "react"
import { ChartNoAxesCombined, GitCompareArrows, Plus, X } from "lucide-react"
import { Button, IconButton, useDesk } from "../ui"
import type { Security } from "./model"

function storedSymbols(key: string): string[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(key) ?? "[]")
    return Array.isArray(v)
      ? [...new Set<string>(v.filter((s) => typeof s === "string" && /^\d{6}\.(SH|SZ|BJ)$/.test(s)))]
      : []
  } catch {
    return []
  }
}
export function useSelection(key: string, limit: number) {
  const { notify } = useDesk()
  const [chosen, save] = useState(() => storedSymbols(key).slice(0, limit))
  const [last, touch] = useState(0)
  const activate = () => touch(performance.now())
  function update(symbols: string[]) {
    const list = [...new Set(symbols)]
    if (list.length > limit) {
      notify("最多可选 " + limit + " 只，请先移除部分标的。")
      return
    }
    activate()
    save(list)
    try {
      sessionStorage.setItem(key, JSON.stringify(list))
    } catch {
      /* still usable in this tab */
    }
  }
  const toggle = (s: string) => update(chosen.includes(s) ? chosen.filter((i) => i !== s) : [...chosen, s])
  return { chosen, toggle, update, last, activate }
}
type Selection = ReturnType<typeof useSelection>
export function studyable(row: Security) {
  return !row.cash && (row.kind === "etf" || /^(?:6[08]\d{4}\.SH|(?:00|30)\d{4}\.SZ)$/.test(row.symbol))
}

export function Tray({
  basket,
  compare,
  change,
  rows,
  busy,
  select,
  study,
  show,
}: {
  basket: Selection
  compare?: Selection
  change: () => void
  rows: Map<string, Security>
  busy: boolean
  select: (s: string) => void
  study: (s: string[]) => void
  show?: (s: string[]) => void
}) {
  const both = !!compare?.chosen.length && !!basket.chosen.length
  const choosing = !!compare?.chosen.length && (!both || compare.last > basket.last)
  const current = choosing ? compare : basket
  const symbols = current.chosen
  if (!symbols.length) return null
  const items = symbols.map((s) => rows.get(s))
  const valid = items.every((row) => row && studyable(row))
  const sameKind = items.every((row) => row && row.kind === items[0]?.kind)
  const canCompare = show && sameKind && symbols.length <= 6 && symbols.length > 1
  const add = [...new Set([...basket.chosen, ...symbols])]
  return (
    <aside className="sc-tray" aria-label={choosing ? "已选标的" : "待回测标的"}>
      {both ? (
        <div className="sc-tray-select" role="group" aria-label="当前操作的标的">
          <button
            aria-pressed={choosing}
            onClick={() => {
              change()
              compare.activate()
            }}
          >
            对比 {compare.chosen.length}
          </button>
          <button
            aria-pressed={!choosing}
            onClick={() => {
              change()
              basket.activate()
            }}
          >
            待回测 {basket.chosen.length}
          </button>
        </div>
      ) : (
        <strong className="tray-count">
          {choosing ? "对比" : "待回测"} {symbols.length}
        </strong>
      )}
      <div className="sc-scroll">
        {symbols.map((s) => (
          <span className="sc-chip" key={s}>
            <button title={s} disabled={!rows.has(s)} onClick={() => select(s)}>
              {rows.get(s)?.name ?? s + " 未收录"}
            </button>
            <IconButton
              title={"移除 " + s}
              onClick={() => {
                change()
                current.toggle(s)
              }}
            >
              <X />
            </IconButton>
          </span>
        ))}
      </div>
      <div className="sc-tray-ops">
        <Button
          tone="link"
          onClick={() => {
            change()
            current.update([])
          }}
        >
          {choosing ? "清空对比" : "清空待回测"}
        </Button>
        {choosing && valid && add.length > basket.chosen.length && (
          <Button
            onClick={() => {
              change()
              basket.update(add)
            }}
            title={
              basket.chosen.length
                ? "加入已有的 " + basket.chosen.length + " 只，继续选标的"
                : "保留本批标的，继续选标的"
            }
          >
            <Plus />
            加入待回测{both ? " " + (add.length - basket.chosen.length) + " 只" : ""}
          </Button>
        )}
        {canCompare && (
          <Button
            tone={choosing ? "solid" : ""}
            onClick={() => {
              change()
              show(symbols)
            }}
          >
            <GitCompareArrows />
            横向对比
          </Button>
        )}
        {valid && (
          <Button tone={canCompare && choosing ? "" : "solid"} disabled={busy} onClick={() => study(symbols)}>
            <ChartNoAxesCombined />
            回测 {symbols.length} 只
          </Button>
        )}
        {!valid && <small>回测仅支持沪深 A 股和非货币 ETF</small>}
      </div>
    </aside>
  )
}
