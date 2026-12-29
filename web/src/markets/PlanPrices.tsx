import { useEffect, useState } from "react"
import { api } from "../core/http"
import { listedTicker, type Plan } from "../data"
import { External, Hint } from "../ui"
import { noticeUrl, sign, stamp, tone, type Board } from "./model"

/** A local cross-check. Nothing here changes a reconciled quote or an order. */
export default function PlanPrices({ plan }: { plan: Plan }) {
  const codes = [
    ...new Set(plan.buckets.flatMap((b) => b.instruments.map((p) => p.symbol)).filter(listedTicker)),
  ]
  const key = codes.join(",")
  const [book, put] = useState<Board>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    if (!key) return
    let version = 0
    function load() {
      const current = ++version
      void api<Board>("markets")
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
  }, [key])
  if (!key) return null
  if (failed) return <Hint kind="warn">本机行情读取失败，请另行核对折溢价和交易状态。</Hint>
  if (!book) return <small role="status">正在核对本机 ETF 资料…</small>
  const rows = codes.map((symbol) => ({ symbol, q: book.items.find((row) => row.symbol === symbol) }))
  const alerts = rows.filter((r) => r.q?.alert).length
  const problems = rows.filter(
    ({ q }) => !q?.premium || q.indicative == null || !q.fetched.notices || q.issues.length > 0,
  ).length
  return (
    <details className="m-plan-prices" open={!!alerts}>
      <summary>
        调仓前核对 · {rows.length} 只场内 ETF
        {alerts > 0 && <b>{alerts} 只涉及交易公告</b>}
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
                参考折溢价 <b className={tone(q.indicative)}>{sign(q.indicative)}</b>
                <small>{q.indicative == null ? "无有效快照配对" : stamp(q.at)}</small>
              </span>
              <span>
                同日折溢价 <b className={tone(q.premium?.pct)}>{sign(q.premium?.pct)}</b>
                <small>{q.premium?.day ?? "缺少同日净值"}</small>
              </span>
              <span>
                {q.alert ? (
                  <External href={noticeUrl(symbol, q.alert)}>{q.alert.topic}</External>
                ) : q.fetched.notices ? (
                  "未收录相关标题"
                ) : (
                  "缺少公告资料"
                )}
                <small>{q.alert?.day ?? (q.fetched.notices ? stamp(q.fetched.notices) + " 读取" : "")}</small>
              </span>
              {!!q.issues.length && <small>{q.issues.join("。")}</small>}
            </>
          ) : (
            <span>本机暂无已核实资料</span>
          )}
        </div>
      ))}
      <small>
        上述信息只供复核，不改变清单报价和数量。跨境净值可能滞后。公告只核对标题，交易状态以券商终端为准。
      </small>
    </details>
  )
}
