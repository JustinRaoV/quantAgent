import type { PlanDialog } from "../app/panels"
import { ArrowRight, Calculator, RefreshCw } from "lucide-react"
import { useState } from "react"
import { form, money, number, pct } from "../core/format"
import { api } from "../core/http"
import { golden, listedTicker, type Bucket, type BucketKey } from "../data"
import { Lots } from "./Lots"
import { Strategy } from "./PlanEditor"
import { Login } from "./Login"
import { Reconcile } from "./Reconcile"
import { Brokers, Library, Templates } from "./Strategies"
import { Amount, Button, ErrorLine, Hint, Modal, useAction, useDesk } from "../ui"
import { checkLabels } from "./History"
import { MonthView, ReviewMonth } from "./Review"
import { Delta } from "./Targets"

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

export function MonthPanel({ panel: p }: { panel: PlanDialog }) {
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
