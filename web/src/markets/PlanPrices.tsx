import { useEffect, useState } from "react"
import { api } from "../core/http"
import { listedTicker, type Plan } from "../data"
import { External, Hint } from "../ui"
import { noticeUrl, sign, stamp, tone, type Notice } from "./model"
import { readPrefs } from "../screen/preferences"
import { age, iso } from "../screen/model"
import "./plan-prices.css"

type Point = { day: string; pct: number; source: string }
interface Check {
  name: string
  symbol: string
  snapshot: Point | null
  premium: Point | null
  alert: Notice | null
  notices: string | null
  issues: string[]
}

/** A local cross-check. Nothing here changes a reconciled quote or an order. */
export default function PlanPrices({ plan, expanded = false }: { plan: Plan; expanded?: boolean }) {
  const codes = [
    ...new Set(plan.buckets.flatMap((b) => b.instruments.map((p) => p.symbol)).filter(listedTicker)),
  ]
  const key = codes.join(",")
  const id = plan.strategy_id || "main"
  const [book, put] = useState<Check[]>()
  const threshold = Number(readPrefs().warning)
  const [failed, fail] = useState(false)
  useEffect(() => {
    if (!key) return
    put(undefined)
    fail(false)
    let version = 0
    function load() {
      const current = ++version
      void api<Check[]>("markets/plan?strategy_id=" + encodeURIComponent(id))
        .then((value) => {
          if (current !== version) return
          put(value)
          fail(false)
        })
        .catch(() => {
          if (current === version) fail(true)
        })
    }
    load()
    window.addEventListener("focus", load)
    return () => {
      version++
      window.removeEventListener("focus", load)
    }
  }, [key, id])
  if (!key) return null
  if (failed) return <Hint kind="warn">本机行情读取失败，请另行核对折溢价和交易状态。</Hint>
  if (!book) return <small role="status">正在核对本机 ETF 资料…</small>
  const rows = codes.map((symbol) => ({ symbol, q: book.find((row) => row.symbol === symbol) }))
  const alerts = rows.filter((r) => r.q?.alert).length
  const stale = (day?: string | null) => age(plan.asof, iso(day ?? undefined)) > 4
  const high = rows.filter(({ q }) => q?.snapshot && !stale(q.snapshot.day) && q.snapshot.pct > threshold)
  const problems = rows.filter(
    ({ q }) =>
      !q || stale(q.snapshot?.day) || stale(q.premium?.day) || stale(q.notices) || q.issues.length > 0,
  ).length
  return (
    <details className="m-plan-prices" open={expanded || !!alerts}>
      <summary>
        调仓前核对 · {rows.length} 只场内 ETF
        {alerts > 0 && <b>{alerts} 只涉及交易公告</b>}
        {!!high.length && (
          <b>
            {high.length} 只参考溢价超过 {threshold}% 提醒值
          </b>
        )}
        {problems > 0 && <span>{problems} 只资料待核</span>}
      </summary>
      {rows.map(({ symbol, q }) => (
        <div key={symbol}>
          <span>
            <strong>{q?.name || symbol}</strong>
            {q && <small>{symbol}</small>}
          </span>
          {q ? (
            <>
              <span>
                参考折溢价 <b className={tone(q.snapshot?.pct)}>{sign(q.snapshot?.pct)}</b>
                <small>
                  {q.snapshot?.pct == null
                    ? "无有效快照配对"
                    : stamp(q.snapshot.day) + " · " + q.snapshot.source}
                </small>
              </span>
              <span>
                同日折溢价 <b className={tone(q.premium?.pct)}>{sign(q.premium?.pct)}</b>
                <small>{q.premium ? q.premium.day + " · " + q.premium.source : "缺少同日净值"}</small>
              </span>
              <span>
                {q.alert ? (
                  <External href={noticeUrl(symbol, q.alert)}>{q.alert.topic}</External>
                ) : q.notices ? (
                  "未收录相关标题"
                ) : (
                  "缺少公告资料"
                )}
                <small>{q.alert?.day ?? (q.notices ? stamp(q.notices) + " 读取" : "")}</small>
              </span>
              {!!q.issues.length && <small>{q.issues.join("。")}</small>}
            </>
          ) : (
            <span>本机暂无已核实资料</span>
          )}
        </div>
      ))}
      <small>
        缺失、异常或超过 4
        天的资料请在深度行情中核对。跨境净值可能滞后。公告仅匹配标题。上述信息不改变清单报价和数量。
      </small>
    </details>
  )
}
