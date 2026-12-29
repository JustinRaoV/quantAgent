import { useState } from "react"
import {
  ArrowDownLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  CalendarDays,
  Calculator,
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
  RefreshCw,
  Sparkles,
} from "lucide-react"
import {
  active,
  api,
  color,
  dateLabel,
  fmt,
  form,
  golden,
  money,
  number,
  pct,
  signed,
  listedTicker,
  time,
  type Bucket,
  type BucketKey,
  type Channel,
  type D,
  type Month,
  type Plan,
} from "./data"
import {
  Amount,
  Button,
  ErrorLine,
  Field,
  Header,
  Hint,
  IconButton,
  Modal,
  Submit,
  Sync,
  useAction,
  useDesk,
  type Panel,
} from "./ui"
import PlanPrices from "./markets/PlanPrices"
import { Lots } from "./lots"
import { Login, Reconcile } from "./setup"
import { Strategy } from "./PlanEditor"
import { StrategyBar, PlanOptions, Templates, Library, Brokers } from "./strategies"

const checkLabels = { confirmed: "已核对", pending: "待核对", stale: "需更新", changed: "有变动" }
const statusLabels = { waiting: "待补资料", ready: "待复核", balanced: "无需调整", limited: "部分受限" }

type Highlight = { focus: BucketKey | null; setFocus: (key: BucketKey | null) => void }
function Ring({ items, focus, setFocus }: { items: Bucket[] } & Highlight) {
  const { open } = useDesk()
  const current = items.find((x) => x.key === focus)
  const equal = items.every((x) => Number(x.target_pct) === Number(items[0].target_pct))
  const label = current ? current.label : equal ? "每类目标" : "配置项"
  const percent = current?.target_pct ?? (equal ? items[0].target_pct : undefined)
  const start = (i: number) => items.slice(0, i).reduce((sum, x) => sum + Number(x.target_pct), 0)
  const gap = (item: Bucket) => (items.length === 1 ? 0 : Math.min(Number(item.target_pct) * 0.12, 1))
  return (
    <div className="ring-layout">
      <div className="ring">
        <svg
          viewBox="0 0 160 160"
          aria-label={"目标配置 " + items.map((i) => i.label + " " + number(i.target_pct) + "%").join("，")}
          role="img"
        >
          {items.map((item, i) => (
            <circle
              key={item.key}
              pathLength="100"
              fill="none"
              cx="80"
              cy="80"
              r="67"
              stroke={color(i)}
              strokeWidth={focus === item.key ? 23 : 19}
              opacity={!focus || focus === item.key ? 1 : 0.27}
              strokeDasharray={String(Number(item.target_pct) - gap(item)) + " 100"}
              transform={"rotate(" + (-90 + (start(i) + gap(item) / 2) * 3.6) + " 80 80)"}
              onClick={() => open({ name: "bucket", key: item.key })}
              onMouseEnter={() => setFocus(item.key)}
              onMouseLeave={() => setFocus(null)}
            />
          ))}
        </svg>
        <div className="ring-label">
          <b>
            {percent != null ? (
              <>
                {number(percent)}
                <span>%</span>
              </>
            ) : (
              items.length
            )}
          </b>
          <small title={label}>{label}</small>
        </div>
      </div>
      <div className="legend">
        {items.map((item, i) => (
          <button
            key={item.key}
            data-highlighted={item.key === focus || undefined}
            onFocus={() => setFocus(item.key)}
            onBlur={() => setFocus(null)}
            onMouseEnter={() => setFocus(item.key)}
            onMouseLeave={() => setFocus(null)}
            onClick={() => open({ name: "bucket", key: item.key })}
          >
            <i style={{ background: color(i) }} />
            <span title={item.label}>{item.label}</span>
            {!equal && <small>{number(item.target_pct)}%</small>}
          </button>
        ))}
      </div>
    </div>
  )
}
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
export function AccountCard({ channel }: { channel: Channel }) {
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
function Delta({ gap }: { gap: D }) {
  return gap == null ? (
    <span className="muted">—</span>
  ) : (
    <span className={Number(gap) > 0 ? "positive" : Number(gap) < 0 ? "negative" : ""}>{signed(gap)}</span>
  )
}
function TargetTable({ plan, focus, setFocus }: { plan: Plan } & Highlight) {
  const { open } = useDesk()
  return (
    <div className="table-wrap" role="region" aria-label="配置明细表" tabIndex={0}>
      <table className="targets">
        <thead>
          <tr>
            <th>资产类别</th>
            <th>{plan.total == null ? "目标占比" : "目标 / 当前占比"}</th>
            <th>目标金额 (¥)</th>
            <th>当前市值 (¥)</th>
            <th>调整差额 (¥)</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {plan.buckets.map((b, idx) => {
            const mapped = b.instruments.length > 0
            const symbols = b.instruments
              .map((x) => (x.symbol === golden ? "兴业银行积存金" : x.symbol))
              .filter((s, i, arr) => arr.indexOf(s) === i)
            return (
              <tr
                key={b.key}
                data-highlighted={b.key === focus || undefined}
                onMouseEnter={() => setFocus(b.key)}
                onMouseLeave={() => setFocus(null)}
                onFocus={() => setFocus(b.key)}
                onBlur={() => setFocus(null)}
              >
                <td>
                  <div className="asset-label">
                    <span className="swatch" style={{ background: color(idx) }} />
                    <div>
                      <strong>{b.label}</strong>
                      <small>{mapped ? symbols.join(" / ") : "待绑定代码"}</small>
                    </div>
                  </div>
                </td>
                <td>
                  <div className="plan-weight">
                    <span>
                      {number(b.target_pct)}%{b.weight != null && <small> / {pct(b.weight)}</small>}
                    </span>
                    <div aria-hidden="true">
                      <i
                        style={{ background: color(idx), width: Math.min(100, Number(b.target_pct)) + "%" }}
                      />
                      {b.weight != null && (
                        <em style={{ left: Math.max(0, Math.min(100, Number(b.weight))) + "%" }} />
                      )}
                    </div>
                  </div>
                </td>
                <td>{fmt(b.target)}</td>
                <td>{fmt(b.value)}</td>
                <td>
                  <Delta gap={b.gap} />
                  {b.residual != null && Number(b.residual) !== 0 && (
                    <small>
                      预计仍{Number(b.residual) > 0 ? "低" : "高"} {fmt(Math.abs(Number(b.residual)))}
                    </small>
                  )}
                </td>
                <td>
                  <Button
                    tone="link"
                    onClick={() => (mapped ? open({ name: "bucket", key: b.key }) : open({ name: "plan" }))}
                  >
                    {mapped ? "查看详情" : "绑定代码"}
                    <ChevronRight />
                  </Button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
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

export function HistoryList({ all = false }: { all?: boolean }) {
  const { data, open } = useDesk()
  const months = all
    ? data.months
    : data.months.filter((m) => (m.plan.strategy_id || "main") === data.strategy.id)
  if (!months.length) return <p className="padded muted">还没有到首次自动生成日。</p>
  return (
    <div className="history-list">
      {months.map((m) => (
        <button
          className="list-row"
          key={(m.plan.strategy_id || "main") + m.plan.month}
          onClick={() => open({ name: "month", item: m })}
        >
          <History />
          <div className="grow">
            <strong>
              {all ? (m.plan.strategy_name || "四类资产等权") + " · " : ""}
              {dateLabel(m.plan.month)}
            </strong>
            <small>{m.closed ? "复核于 " + time(m.closed) : "更新于 " + time(m.updated)}</small>
          </div>
          <span>{money(m.plan.total)}</span>
          <span className="pill">{m.closed ? "已归档" : statusLabels[m.plan.status]}</span>
          <ChevronRight />
        </button>
      ))}
    </div>
  )
}
function PlanDetail({ plan, record, home = false }: { plan: Plan; record?: Month; home?: boolean }) {
  const { open } = useDesk()
  return (
    <div className={home ? "order-body padded" : "stack"}>
      {plan.missing.length > 0 ? (
        <Hint kind="warn">{plan.missing.join("。")}</Hint>
      ) : (
        <>
          {!plan.orders.length && !plan.warnings.length && (
            <Hint kind="good">本次按策略规则和交易单位无需调整。</Hint>
          )}
          {plan.orders.map((order, i) => {
            const buy = order.side === "buy",
              Icon = buy ? ArrowDownLeft : ArrowUpRight
            const filled = record?.filled?.[order.account + ":" + order.symbol]
            const done = Number(filled?.quantity || 0) >= Number(order.quantity)
            return (
              <div key={i} className="order-row">
                <span className={"side " + (buy ? "buy" : "sell")}>
                  <Icon />
                  {buy ? "买入" : order.symbol === golden ? "赎回" : "卖出"}
                </span>
                <div className="grow">
                  <strong>{plan.buckets.find((b) => b.key === order.bucket)?.label}</strong>{" "}
                  <small>
                    {order.name} · {order.symbol}
                  </small>
                </div>
                <div className="right">
                  {number(order.quantity)} {order.unit}
                  <small>
                    {order.day} · {number(order.price)} {order.currency}
                  </small>
                </div>
                <div className="right">
                  {money(order.amount, order.currency)}
                  <small>预估费用 {money(order.fee, order.currency)}</small>
                </div>
                {record &&
                  (done ? (
                    <span className="valid">已记足</span>
                  ) : (
                    <Button
                      tone="link"
                      onClick={() =>
                        open({
                          name: "entry",
                          order,
                          link: {
                            strategy_id: plan.strategy_id || "main",
                            month: plan.month,
                            revision: plan.revision,
                          },
                        })
                      }
                    >
                      记实际成交
                    </Button>
                  ))}
                {filled && (
                  <p className="fill-progress">
                    已记 {filled.count} 笔 · {number(filled.quantity)} / {number(order.quantity)} {order.unit}{" "}
                    · 成交 {money(filled.gross, order.currency)} · 费用 {money(filled.fees, order.currency)}
                    {Number(filled.quantity) > Number(order.quantity) ? " · 超过计划数量" : ""}
                  </p>
                )}
                {order.depends_on_sales && <p className="warning-text">需等同一账户卖出资金实际可用</p>}
              </div>
            )
          })}
          {plan.warnings.length > 0 && (
            <Hint kind="warn">
              {plan.warnings.map((x) => (
                <div key={x}>{x}</div>
              ))}
            </Hint>
          )}
          <div className="funds">
            {plan.funds.map((f) => (
              <div key={f.account}>
                <strong>{f.name}</strong>
                <small>
                  {f.cash_pct != null && Number(f.cash_pct) < 100
                    ? "可用现金的 " + number(f.cash_pct) + "% · "
                    : "可用 "}
                  {money(f.start, f.currency)} · 预估费用 {money(f.fees, f.currency)}
                </small>
                <div>本计划预计剩余 {money(f.remaining, f.currency)}</div>
                {f.fx_quote && (
                  <small>
                    1 {f.currency} = {number(f.rate)} CNY · {f.fx_quote.day} · {f.fx_quote.source}
                  </small>
                )}
              </div>
            ))}
          </div>
          {plan.reserve != null && (
            <p className="small">
              全账本预计剩余现金 {money(plan.projected_cash)} · 个人储备线 {money(plan.reserve)}
              。按单独执行这份清单估算，包含未纳入的账面现金。可取用金额以机构为准。
            </p>
          )}
          <p className="small">{plan.reason} 未填费用按零估算。报价、份额和实际费用以机构为准。</p>
        </>
      )}
    </div>
  )
}
function ReviewMonth() {
  const { data } = useDesk()
  const { save, error, busy } = useAction()
  const [plan] = useState(data.plan)
  return (
    <Modal title="复核本月计划" subtitle={dateLabel(plan.month)} wide>
      <form
        className="stack"
        onSubmit={(e) => {
          const values = form(e)
          void save(
            "month/review",
            {
              strategy_id: plan.strategy_id,
              note: values.note,
              remember: !!values.remember,
              revision: plan.revision,
            },
            "本月计划已归档",
          )
        }}
      >
        <Hint>
          复核会保存这一版清单，本月不再自动生成。可按此清单逐笔登记实际成交。此操作不会下单或写入成交。
        </Hint>
        <PlanPrices plan={plan} />
        <PlanDetail plan={plan} />
        <Field label="本月决定（可选）">
          <textarea
            name="note"
            rows={3}
            maxLength={1000}
            placeholder="调整原因、保留偏差的考虑、下月需关注的事项"
          />
        </Field>
        <label className="check">
          <input type="checkbox" name="remember" />
          将决定加入投资记录，下月 {data.strategy.day_of_month} 日提醒复盘
        </label>
        <Submit busy={busy} error={error}>
          确认归档
        </Submit>
      </form>
    </Modal>
  )
}
function MonthView({ item }: { item: Month }) {
  return (
    <Modal
      title={dateLabel(item.plan.month) + "调仓计划"}
      subtitle={
        (item.plan.strategy_name || "四类资产等权") +
        " · " +
        (item.closed ? "归档于 " + time(item.closed) : "截至 " + item.plan.asof)
      }
      wide
    >
      <div className="stack">
        {item.note && <Hint>{item.note}</Hint>}
        <div className="mini-table">
          {item.plan.buckets.map((b) => (
            <div key={b.key}>
              <strong>{b.label}</strong>
              <span>目标 {money(b.target)}</span>
              <span>
                差额 <Delta gap={b.gap} />
              </span>
            </div>
          ))}
        </div>
        <PlanDetail plan={item.plan} record={item.closed ? item : undefined} />
      </div>
    </Modal>
  )
}
function Quick() {
  const { data, open } = useDesk()
  const { run, busy, error, setError } = useAction()
  const [result, setResult] = useState<{ total: string; buckets: Bucket[] } | null>(null)
  const p = data.plan
  return (
    <Modal title="快速测算" subtitle="独立试算，不写入持仓或月度清单">
      <form
        className="stack"
        onChange={() => {
          setResult(null)
          setError("")
        }}
        onSubmit={(e) => {
          const { cash, ...values } = form(e)
          void run(async () =>
            setResult(await api("estimate", { cash, values, strategy_id: data.strategy.id })),
          )
        }}
      >
        <Hint>
          按「{data.strategy.name}
          」的权重计算理论差额。仅计入分配给该计划的可用现金。这里不应用触发条件、费用或整手限制。
          <Button tone="link" onClick={() => open({ name: "lots" })}>
            场内整手试算
            <ArrowRight />
          </Button>
        </Hint>
        <div className="form-grid">
          {p.buckets.map((b) => (
            <Amount key={b.key} label={b.label + " 市值"} name={b.key} value={b.value ?? 0} />
          ))}
          <Amount label="可用现金合计 (¥)" name="cash" value={p.cash ?? 0} />
          <div className="align-end">
            <Button type="submit" tone="solid" busy={busy}>
              <Calculator />
              计算差额
            </Button>
          </div>
        </div>
        <ErrorLine error={error} />
        {result && (
          <div className="panel-surface" aria-live="polite">
            <h3>可配置 {money(result.total)}</h3>
            <div className="mini-table">
              {result.buckets.map((b) => (
                <div key={b.key}>
                  <span>{b.label}</span>
                  <span>目标 {money(b.target)}</span>
                  <strong>
                    <Delta gap={b.gap} />
                  </strong>
                </div>
              ))}
            </div>
            <small>正数为待增加金额，负数为待减少金额，未考虑交易限制。</small>
          </div>
        )}
      </form>
    </Modal>
  )
}
function BucketDetail({ id }: { id: BucketKey }) {
  const { data, open, market } = useDesk()
  const b = data.plan.buckets.find((b) => b.key === id)!
  return (
    <Modal title={b.label} subtitle={"目标 " + number(b.target_pct) + "% · " + money(b.target)}>
      <div className="stack">
        {b.instruments.length === 0 ? (
          <Hint>请先绑定实际投资的 ETF 代码和所属证券账户。</Hint>
        ) : (
          b.instruments.map((x) => (
            <div className="panel-surface stack" key={x.account + x.symbol}>
              <div className="row spread">
                <strong>{x.name}</strong>
                <span className="pill">{checkLabels[data.checks[x.account].status]}</span>
              </div>
              <p>
                {x.symbol} · {data.assets.find((a) => a.symbol === x.symbol)?.name}
              </p>
              <dl className="stats">
                <div>
                  <dt>账面持有</dt>
                  <dd>
                    {data.checks[x.account].statement || Number(x.quantity) > 0 ? number(x.quantity) : "—"}
                  </dd>
                </div>
                <div>
                  <dt>已核对可卖</dt>
                  <dd>{data.checks[x.account].status === "confirmed" ? number(x.available) : "—"}</dd>
                </div>
                <div>
                  <dt>交易单位</dt>
                  <dd>{number(x.rule.lot)}</dd>
                </div>
              </dl>
              <p className="small">
                {x.quote
                  ? x.quote.day + " · " + x.quote.source + " · " + number(x.bid) + " " + x.currency
                  : "暂无报价"}
                {x.symbol === golden && x.ask ? " · 买入 " + number(x.ask) : ""}
              </p>
              <div className="actions">
                <Button onClick={() => open({ name: "quote", symbol: x.symbol })}>报价记录</Button>
                {listedTicker(x.symbol) && <Button onClick={() => market(x.symbol)}>行情与估值</Button>}
                {x.symbol === golden && (
                  <Button onClick={() => open({ name: "references", reference: "AU9999" })}>
                    查看上金所参考价
                  </Button>
                )}
                {x.currency !== "CNY" && (
                  <Button onClick={() => open({ name: "quote", symbol: "FX." + x.currency })}>
                    {x.currency} 汇率
                  </Button>
                )}
                <Button tone="solid" onClick={() => open({ name: "statement", account: x.account })}>
                  <RefreshCw />
                  核对持仓
                </Button>
              </div>
            </div>
          ))
        )}
        {b.value != null && (
          <p>
            当前占比 {pct(b.weight)} · 目标差额 <Delta gap={b.gap} /> · 清单执行后预计差额{" "}
            <Delta gap={b.residual} />
          </p>
        )}
        <Button tone="link" onClick={() => open({ name: "plan" })}>
          配置标的、交易单位与费用
          <ArrowRight />
        </Button>
      </div>
    </Modal>
  )
}
export function MonthPanel({ panel: p }: { panel: Panel }) {
  switch (p.name) {
    case "library":
      return <Library />
    case "templates":
      return <Templates />
    case "brokers":
      return <Brokers />
    case "plan":
      return <Strategy draft={p.draft} />
    case "lots":
      return <Lots />
    case "quick":
      return <Quick />
    case "login":
      return <Login id={p.account} />
    case "statement":
      return <Reconcile id={p.account} />
    case "bucket":
      return <BucketDetail id={p.key} />
    case "reviewMonth":
      return <ReviewMonth />
    case "month":
      return <MonthView item={p.item} />
  }
}
