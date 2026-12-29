import { useEffect, useState } from "react"
import { CheckCircle2, CircleAlert, LoaderCircle } from "lucide-react"
import { api, err } from "../core/http"
import { fmt, money, pct } from "../core/format"
import { Button, ErrorLine, Modal } from "../ui"
import type { BasketSnapshot } from "./basket"
import { percent, root, tone, type Result, type Snapshot } from "./model"

type Part = Pick<Result, "start" | "end" | "sessions" | "stats" | "benchmark">
const labels = { signals: "选股与目标", orders: "模拟委托", events: "权益事件", curve: "每日资产" }
type Receipts = Record<keyof typeof labels, { ok: boolean; count: number; first?: string }>
interface Validation {
  run_id: string
  fingerprint: string
  through: string
  ok: boolean
  checks: Receipts
  members: Record<string, Receipts>
  early: Part
  later: Part | null
  issue: string | null
}

function Findings({ data }: { data: Validation }) {
  const { early, later, ok, checks } = data
  const metrics: [string, (p: Part) => string][] = [
    ["覆盖区间", (p) => p.start + " 至 " + p.end],
    ["交易日", (p) => fmt(p.sessions, 0) + " 日"],
    ["累计收益", (p) => percent(p.stats.return_pct)],
    ["年化收益", (p) => percent(p.stats.cagr)],
    ["最大回撤", (p) => pct(p.stats.max_drawdown)],
    ["夏普比率", (p) => fmt(p.stats.sharpe)],
    ["成交 / 未执行", (p) => p.stats.trade_count + " / " + p.stats.blocked],
    ["交易成本", (p) => money(p.stats.trade_cost)],
  ]
  if (early.benchmark) metrics.splice(4, 0, ["基准累计收益", (p) => percent(p.benchmark?.return_pct)])
  return (
    <>
      <div className={"eq-proof " + (ok ? "verified" : "failed")} role="status">
        {ok ? <CheckCircle2 /> : <CircleAlert />}
        <div>
          <b>{ok ? "截断后，已有记录一致" : "截断后发现差异，请暂停使用本次结果"}</b>
          <p>仅保留截至 {data.through} 的日线与事件，逐条核对两次回放的重合部分。</p>
        </div>
      </div>
      <div className="eq-proof-list">
        {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => {
          const row = checks[key]
          return (
            <div key={key}>
              <small>{labels[key]}</small>
              <strong className={row.ok ? "" : "eq-warn"}>
                {row.ok
                  ? fmt(row.count, 0) + (key === "curve" ? " 天" : key === "signals" ? " 期" : " 项")
                  : "差异 · " + row.first}
              </strong>
            </div>
          )
        })}
      </div>
      {!!Object.keys(data.members).length && (
        <div className="eq-scroll" tabIndex={0} role="region" aria-label="子策略截断核验">
          <table className="eq-table">
            <thead>
              <tr>
                <th>子策略</th>
                <th>调仓</th>
                <th>委托</th>
                <th>权益</th>
                <th>逐日资产</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(data.members).map(([name, proof]) => (
                <tr key={name}>
                  <td>{name}</td>
                  {(Object.keys(labels) as (keyof typeof labels)[]).map((key) => (
                    <td key={key} className={proof[key].ok ? "" : "eq-warn"}>
                      {proof[key].ok ? fmt(proof[key].count, 0) : "差异 " + proof[key].first}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="eq-note">仅核对该分界日。行情源事后修订、预处理错误、手选标的和调参偏差仍需独立检查。</p>
      <div className="eq-between eq-wrap">
        <h3>分段独立建仓</h3>
        <small>每段从 {money(early.stats.initial, "CNY", 0)} 开始</small>
      </div>
      {later ? (
        <div className="eq-scroll" tabIndex={0} role="region" aria-label="前后段独立复测">
          <table className="eq-table eq-partition">
            <thead>
              <tr>
                <th>指标</th>
                <th>前段</th>
                <th>后段</th>
              </tr>
            </thead>
            <tbody>
              {metrics.map(([k, f]) => (
                <tr key={k}>
                  <td>{k}</td>
                  {[early, later].map((p) => (
                    <td key={p.start} className={k === "累计收益" ? tone(p.stats.return_pct) : ""}>
                      {f(p)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ErrorLine error={"后段未独立建仓。" + data.issue} />
      )}
      <p className="eq-note">
        后段可以读取此前的行情预热，不继承前段仓位或现金。两段收益不能直接相加。若已看过全段表现，分段复测仍属样本内分析。
      </p>
    </>
  )
}

export function Verify({ snapshot, close }: { snapshot: Snapshot | BasketSnapshot; close: () => void }) {
  const { result: r, study } = snapshot
  const count = r.curve.length
  const split = (fraction: number) =>
    r.curve[Math.min(count - 3, Math.max(1, Math.round(count * fraction) - 1))].day
  const [date, edit] = useState(() => split(0.5))
  const [pending, check] = useState(date)
  const [data, update] = useState<Validation>()
  const [error, fail] = useState("")
  const first = r.curve[1].day,
    last = r.curve[count - 3].day
  const valid = date && date >= first && date <= last
  useEffect(() => {
    if (!pending) return
    let active = true
    fail("")
    update(undefined)
    void api<Validation>(root + "/verify", { study, until: pending, fingerprint: r.fingerprint })
      .then((result) => {
        if (!active) return
        if (result.run_id !== r.run_id || result.fingerprint !== r.fingerprint)
          throw new Error("回测版本已经改变，请重新运行")
        update(result)
      })
      .catch((e) => {
        if (active) fail(err(e))
      })
      .finally(() => {
        if (active) check("")
      })
    return () => {
      active = false
    }
  }, [pending, study, r])
  return (
    <Modal wide title="回放核验" subtitle={study.name + " · " + r.start + " 至 " + r.end} onDismiss={close}>
      <div className="eq-modal-content">
        <div className="eq-proof-tools">
          <label>
            前段截至
            <input
              aria-label="前段截至"
              type="date"
              min={first}
              max={last}
              value={date}
              onChange={(e) => edit(e.currentTarget.value)}
              disabled={!!pending}
            />
          </label>
          <div className="segments">
            {[0.25, 0.5, 0.75].map((x) => (
              <button
                key={x}
                disabled={!!pending}
                onClick={() => edit(split(x))}
                aria-pressed={split(x) === date}
              >
                {Math.round(x * 100)}%
              </button>
            ))}
          </div>
          <Button tone="solid" disabled={!!pending || !valid} onClick={() => check(date)}>
            重新核验
          </Button>
        </div>
        {!valid && <ErrorLine error={"选择 " + first + " 至 " + last + "，前后各留两个交易日"} />}
        {pending ? (
          <div className="eq-loading" role="status">
            <LoaderCircle className="spin" />
            正在移除后续行情并分段重跑…
          </div>
        ) : error ? (
          <ErrorLine error={error} />
        ) : (
          data && (
            <>
              {date !== data.through && (
                <small>
                  下方为截至 {data.through} 收盘的结果。调整日期后请重新核验，休市日按上一交易日处理。
                </small>
              )}
              <Findings data={data} />
            </>
          )
        )}
      </div>
    </Modal>
  )
}
