import { useState } from "react"
import { ArrowRight, CalendarDays, Eye, EyeOff, Info, Landmark, WalletCards } from "lucide-react"
import { color, dateLabel, money, pct } from "../core/format"
import { type D } from "../data"
import { Button, useDesk } from "../ui"
import type { Page } from "../app/views"
import { HistoryChart } from "./HistoryChart"
import "./personal.css"

type Props = { open: (page: Page) => void; review: () => void }
export function PersonalOverview({ open, review }: Props) {
  const { data } = useDesk()
  const { portfolio: p, plan, strategy, months } = data
  const [hidden, mask] = useState(() => localStorage.getItem("qa-hide-values") !== "no")
  const has = !!p.count || !!p.start
  const amount = (v: D) => (hidden ? "••••••" : v == null ? "待核对" : money(v))
  const month = months.find((m) => m.plan.strategy_id === strategy.id && m.plan.month === plan.month)
  const history = p.series.length > 1
  const buys = plan.orders.filter((o) => o.side === "buy").length
  const sells = plan.orders.length - buys
  const planned = !!data.strategies.length
  const paused = planned && !strategy.enabled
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
          <p>{has ? "本机账本 · 截至 " + p.asof : "本机账本"} · 只读查看</p>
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
                {history ? (
                  <>
                    自 {p.start} 起 · 时间加权收益 {pct(p.twr)} · 最大回撤 {pct(p.max_drawdown)}
                  </>
                ) : (
                  "再有一天估值，就可以查看收益曲线和回撤。"
                )}
              </p>
              {trouble && (
                <p className="os-warn">
                  {p.value == null
                    ? "部分资产缺少有效报价或汇率，暂时无法合计。"
                    : p.estimated
                      ? "有日期使用估算价格，收益仅供参考。"
                      : "有持仓风险需要复核。"}
                  {p.risks.length > 0 && (
                    <span>
                      {" "}
                      {p.risks
                        .slice(0, 2)
                        .map((t) => t.title)
                        .join("、")}
                      {p.risks.length > 2 ? "等 " + p.risks.length + " 项" : ""}。
                    </span>
                  )}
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
              <p>先在专业模式添加账户，录入现金和持仓，或从 CSV 导入。回到这里就能查看资产、收益和风险。</p>
              <div className="os-actions">
                <Button tone="solid" onClick={() => open("账户持仓")}>
                  进入专业模式记账
                  <ArrowRight />
                </Button>
                <Button onClick={review}>先看组合对比</Button>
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
          {planned && (
            <div className="personal-status">
              {paused ? "自动生成已暂停" : "每月 " + strategy.day_of_month + " 日生成清单"}
            </div>
          )}
          {has && planned && !month?.closed && plan.orders.length > 0 && (
            <div className="personal-orders">
              清单试算
              {buys > 0 && <strong>买入 {buys} 笔</strong>}
              {sells > 0 && <strong>卖出 {sells} 笔</strong>}
            </div>
          )}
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
                : planned
                  ? plan.strategy_name + " · 请先核对账户余额和持仓。"
                  : "设定目标比例后，按月核对持仓偏差、可用现金和交易费用。"}
          </p>
          <p>工作台不会自动买卖或转账。</p>
          <Button tone="link" onClick={() => open("月度调仓")}>
            {planned ? "在专业模式核对本月计划" : "去专业模式设置计划"}
            <ArrowRight />
          </Button>
        </section>
      </div>
      {has && (
        <div className="personal-details">
          {history && <HistoryChart series={p.series} masked={hidden} ordinary />}
          <section className="os-box qa-book">
            <div className="os-flex">
              <h2>
                <Landmark /> 当前持仓
              </h2>
              <span>{positions.length ? positions.length + " 项 · 现金另列" : "仅现金"}</span>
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
        </div>
      )}
      <p className="qa-notice">
        <Info />
        两种模式共用本机账本。{hidden ? "进入专业模式会显示金额。" : ""}请勿分享工作台访问链接。
      </p>
    </>
  )
}
