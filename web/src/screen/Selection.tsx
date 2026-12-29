import { useRef, useState } from "react"
import { ChartNoAxesCombined, GitCompareArrows, Plus, X } from "lucide-react"
import { api, err } from "../data"
import { Button, IconButton, useDesk } from "../ui"
import { studyFrom, type Board, type Update } from "../markets/model"
import type { Study } from "../lab/model"
import type { Preferences } from "./Match"
import type { Deep } from "./Detail"
import type { Security } from "./model"

type Task = Parameters<Deep>[1]
interface Issue {
  symbol: string
  reason: string
}
export function useResearch(close: () => void, prefs: Preferences) {
  const { navigate, market, ask, open, notify } = useDesk()
  const [failure, fail] = useState(""),
    [busy, working] = useState(false)
  const [retry, retryWith] = useState<() => void>()
  const gate = useRef(false)
  function clear() {
    fail("")
    retryWith(undefined)
  }
  async function run(symbols: string[], action: Task, config?: Study, missing?: Issue[]) {
    if (gate.current || !symbols.length) return
    gate.current = true
    working(true)
    clear()
    try {
      if (action === "mixed" || action === "append") {
        if (symbols.some((s) => !/^(?:6[08]\d{4}\.SH|(?:00|30)\d{4}\.SZ|5\d{5}\.SH|15\d{4}\.SZ)$/.test(s))) {
          throw new Error("历史回测支持沪深人民币股票和非货币 ETF。北交所和 B 股目前可在行情页研究。")
        }
        close()
        navigate("策略工作台")
        open({
          name: "equitySeed",
          symbols,
          direct: action === "mixed",
          costs: { etf_fee_bps: prefs.commission, etf_min_fee: prefs.minimum },
        })
        return
      }
      if (action === "stock") {
        await ask({
          mode: "stock",
          symbols,
          online: false,
          question: "核对股票估值、同行水平、单季盈利与回撤",
        })
        close()
        return
      }
      if (missing) {
        for (const { symbol } of missing) {
          const result = await api<Update>("markets/fund", { symbol })
          if (!result.updated.some((x) => x.includes("日线")))
            throw new Error(result.issues[0] || symbol + " 暂无可核实的日线")
          if (result.issues.length) notify(result.issues[0])
        }
      } else {
        const { issues } = await api<{ issues: Issue[] }>("screen/prepare", { symbols })
        if (issues.length) {
          fail(
            issues
              .slice(0, 3)
              .map((x) => x.symbol + " " + x.reason)
              .join("。") +
              "。需单独核对 " +
              issues.length +
              " 只 ETF 的完整日线和权益记录。",
          )
          retryWith(() => () => void run(symbols, action, config, issues))
          return
        }
      }
      if (action === "chart") {
        close()
        market(symbols[0], symbols)
      } else if (action === "review") {
        await ask({
          mode: "etf",
          symbols,
          online: false,
          question: "比较所选 ETF 的跟踪标的、同日折溢价和持有成本，指出尚缺的证据。",
        })
        close()
      } else {
        const board = await api<Board>("markets")
        const items = symbols.map((s) => board.items.find((q) => q.symbol === s)).filter((x) => x != null)
        if (items.length !== symbols.length) throw new Error("有标的未通过回测数据核验，请在深度行情检查。")
        const experiment = studyFrom(items, board.items)
        if (config) {
          experiment.study = config
          experiment.fingerprints = Object.fromEntries(items.map((x) => [x.symbol, x.fingerprint]))
        } else {
          experiment.study.fee_bps = prefs.commission
          experiment.study.min_fee = prefs.minimum
        }
        if (experiment.study.start >= experiment.study.end)
          throw new Error("所选标的尚无可用的共同交易区间。")
        close()
        navigate("策略工作台")
        open({ name: "revisit", fromMarket: true, direct: !config, experiment })
      }
    } catch (e) {
      fail(err(e))
    } finally {
      working(false)
      gate.current = false
    }
  }
  return { failure, retry, busy, clear, deep: run }
}

export function storedSymbols(key: string): string[] {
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
  function update(symbols: string[]) {
    const list = [...new Set(symbols)]
    if (list.length > limit) {
      notify("最多可选 " + limit + " 只，请先移除部分标的。")
      return
    }
    save(list)
    try {
      sessionStorage.setItem(key, JSON.stringify(list))
    } catch {
      /* still usable in this tab */
    }
  }
  const toggle = (s: string) => update(chosen.includes(s) ? chosen.filter((i) => i !== s) : [...chosen, s])
  return { chosen, toggle, update }
}
type Selection = ReturnType<typeof useSelection>
export function studyable(row: Security) {
  return !row.cash && (row.kind === "etf" || /^(?:6[08]\d{4}\.SH|(?:00|30)\d{4}\.SZ)$/.test(row.symbol))
}

export function Tray({
  basket,
  compare,
  rows,
  busy,
  select,
  study,
  show,
}: {
  basket: Selection
  compare?: Selection
  rows: Map<string, Security>
  busy: boolean
  select: (s: string) => void
  study: (s: string[]) => void
  show?: (s: string[]) => void
}) {
  const choosing = !!compare?.chosen.length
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
      <strong className="tray-count">
        {choosing ? "已选" : "待回测"} {symbols.length}
      </strong>
      <div className="sc-scroll">
        {symbols.map((s) => (
          <span className="sc-chip" key={s}>
            <button title={s} disabled={!rows.has(s)} onClick={() => select(s)}>
              {rows.get(s)?.name ?? s + " 未收录"}
            </button>
            <IconButton title={"移除 " + s} onClick={() => current.toggle(s)}>
              <X />
            </IconButton>
          </span>
        ))}
      </div>
      <div className="sc-tray-ops">
        <Button tone="link" onClick={() => current.update([])}>
          清空
        </Button>
        {choosing && valid && add.length > basket.chosen.length && (
          <Button
            onClick={() => {
              basket.update(add)
              if (add.length <= 12) compare.update([])
            }}
            title={
              basket.chosen.length
                ? "加入已有的 " + basket.chosen.length + " 只，继续选标的"
                : "保留本批标的，继续选标的"
            }
          >
            <Plus />
            待回测{basket.chosen.length > 0 ? " (" + basket.chosen.length + ")" : ""}
          </Button>
        )}
        {canCompare && (
          <Button tone={choosing ? "solid" : ""} onClick={() => show(symbols)}>
            <GitCompareArrows />
            横向对比
          </Button>
        )}
        {valid && (
          <Button
            tone={canCompare && choosing ? "" : "solid"}
            disabled={busy}
            busy={busy}
            onClick={() => study(symbols)}
          >
            <ChartNoAxesCombined />
            回测 {symbols.length} 只
          </Button>
        )}
        {!valid && <small>回测仅支持沪深 A 股和非货币 ETF</small>}
      </div>
    </aside>
  )
}
