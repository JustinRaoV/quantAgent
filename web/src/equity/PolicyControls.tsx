import { equal, fixedSum, policyNames, type PolicyRule, type Study } from "./model"

export function defaults(method: string): PolicyRule | null {
  switch (method) {
    case "risk_budget":
      return { method, lookback: 126, shrink_pct: 25 }
    case "inverse_vol":
      return { method, lookback: 126 }
    case "relative":
    case "momentum":
      return { method, lookback: 126, top: 2 }
    case "trend":
      return { method, months: 10 }
    default:
      return null
  }
}
export function even(rule?: PolicyRule | null) {
  return !!rule && (rule.method === "inverse_vol" || "top" in rule)
}
export function explanation(r: PolicyRule) {
  switch (r.method) {
    case "risk_budget":
      return "下方比例是相对风险预算。按历史协方差求解实际资金权重，不使用杠杆。"
    case "inverse_vol":
      return "候选池等分标记，按历史波动率的倒数分配资金。"
    case "relative":
      return "在等分候选池内选收益最高的几只，负收益仍可能入选。"
    case "momentum":
      return "等分席位，只持有回看收益为正的前几只，其余席位留现金。"
    case "trend":
      return "含分红总回报高于月均线才持有。月中使用当时已知的最近收盘。"
  }
}
export function PolicyControls({ s, patch }: { s: Study; patch: (v: Partial<Study>) => void }) {
  const r = s.rule
  return (
    <div className="policy-fields">
      <label>
        ETF 配置规则
        <select
          aria-label="ETF 配置规则"
          value={r?.method ?? ""}
          onChange={(e) => {
            const rule = defaults(e.target.value)
            patch({
              rule,
              fixed: even(rule)
                ? equal(
                    s.fixed.map((x) => x.symbol),
                    fixedSum(s),
                  )
                : s.fixed,
            })
          }}
        >
          <option value="">固定权重</option>
          {Object.entries(policyNames).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
      </label>
      {r && (
        <>
          <div>
            {"lookback" in r && (
              <label>
                回看交易日
                <input
                  type="number"
                  min={20}
                  max={750}
                  value={r.lookback || ""}
                  onChange={(e) => patch({ rule: { ...r, lookback: Number(e.target.value) } })}
                />
              </label>
            )}
            {"shrink_pct" in r && (
              <label>
                收缩比例（%）
                <input
                  type="number"
                  min={0}
                  max={100}
                  step=".01"
                  value={r.shrink_pct}
                  onChange={(e) => patch({ rule: { ...r, shrink_pct: e.target.value } })}
                />
              </label>
            )}
            {"top" in r && (
              <label>
                入选数量
                <input
                  type="number"
                  min={1}
                  max={s.fixed.length || 20}
                  value={r.top || ""}
                  onChange={(e) => patch({ rule: { ...r, top: Number(e.target.value) } })}
                />
              </label>
            )}
            {"months" in r && (
              <label>
                均线月数
                <input
                  min={2}
                  max={36}
                  type="number"
                  value={r.months || ""}
                  onChange={(e) => patch({ rule: { ...r, months: Number(e.target.value) } })}
                />
              </label>
            )}
          </div>
          <small>{explanation(r)}</small>
        </>
      )}
    </div>
  )
}
