import { ArrowRight, Sparkles } from "lucide-react"
import type { Plan } from "../data"
import { Button, ErrorLine, useAction, useDesk } from "../ui"
import { QuoteUpdate } from "../QuoteUpdate"
import { largestGap } from "./projection"

function assessment(plan: Plan, paused: boolean) {
  const orders = plan.orders.length
  const limits = plan.warnings.length
  const delayed = plan.orders.filter((o) => o.depends_on_sales).length
  const label = paused ? "试算" : "参考调整"
  const title = orders ? orders + " 笔" + label : paused ? "本次试算无需调整" : "当前无需调整"
  if (limits)
    return {
      title: (orders ? title + "，" : "") + limits + " 项限制待核对",
      detail: plan.warnings[0],
    }
  return {
    title,
    detail: delayed
      ? "其中 " + delayed + " 笔需等卖出资金实际可用，仅使用同一账户里的资金。"
      : largestGap(plan) || "已按最新核对的持仓测算。请留意交易费用和价格变化。",
  }
}

export function AgentCard({
  plan,
  closed,
  goToPlan,
  needsQuotes,
}: {
  plan: Plan
  closed: boolean
  goToPlan: () => void
  needsQuotes: boolean
}) {
  const { data, ask, open } = useDesk()
  const { run, busy, error } = useAction()
  const unbound = plan.buckets.filter((b) => !b.instruments.length).length
  const treasuryOnly =
    unbound === 1 &&
    plan.buckets.some((b) => b.key === "treasury" && !b.instruments.length) &&
    data.strategy.channels.every(
      (ch) => data.portfolio.accounts.find((a) => a.id === ch.account)?.currency === "CNY",
    )
  const pending = data.strategy.channels.filter((c) => data.checks[c.account].status !== "confirmed")
  const unverified = pending.length
  const paused = !closed && !data.strategy.enabled
  function guidance() {
    if (closed)
      return {
        title: "本月已完成复核",
        detail: "已保存本月判断。点击查看清单，逐笔记录实际成交。",
        next: goToPlan,
      }
    if (treasuryOnly)
      return {
        title: "美债品种待核实",
        detail: "暂未核实沪深有直接跟踪美国国债的 ETF。保留该项目标，暂不生成买卖数量。",
        next: () => open({ name: "brokers" }),
      }
    if (unbound)
      return {
        title: "先绑定 " + unbound + " 类标的",
        detail: "填入选好的 ETF 代码，再核对各账户的持仓和现金。",
        next: () => open({ name: "plan" }),
      }
    if (unverified)
      return {
        title: "还有 " + unverified + " 个账户待核对",
        detail: "对照机构记录核对现金与持仓。支持手填、粘贴或截图导入。",
        next: () => open({ name: "statement", account: pending[0].account }),
      }
    if (needsQuotes)
      return {
        title: plan.missing_quotes!.length + " 只标的需要近期报价",
        detail: "更新后会重新试算。只查询本计划支持的行情和参考汇率，其他标的请手动补价。",
        next: goToPlan,
      }
    if (plan.missing.length) return { title: "还需补充资料", detail: plan.missing[0], next: goToPlan }
    return { ...assessment(plan, paused), next: goToPlan }
  }
  const { title, detail, next } = guidance()
  const limited = !closed && plan.status === "limited"
  return (
    <aside className="agent-card">
      <div className="agent-top">
        <span>
          <Sparkles />
          调仓助理
        </span>
        {needsQuotes ? (
          <QuoteUpdate plan />
        ) : (
          <Button
            tone="link"
            busy={busy}
            onClick={() =>
              void run(() => ask({ mode: "ask", question: "分析本月的调仓计划，还有哪些限制需要核对？" }))
            }
          >
            解读计划
          </Button>
        )}
        <span className="model-light">
          <i />
          {data.status.model ? "本地模型" : "本地规则"}
        </span>
      </div>
      <div className="agent-message">
        <h2>
          <button type="button" onClick={next}>
            {title}
            <ArrowRight aria-hidden="true" />
          </button>
        </h2>
        <p>{detail}</p>
      </div>
      <div className="plan-progress">
        <button onClick={() => open({ name: "plan" })} data-ready={!unbound}>
          <span>绑定标的</span>
          <b>
            {plan.buckets.length - unbound} / {plan.buckets.length}
          </b>
        </button>
        <button
          onClick={() =>
            unverified
              ? open({ name: "statement", account: pending[0].account })
              : document.getElementById("plan-accounts")?.scrollIntoView({ block: "center" })
          }
          data-ready={data.strategy.channels.length > 0 && !unverified}
        >
          <span>核对账户</span>
          <b>
            {data.strategy.channels.length - unverified} / {data.strategy.channels.length}
          </b>
        </button>
        <button onClick={goToPlan} data-ready={closed} data-limited={limited}>
          <span>{paused ? "试算清单" : "本月清单"}</span>
          <b>{closed ? "已复核" : plan.missing.length ? "待补齐" : limited ? "受限" : "可查看"}</b>
        </button>
      </div>
      <ErrorLine error={error} />
    </aside>
  )
}
