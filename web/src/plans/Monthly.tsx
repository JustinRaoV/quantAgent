import {
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Calculator,
  CalendarDays,
  Check,
  CheckCircle2,
  ChevronRight,
  CircleHelp,
  ClipboardCheck,
  Coins,
  History,
  Landmark,
  LoaderCircle,
  Plus,
  Sparkles,
} from "lucide-react"
import { useState } from "react"
import { dateLabel, fmt, money, number } from "../core/format"
import { active, golden, listedTicker, type BucketKey, type Channel, type Plan } from "../data"
import PlanPrices from "../markets/PlanPrices"
import { PlanOptions, StrategyBar } from "./Strategies"
import { Button, ErrorLine, Header, Hint, IconButton, Sync, useAction, useDesk } from "../ui"
import { checkLabels, HistoryList, statusLabels } from "./History"
import { PlanDetail } from "./Review"
import { Ring, TargetTable } from "./Targets"

function AgentCard({ plan, closed, goToPlan }: { plan: Plan; closed: boolean; goToPlan: () => void }) {
  const { data, ask, open } = useDesk()
  const [input, setInput] = useState("")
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
  function next() {
    if (closed || plan.total != null) return goToPlan()
    if (treasuryOnly) return open({ name: "brokers" })
    if (unbound) return open({ name: "plan" })
    if (unverified) return open({ name: "statement", account: pending[0].account })
    goToPlan()
  }
  const msg = closed
    ? "本月已完成复核"
    : unbound
      ? treasuryOnly
        ? "美债品种待核实"
        : "先绑定 " + unbound + " 类标的"
      : unverified
        ? "还有 " + unverified + " 个账户待核对"
        : plan.missing.length
          ? "还需补充资料"
          : plan.orders.length
            ? "本月有 " + plan.orders.length + " 笔参考调整"
            : plan.warnings.length
              ? "需要核对交易限制"
              : "当前无需调整"
  const info = closed
    ? "已保存本月判断。点击查看清单，逐笔记录实际成交。"
    : unbound
      ? treasuryOnly
        ? "暂未核实沪深有直接跟踪美国国债的 ETF。保留该项目标，暂不生成买卖数量。"
        : "填入选好的 ETF 代码，再核对各账户的持仓和现金。"
      : plan.missing.length
        ? unverified
          ? "在官方渠道登录后，粘贴持仓或选择截图，核对后生成清单。"
          : plan.missing[0]
        : plan.warnings[0] || "已按最新核对的持仓测算。请留意交易费用和价格变化。"
  return (
    <aside className="agent-card">
      <div className="agent-top">
        <span>
          <Sparkles />
          调仓助理
        </span>
        <span className="model-light">
          <i />
          {data.status.model ? "本地模型" : "本地规则"}
        </span>
      </div>
      <div className="agent-message">
        <h2>
          <button type="button" onClick={next}>
            {msg}
            <ArrowRight aria-hidden="true" />
          </button>
        </h2>
        <p>{info}</p>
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
        <button onClick={goToPlan} data-ready={closed}>
          <span>本月清单</span>
          <b>{closed ? "已复核" : plan.missing.length ? "待补齐" : "可查看"}</b>
        </button>
      </div>
      <form
        className="agent-ask"
        onSubmit={(e) => {
          e.preventDefault()
          void run(() =>
            ask({ mode: "ask", question: input.trim() || "分析本月的调仓计划，还有哪些限制需要核对？" }),
          )
        }}
      >
        <input
          value={input}
          maxLength={1400}
          onChange={(e) => setInput(e.target.value)}
          placeholder="问助理，本月怎么调仓？"
          aria-label="向调仓助理提问"
        />
        <button aria-label="发送问题" disabled={busy}>
          {busy ? <LoaderCircle className="spin" /> : <ArrowUp />}
        </button>
      </form>
      <ErrorLine error={error} />
    </aside>
  )
}

function AccountCard({ channel }: { channel: Channel }) {
  const { data, open } = useDesk()
  const check = data.checks[channel.account]
  const a = data.portfolio.accounts.find((a) => a.id === channel.account)!
  const gold = channel.provider === "cib"
  const Icon = gold ? Coins : Landmark
  return (
    <article className="channel">
      <span className={"brand-icon " + (gold ? "gold" : "")}>
        <Icon />
      </span>
      <div className="channel-info">
        <h3>{gold ? a.name.replace(" · 兴业银行", "") : a.name}</h3>
        <div className="small">
          <span>
            {gold
              ? "兴业银行"
              : channel.provider === "guojin"
                ? "国金证券"
                : channel.provider === "other"
                  ? a.currency
                  : "同花顺"}
          </span>
          {Number(channel.cash_pct) !== 100 && <span>现金 {number(channel.cash_pct)}%</span>}
          <span className={check.status === "confirmed" ? "valid" : ""}>
            {check.status === "confirmed" && <Check />}
            {checkLabels[check.status]} {check.statement?.day.slice(5)}
          </span>
        </div>
      </div>
      <div className="channel-actions">
        {channel.provider !== "other" && (
          <Button
            tone="quiet"
            aria-label={"登录" + a.name}
            onClick={() => open({ name: "login", account: a.id })}
          >
            登录
            <ArrowUpRight />
          </Button>
        )}
        <Button aria-label={"核对持仓 " + a.name} onClick={() => open({ name: "statement", account: a.id })}>
          核对持仓
        </Button>
      </div>
    </article>
  )
}

