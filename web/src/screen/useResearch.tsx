import { useLayoutEffect, useRef, useState } from "react"
import { X } from "lucide-react"
import { api, err } from "../core/http"
import { Button, ErrorLine, IconButton, useDesk } from "../ui"
import { studyFrom, type Board } from "../markets/model"
import type { Study } from "../lab/model"
import type { Preferences } from "./preferences"
import type { Deep } from "./Detail"
import type { Sync } from "./model"

type Task = Parameters<Deep>[1]
interface Issue {
  symbol: string
  reason: string
}
export function useResearch(close: () => void, prefs: Preferences, visible: boolean, sync: Sync) {
  const { navigate, market, ask, open } = useDesk()
  const [failure, fail] = useState("")
  const [busy, working] = useState(false)
  const [needs, request] = useState<{ issues: Issue[]; count: number; continue: () => void }>()
  const epoch = useRef({ version: 0 })
  const gate = useRef(false)
  function clear() {
    epoch.current.version++
    gate.current = false
    working(false)
    fail("")
    request(undefined)
  }
  // Leaving or changing the selection invalidates the deferred navigation.
  // Already validated public data is still useful and remains in the cache.
  useLayoutEffect(() => {
    const guard = epoch.current
    if (!visible) clear()
    return () => {
      guard.version++
    }
  }, [visible])
  async function run(symbols: string[], action: Task, config?: Study, missing?: Issue[]) {
    if (gate.current || !symbols.length || !visible) return
    clear()
    const id = epoch.current.version
    gate.current = true
    working(true)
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
        if (id === epoch.current.version) close()
        return
      }
      if (missing) {
        const updated = await sync(
          "history",
          missing.map((issue) => issue.symbol),
        )
        if (id !== epoch.current.version) return
        if (!updated) {
          fail("历史更新未完成，已保留通过核验的资料。请查看数据中心明细，重新操作时只会补缺失的标的。")
          return
        }
      }
      const { issues } = await api<{ issues: Issue[] }>("screen/prepare", { symbols })
      if (id !== epoch.current.version) return
      if (issues.length) {
        request({ issues, count: symbols.length, continue: () => void run(symbols, action, config, issues) })
        return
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
        if (id === epoch.current.version) close()
      } else {
        const board = await api<Board>("markets")
        if (id !== epoch.current.version) return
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
      if (epoch.current.version === id) fail(err(e))
    } finally {
      if (epoch.current.version === id) {
        working(false)
        gate.current = false
      }
    }
  }
  const feedback =
    needs || failure ? (
      <div className="sc-data-request" role="status">
        {needs && (
          <>
            <div>
              <b>
                {needs.count - needs.issues.length} / {needs.count} 只已就绪 · {needs.issues.length}{" "}
                只需核对历史
              </b>
              <p>
                {needs.issues.map((x) => x.symbol).join("、")} ·{" "}
                {Array.from(new Set(needs.issues.map((x) => x.reason))).join("。")}
              </p>
            </div>
            <Button tone="solid" disabled={busy} onClick={needs.continue}>
              联网核对并继续
            </Button>
          </>
        )}
        {failure && <ErrorLine error={failure} />}
        <IconButton title="取消本次操作" onClick={clear}>
          <X />
        </IconButton>
      </div>
    ) : null
  return { feedback, busy, clear, deep: run }
}
