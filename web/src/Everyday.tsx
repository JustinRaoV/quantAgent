import { lazy, Suspense, useState } from "react"
import {
  ArrowRight,
  CalendarDays,
  Eye,
  EyeOff,
  Info,
  Landmark,
  LoaderCircle,
  WalletCards,
} from "lucide-react"
import { color, dateLabel, money, pct } from "./core/format"
import { type D } from "./data"
import { Button, ErrorLine, useDesk, type Page } from "./ui"
import { Comparison } from "./optimize/Comparison"
import { useReport } from "./optimize/useReport"
import { range, initialSelection, type StudyView, type Split } from "./optimize/model"
import "./optimize/optimize.css"
import { useTopic } from "./studyRoute"

const Allocation = lazy(() => import("./allocation/Allocation"))
type Props = {
  other: boolean
  overview: boolean
  review: () => void
  open: (page: Page, optimize?: StudyView) => void
}
function Overview({ open, review }: Pick<Props, "open" | "review">) {
  const { data } = useDesk()
  const { portfolio: p, plan, strategy, months } = data
  const [hidden, mask] = useState(() => localStorage.getItem("qa-hide-values") !== "no")
  const has = !!p.count || !!p.start
  const amount = (v: D) => (hidden ? "••••••" : v == null ? "待核对" : money(v))
  const month = months.find((m) => m.plan.strategy_id === strategy.id && m.plan.month === plan.month)
  const planned = !!data.strategies.length
  const current =
    !planned && has
      ? "尚未设置月度计划"
      : month?.closed
        ? "本月已复核"
        : !has
          ? "等待录入资产"
          : {
              balanced: "配置在计划范围内",
              waiting: "需要补齐账户或行情",
              ready: "有待核对的调整计划",
              limited: "资金或交易条件有限制",
            }[plan.status]
  const trouble = p.estimated || p.risks.length > 0 || Object.keys(p.gaps).length > 0
  const positions = [...p.positions].sort((a, b) => Number(b.value ?? -1) - Number(a.value ?? -1))
  const liquid = p.cash != null && Number(p.value) > 0 ? (100 * Number(p.cash)) / Number(p.value) : null
  const weights = [...positions.map((v) => v.weight), liquid]
  return (
    <>
      <div className="os-flex qa-simple-title">
        <div>
          <h1>我的资产</h1>
          <p>本机账本 · 截至 {p.asof} · 只读查看</p>
        </div>
        {has && (
          <Button
            tone="quiet"
            onClick={() => {
              mask(!hidden)
              localStorage.setItem("qa-hide-values", hidden ? "no" : "yes")
            }}
          >
            {hidden ? <Eye /> : <EyeOff />}
            {hidden ? "显示金额" : "隐藏金额"}
          </Button>
        )}
      </div>
      <div className="qa-home">
        <section className="os-box qa-assets">
          {has ? (
            <>
              <span className="qa-caption">账面总资产 · 人民币</span>
              <strong>{amount(p.value)}</strong>
              <div className="qa-home-kpi">
                {[
                  ["净投入", amount(p.net)],
                  ["账面盈亏", amount(p.pnl)],
                  ["账面现金", amount(p.cash)],
                ].map(([k, v]) => (
                  <div key={k}>
                    <span>{k}</span>
                    <b>{v}</b>
                  </div>
                ))}
              </div>
              <p>
                {p.start} 开始记录 · 最大回撤 {pct(p.max_drawdown)} · 当前回撤 {pct(p.drawdown)}
              </p>
              {trouble && (
                <p className="os-warn">
                  {p.value == null
                    ? "部分资产缺少有效报价或汇率，暂时无法合计。"
                    : p.estimated
                      ? "有日期使用估算价格，收益仅供参考。"
                      : "有持仓风险需要复核。"}
                  {p.risks
                    .map((t) => t.title)
                    .slice(0, 3)
                    .join("、")}
                </p>
              )}
              <Button tone="link" onClick={() => open("账户持仓")}>
                进入专业模式核对账本
                <ArrowRight />
              </Button>
            </>
          ) : (
            <>
              <WalletCards />
              <h2>还没有录入资产</h2>
              <p>
                录入账户和持仓后，这里会显示实际账面金额、盈亏与风险。组合模拟中的 10 万元不会计入你的资产。
              </p>
              <div className="os-actions">
                <Button tone="solid" onClick={review}>
                  先看组合对比
                </Button>
                <Button onClick={() => open("账户持仓")}>
                  进入专业模式记账
                  <ArrowRight />
                </Button>
              </div>
            </>
          )}
        </section>
        <section className="os-box qa-next">
          <h2>
            <CalendarDays />
            {dateLabel(plan.month)}
          </h2>
          <b>{current}</b>
          <p>
            {has && !planned
              ? "可在专业模式添加计划。仅记账也可以查看资产与盈亏。"
              : has
                ? plan.strategy_name +
                  " · " +
                  (month?.closed
                    ? "复核完成不代表实际成交。"
                    : plan.missing.length
                      ? "还有 " + plan.missing.length + " 项信息待补齐。"
                      : plan.warnings.length
                        ? "有 " + plan.warnings.length + " 项提示需要核对。"
                        : "请以账户实际成交为准。")
                : "添加持仓并设好配置后，这里会显示本月的检查状态。"}
          </p>
          <p>工作台不会自动买卖或转账。</p>
          {has && (
            <Button tone="link" onClick={() => open("月度调仓")}>
              {planned ? "在专业模式核对本月计划" : "去专业模式设置计划"}
              <ArrowRight />
            </Button>
          )}
        </section>
      </div>
      {has && (
        <section className="os-box qa-book">
          <div className="os-flex">
            <h2>
              <Landmark /> 当前持仓
            </h2>
            <span>{positions.length} 项 · 现金另列</span>
          </div>
          {weights.every((x) => x != null && Number(x) >= 0) && p.value != null && Number(p.value) > 0 && (
            <div className="qa-allocation">
              {weights.map((w, i) => (
                <i key={i} style={{ width: Number(w) + "%", background: color(i) }} />
              ))}
            </div>
          )}
          {positions.map((v, i) => (
            <div className="qa-asset" key={v.account + v.symbol}>
              <i style={{ background: color(i) }} />
              <div>
                <b>{v.name}</b>
                <small>
                  {v.symbol}
                  {hidden ? "" : " · " + v.account_name}
                  {v.gap ? " 报价待核对" : ""}
                </small>
              </div>
              <b>{amount(v.value)}</b>
              <span>{pct(v.weight, 1)}</span>
            </div>
          ))}
          <div className="qa-asset">
            <i style={{ background: color(positions.length) }} />
            <b>现金</b>
            <b>{amount(p.cash)}</b>
            <span>{pct(liquid, 1)}</span>
          </div>
        </section>
      )}
      <p className="qa-notice">
        <Info />
        普通模式只收起编辑操作，与专业模式共用本机账本。请勿把工作台访问链接分享给他人。
      </p>
    </>
  )
}
function Examples({ open }: Pick<Props, "open">) {
  const { report, job, problem, loading, refresh } = useReport("main")
  const [split, set] = useState<Split>("holdout")
  const [selection, choose] = useState(initialSelection)
  const toDesk = () => open("策略工作台", { split, selection })
  return (
    <>
      <div className="os-flex qa-simple-title">
        <div>
          <h1>10 万元组合对比</h1>
          <p>历史模拟 · 股票仅用沪深主板 · 每月调整 · 与实际账户分开</p>
        </div>
        {report && (
          <div className="os-select" role="group" aria-label="选择历史区间">
            {(["validation", "holdout"] as const).map((k) => {
              const s = report.phases[k]!
              return (
                <button key={k} aria-pressed={k === split} onClick={() => set(k)}>
                  {range(s.from_day, s.through)}
                </button>
              )
            })}
          </div>
        )}
      </div>
      {problem && (
        <div className="os-flex">
          <ErrorLine error={problem} />
          <Button onClick={refresh}>重试</Button>
        </div>
      )}
      {report ? (
        <>
          <Comparison report={report} simple split={split} selection={selection} change={choose} />
          <div className="os-flex qa-more">
            <p>每段都重新从 10 万元起步，不能把两个数字相加。模拟包含费用，历史结果不保证未来收益。</p>
            <Button onClick={toDesk}>
              在专业模式深入研究
              <ArrowRight />
            </Button>
          </div>
        </>
      ) : (
        <section className="os-box os-empty">
          {(loading && !problem) || (job?.running && job.slot === "main") ? (
            <>
              <LoaderCircle className="spin" />
              <h2>{job?.running ? "正在计算主板结果 " + job.progress + "%" : "正在核对历史结果"}</h2>
            </>
          ) : (
            <>
              <h2>还没有可用的模拟结果</h2>
              <p>在专业模式中准备好本机历史库，运行一次沪深主板预设，就可以在这里比较。</p>
              <Button tone="solid" onClick={toDesk}>
                打开专业模式准备数据
                <ArrowRight />
              </Button>
            </>
          )}
        </section>
      )}
    </>
  )
}
export default function Everyday({ overview, open, review, other }: Props) {
  const { data } = useDesk()
  const topic = useTopic()
  if (!overview && data.status.allocation_ready)
    return (
      <div className="aa-ordinary">
        {other && !topic ? (
          <div className="os qa-simple">
            <Examples open={open} />
          </div>
        ) : (
          <Suspense fallback={<LoaderCircle className="spin" aria-label="读取组合" />}>
            <Allocation visible ordinary professional={() => open("资产配置")} />
          </Suspense>
        )}
      </div>
    )
  return (
    <div className="os qa-simple">
      {overview ? <Overview open={open} review={review} /> : <Examples open={open} />}
    </div>
  )
}
