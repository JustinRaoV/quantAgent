import { useState } from "react"
import { RefreshCw } from "lucide-react"
import { api } from "./core/http"
import { active, type Data, type Run } from "./data"
import { Button, ErrorLine, useAction, useDesk } from "./ui"

export function canUpdateQuotes({ strategy, assets, portfolio }: Data, planOnly = false) {
  if (
    portfolio.accounts.some(
      (a) => a.currency !== "CNY" && (!planOnly || strategy.channels.some((c) => c.account === a.id)),
    )
  )
    return true
  const symbols = new Set(strategy.routes.map((r) => r.symbol))
  if (!planOnly) for (const holding of portfolio.positions) symbols.add(holding.symbol)
  return assets.some((a) => a.online && (symbols.has(a.symbol) || (!planOnly && !!a.watching)))
}

export const updatingPlan = (run: Run, id: string) =>
  run.request.mode === "sync" && run.request.plan_only && run.request.strategy_id === id && active(run.state)

export function QuoteUpdate({ plan = false }: { plan?: boolean }) {
  const { data, refresh, viewRun } = useDesk()
  const { run, busy, error } = useAction()
  const [requested, remember] = useState("")
  const id = data.strategy.id
  const own = data.runs.find((r) => r.id === requested && (!plan || r.request.strategy_id === id))
  const working = data.runs.some((r) =>
    plan
      ? updatingPlan(r, id) || (r.slot === data.plan.quote_slot && active(r.state))
      : r.request.mode === "sync" && active(r.state),
  )
  const complete = own && !active(own.state)
  const note = plan
    ? "仅联网查询本计划支持的行情和参考汇率，不发送账户名或金额"
    : "查询月度标的、持仓、报价跟踪列表的公开报价以及参考汇率"
  async function update() {
    const result = await api<{ id: string }>("runs", {
      strategy_id: id,
      mode: "sync",
      online: true,
      ...(plan ? { plan_only: true } : {}),
    })
    remember(result.id)
    await refresh()
  }
  if (!plan && !canUpdateQuotes(data)) return null
  return (
    <div className="quote-action">
      <Button
        tone={plan && data.plan.missing_quotes?.length ? "solid" : "link"}
        title={note}
        busy={busy || working}
        onClick={() => void run(update)}
      >
        {!working && !busy && <RefreshCw />}
        {busy || working ? "正在更新行情…" : plan ? "更新本计划行情" : "联网更新行情"}
      </Button>
      <span role="status">
        {complete && !busy && !working && (
          <button className="quote-receipt" type="button" onClick={() => viewRun(own.id)}>
            {own.state === "done"
              ? "已更新"
              : own.state === "partial"
                ? "部分未更新"
                : own.state === "cancelled"
                  ? "已停止"
                  : "更新失败"}{" "}
            · 查看明细
          </button>
        )}
      </span>
      <ErrorLine error={error} />
    </div>
  )
}