function OneAccount() {
  const { data, open } = useDesk()
  const { strategy: cfg } = data
  if (
    cfg.channels.length !== 1 ||
    cfg.channels[0].provider === "cib" ||
    data.portfolio.accounts.find((a) => a.id === cfg.channels[0].account)?.currency !== "CNY"
  )
    return null
  const missing = cfg.targets.filter((t) => !cfg.routes.some((r) => r.bucket === t.key))
  const domestic = cfg.routes.every((r) => /^(5\d{5}\.SH|15\d{4}\.SZ)$/.test(r.symbol))
  const treasury = cfg.targets.some((t) => t.key === "treasury" || /美债|美国国债/.test(t.label))
  return (
    <aside className="card market-fit">
      <div className="brand-icon">
        <Calculator />
      </div>
      <div className="channel-info">
        <h3>
          单账户核对 · {cfg.targets.length - missing.length} / {cfg.targets.length} 项已绑定
        </h3>
        <p className={treasury ? "warning-text" : "muted"}>
          {treasury
            ? "美债 ETF 的沪深代码尚未核实"
            : !domestic
              ? "有标的不属于常见沪深 ETF 代码范围"
              : missing.length
                ? "填入场内代码，核对交易单位和费用"
                : "需核实品种、实盘策略权限与报告状态"}
        </p>
      </div>
      <Button onClick={() => open({ name: "lots" })}>场内整手试算</Button>
    </aside>
  )
}

