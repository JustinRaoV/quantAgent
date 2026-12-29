import { ArrowDownLeft, ArrowUpRight } from "lucide-react"
import { useState } from "react"
import { dateLabel, form, money, number, time } from "../core/format"
import { golden, type Month, type Plan } from "../data"
import PlanPrices from "../markets/PlanPrices"
import { Button, Field, Hint, Modal, Submit, useAction, useDesk } from "../ui"
import { Delta } from "./Targets"
import { projection, largestGap } from "./projection"

export function PlanDetail({ plan, record, home = false }: { plan: Plan; record?: Month; home?: boolean }) {
  const { open } = useDesk()
  const after = projection(plan)
  const gap = largestGap(plan)
  return (
    <div className={home ? "order-body padded" : "stack"}>
      {plan.missing.length > 0 ? (
        <Hint kind="warn">{plan.missing.join("。")}</Hint>
      ) : (
        <>
          {after && plan.orders.length > 0 && (
            <div className="order-summary">
              <dl aria-label="执行后估算，人民币折算">
                {(
                  [
                    ["预计卖出", after.sales],
                    ["预计买入", after.buys],
                    ["预计费用", after.fees],
                    ["计划内余款", after.cash],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{money(value)}</dd>
                  </div>
                ))}
              </dl>
              {gap && <p>{gap}</p>}
            </div>
          )}
          {!plan.orders.length && !plan.warnings.length && (
            <Hint kind="good">本次按策略规则和交易单位无需调整。</Hint>
          )}
          {plan.warnings.length > 0 && (
            <Hint kind="warn">
              {plan.warnings.map((x) => (
                <div key={x}>{x}</div>
              ))}
            </Hint>
          )}
          <div className="funds" aria-label="分账户余额" role="group">
            {plan.funds.map((f) => (
              <div key={f.account}>
                <strong>{f.name}</strong>
                <span>
                  预计余款 <b>{money(f.remaining, f.currency)}</b>
                </span>
                <small>
                  {f.cash_pct != null && Number(f.cash_pct) < 100
                    ? "可用现金的 " + number(f.cash_pct) + "% · "
                    : "可用 "}
                  {money(f.start, f.currency)} · 预估费用 {money(f.fees, f.currency)}
                </small>
                {f.fx_quote && (
                  <small>
                    1 {f.currency} = {number(f.rate)} CNY · {f.fx_quote.day} · {f.fx_quote.source}
                  </small>
                )}
              </div>
            ))}
          </div>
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

export function ReviewMonth() {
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

export function MonthView({ item }: { item: Month }) {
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
