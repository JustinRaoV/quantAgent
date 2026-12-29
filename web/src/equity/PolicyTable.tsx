import { pct } from "../core/format"
import { percent, policyNames, type PolicySignal } from "./model"

export function PolicyTable({ p, identify }: { p: PolicySignal; identify: (key: string) => string }) {
  const ranking = p.method === "momentum" || p.method === "relative"
  const covariance = p.method === "risk_budget" || p.method === "inverse_vol"
  return (
    <>
      <p className="eq-note eq-policy-note">
        {policyNames[p.method]} · {p.start} 至 {p.through} · {p.bars} 个交易日收益 · 规则留空 {pct(p.cash)}
      </p>
      <div className="eq-scroll" role="region" aria-label="ETF 配置信号" tabIndex={0}>
        <table className="eq-table">
          <thead>
            <tr>
              <th>候选标的</th>
              <th>{p.method === "risk_budget" ? "风险预算" : "输入预算"}</th>
              {covariance ? (
                <>
                  <th>年化波动</th>
                  <th>预估风险贡献</th>
                </>
              ) : (
                <th>{p.method === "trend" ? "偏离均线" : "区间收益"}</th>
              )}
              {ranking && <th>排名</th>}
              <th>本次目标</th>
            </tr>
          </thead>
          <tbody>
            {p.assets.map((v) => (
              <tr key={v.symbol}>
                <td>
                  <span className="eq-security">
                    <b>{identify(v.symbol)}</b>
                    <small>{v.symbol}</small>
                  </span>
                </td>
                <td>{pct(v.budget)}</td>
                {covariance ? (
                  <>
                    <td>{pct(v.vol)}</td>
                    <td>{pct(v.risk)}</td>
                  </>
                ) : (
                  <td>{percent(v.score ?? null)}</td>
                )}
                {ranking && <td>{v.rank ?? "—"}</td>}
                <td>
                  <b>{pct(v.weight)}</b>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