export function Monthly() {
  const { data, open, viewRun, market } = useDesk()
  const { plan, strategy: cfg, months } = data
  const quotes = data.runs.filter((r) => r.slot === plan.quote_slot)
  const update =
    quotes.find((r) => active(r.state)) || quotes.find((r) => r.state === "partial" || r.state === "failed")
  const month = months.find((m) => (m.plan.strategy_id || "main") === cfg.id && m.plan.month === plan.month)
  const closed = Boolean(month?.closed)
  const known = plan.total != null
  const [history, setHistory] = useState(false)
  const [focus, setFocus] = useState<BucketKey | null>(null)
  function goToPlan() {
    setHistory(false)
    window.requestAnimationFrame(() => {
      const target = document.getElementById("current-orders") ?? document.getElementById("plan-targets")
      target?.focus({ preventScroll: true })
      target?.scrollIntoView({ block: "start" })
    })
  }
  if (!data.strategies.length)
    return (
      <div className="home">
        <Header title="月度调仓">
          <Button tone="quiet" onClick={() => open({ name: "brokers" })}>
            券商与品种
          </Button>
          <Button onClick={() => open({ name: "newAccount" })}>
            <Plus />
            添加账户
          </Button>
        </Header>
        <section className="qa-plan-start" aria-labelledby="first-plan">
          <CalendarDays aria-hidden="true" />
          <h2 id="first-plan">创建第一份月度计划</h2>
          <p>
            先选一种分配方式，保存后仍为暂停状态。
            {data.portfolio.accounts.length
              ? "可以在下一步选择参与账户。"
              : "可先试算，添加账户后再绑定持仓。"}
            仅生成清单，不会自动下单。
          </p>
          <PlanOptions />
        </section>
      </div>
    )
  return (
    <div className="home">
      <Header title="月度调仓" meta={<span className="month-label">{dateLabel(plan.month)}</span>}>
        <Button tone="quiet" onClick={() => open({ name: "brokers" })}>
          <Landmark />
          券商与品种
        </Button>
        <Button tone="solid" onClick={() => open({ name: "templates" })}>
          <Plus />
          新建计划
        </Button>
      </Header>
      <StrategyBar />
      {cfg.archived ? (
        <section className="card padded stack">
          <h2>计划均已归档</h2>
          <p>账本和原清单仍然保留。恢复已有计划或创建一条新计划。</p>
          <Button onClick={() => open({ name: "library" })}>打开计划列表</Button>
        </section>
      ) : (
        <>
          <div className="hero-grid">
            <section className="card summary" data-valued={known}>
              <div className="summary-left">
                <div>
                  <div className="summary-caption">
                    {known ? "调仓资产" : "计划规模"} <span>CNY</span>
                    <IconButton title="查看计算范围" onClick={() => open({ name: "quick" })}>
                      <CircleHelp />
                    </IconButton>
                  </div>
                  <div className="total">
                    <span>¥</span>
                    {fmt(known ? plan.total : plan.budget).split(".")[0]}
                    <em>.{fmt(known ? plan.total : plan.budget).split(".")[1]}</em>
                  </div>
                  <p>{known ? "含可用现金 " + money(plan.cash) : "待核对实际资产 · 仅显示计划金额"}</p>
                </div>
                <div className="schedule-caption">
                  <CalendarDays />
                  <span>
                    {cfg.enabled ? "每月 " + cfg.day_of_month + " 日自动生成清单" : "已暂停自动生成"}
                    <small>仅供核对，不会自动下单或转账</small>
                  </span>
                  {closed && <b>已复核</b>}
                </div>
              </div>
              <Ring items={plan.buckets} focus={focus} setFocus={setFocus} />
            </section>
            <AgentCard plan={plan} closed={closed} goToPlan={goToPlan} />
          </div>
          {cfg.update_quotes && cfg.enabled && update && !closed && (
            <div className="row spread wrapline quote-update" role="status">
              <span>
                {active(update.state)
                  ? "正在更新本月 ETF 行情与参考汇率"
                  : "本月公开行情未能全部更新，请核对报价日期。"}
              </span>
              <Button tone="link" onClick={() => viewRun(update.id)}>
                查看详情
                <ChevronRight />
              </Button>
            </div>
          )}
          <section className="connections" id="plan-accounts">
            <div className="section-title">
              <h2>
                参与账户<span className="count">{cfg.channels.length}</span>
              </h2>
              <Button tone="link" onClick={() => open({ name: "newAccount", attach: true })}>
                <Plus />
                添加账户
              </Button>
            </div>
            {!cfg.channels.length && <Button onClick={() => open({ name: "plan" })}>选择已有账户</Button>}
            <div className="account-grid">
              {cfg.channels.map((x) => (
                <AccountCard channel={x} key={x.account} />
              ))}
              <OneAccount />
            </div>
          </section>
          <section id="plan-targets" tabIndex={-1} className="card allocation">
            <div className="card-header">
              <h2>配置明细</h2>
              <div className="actions">
                {!history && cfg.routes.some((r) => listedTicker(r.symbol)) && (
                  <Button tone="link" onClick={() => market(undefined, undefined, "计划")}>
                    查看折溢价
                  </Button>
                )}
                <Button tone="quiet" onClick={() => setHistory(!history)}>
                  <History />
                  {history ? "返回本月" : "历史计划"}
                </Button>
              </div>
            </div>
            {history ? (
              <HistoryList />
            ) : (
              <>
                <TargetTable plan={plan} focus={focus} setFocus={setFocus} />
                {!closed && <PlanPrices plan={plan} />}
                <div className="table-caption">
                  <span>
                    {known && "色条为目标占比，竖线为当前占比。"}差额 = 目标金额 − 当前市值。
                    {known ? "正数表示低于目标，负数表示高于目标。" : "账户资料齐全后计算差额。"}
                  </span>
                  <span className="read-only">
                    <ClipboardCheck />
                    仅生成清单，未开启实盘交易
                  </span>
                </div>
              </>
            )}
          </section>
          {!known && !closed && !history && plan.buckets.every((b) => b.instruments.length > 0) && (
            <section className="card orders" tabIndex={-1} id="current-orders">
              <div className="card-header">
                <h2>
                  生成前还需核对 <span className="count">{plan.missing.length}</span>
                </h2>
                <Button tone="link" onClick={() => open({ name: "plan" })}>
                  检查配置
                  <ChevronRight />
                </Button>
              </div>
              <div className="order-body padded">
                <Hint kind="warn">
                  {plan.missing.map((m) => (
                    <div key={m}>{m}</div>
                  ))}
                </Hint>
                <div className="row spread wrapline">
                  <small>
                    联网更新包含当前计划标的、持仓、报价跟踪列表及外币汇率。
                    {cfg.routes.some((r) => r.symbol === golden) ? "积存金仍需在京东金融核对。" : ""}
                  </small>
                  <Sync />
                </div>
              </div>
            </section>
          )}
          {(known || closed) && !history && (
            <section className="card orders" tabIndex={-1} id="current-orders">
              <div className="card-header">
                <h2>
                  {cfg.enabled || closed ? "本月清单" : "试算清单"}{" "}
                  <span className="pill">{closed ? "已复核" : statusLabels[plan.status]}</span>
                </h2>
                {closed && month ? (
                  <Button onClick={() => open({ name: "month", item: month })}>查看存档</Button>
                ) : (
                  <Button
                    tone="solid"
                    disabled={!cfg.enabled || (!!update && active(update.state))}
                    onClick={() => open({ name: "reviewMonth" })}
                  >
                    <CheckCircle2 />
                    复核本月计划
                  </Button>
                )}
              </div>
              {closed && month ? (
                <>
                  <p className="padded muted">
                    下方保留 {month.plan.asof}{" "}
                    复核时的清单。请只记录实际成交，成交后再核对账户。上方为当前测算。
                  </p>
                  <PlanDetail plan={month.plan} record={month} home />
                </>
              ) : (
                <PlanDetail plan={plan} home />
              )}
            </section>
          )}
        </>
      )}
    </div>
  )
}
