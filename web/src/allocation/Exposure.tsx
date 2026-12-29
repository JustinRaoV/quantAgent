import { useState } from "react"
import { ArrowUpRight } from "lucide-react"
import { color, fmt, pct } from "../core/format"
import { ink, title, weight, yuan, type AllocationData, type Result } from "./model"

const labels = { mean: "实际仓位", target: "目标仓位", risk: "风险贡献" }
type Field = keyof typeof labels
function ringPoint(i: number) {
  return [100 + 83 * Math.sin(i * Math.PI * 2), 100 - 83 * Math.cos(i * Math.PI * 2)]
}
function arc(a: number, b: number) {
  const gap = Math.min(0.0025, (b - a) / 5)
  const [x, y] = ringPoint(a + gap)
  const [u, v] = ringPoint(b - gap)
  return "M" + x + " " + y + "A83 83 0 " + (b - a - 2 * gap > 0.5 ? 1 : 0) + " 1 " + u + " " + v
}

function ringSegments(positions: Result["risk"]["rows"], field: Field) {
  const ids = Object.values(ink)
  const order = positions.toSorted((a, b) => ids.indexOf(ink[a.symbol]) - ids.indexOf(ink[b.symbol]))
  const rows = []
  let angle = 0
  for (const [index, row] of order.entries()) {
    const from = angle
    const value = row[field]
    if (value && value > 0) angle += value / 100
    rows.push({ ...row, from, to: angle, valueShown: value, tone: ink[row.symbol] ?? color(index) })
  }
  return rows
}

export function Exposure({
  data,
  result,
  inspect,
  ordinary,
}: {
  data: AllocationData
  result: Result
  inspect?: () => void
  ordinary?: boolean
}) {
  const [field, pick] = useState<Field>("mean")
  const [hover, set] = useState<string>()
  const [locked, lock] = useState<string>()
  const over = hover ?? locked
  const toggle = (key: string) => {
    lock(locked === key ? undefined : key)
    set(undefined)
  }
  const rows = ringSegments(result.risk.rows, field)
  const active = rows.find((x) => x.symbol === over)
  const cash = rows.find((x) => x.symbol === "cash")
  return (
    <section className="aa-exposure">
      <div className="aa-heading">
        <h2>{ordinary ? "资金去向" : "配置结构"}</h2>
        {inspect && (
          <button onClick={inspect} aria-label="明细，查看持仓归因">
            明细 <ArrowUpRight />
          </button>
        )}
      </div>
      <div className="aa-tabs" role="group" aria-label="配置结构指标">
        {(Object.keys(labels) as Field[]).map((k) => (
          <button
            key={k}
            aria-pressed={field === k}
            onClick={() => {
              pick(k)
              lock(undefined)
              set(undefined)
            }}
          >
            {ordinary ? { mean: "实际", target: "计划", risk: "风险" }[k] : labels[k]}
          </button>
        ))}
      </div>
      {field === "risk" ? (
        <>
          <div className="aa-risk-bars">
            {rows
              .filter((v) => v.symbol !== "cash")
              .map((x) => (
                <div key={x.symbol}>
                  <div>
                    <span>{title(data, x.symbol)}</span>
                    <b>{pct(x.risk)}</b>
                  </div>
                  <div className="aa-track">
                    <i style={{ width: Math.min(100, Math.abs(x.risk ?? 0)) + "%", background: x.tone }} />
                  </div>
                </div>
              ))}
          </div>
          <small>按每日净盈亏与组合收益的协方差计算。负数代表这段时间抵消了部分波动。</small>
        </>
      ) : (
        <>
          <div className={"aa-donut-box" + (rows.length > 6 ? " many" : "")}>
            <div className="aa-donut">
              <svg viewBox="0 0 200 200" aria-hidden="true">
                {rows.map(
                  (row) =>
                    row.to > row.from && (
                      <path
                        key={row.symbol}
                        d={arc(row.from, row.to)}
                        stroke={row.tone}
                        fill="none"
                        strokeWidth={over === row.symbol ? 31 : 27}
                        opacity={over && over !== row.symbol ? 0.48 : 1}
                        onPointerEnter={(e) => {
                          if (e.pointerType === "mouse") set(row.symbol)
                        }}
                        onClick={() => toggle(row.symbol)}
                        onPointerLeave={() => set(undefined)}
                      />
                    ),
                )}
              </svg>
              <div>
                <span>{active ? title(data, active.symbol) : "模拟本金"}</span>
                <strong>
                  {active
                    ? weight(active.valueShown)
                    : result.initial % 10000 === 0
                      ? fmt(result.initial / 10000, 0) + " 万"
                      : yuan(result.initial)}
                </strong>
              </div>
            </div>
            <div className="aa-assets" onPointerLeave={() => set(undefined)}>
              {rows.map((x) => (
                <button
                  type="button"
                  key={x.symbol}
                  aria-pressed={locked === x.symbol}
                  onClick={() => toggle(x.symbol)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      lock(undefined)
                      set(undefined)
                    }
                  }}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") set(x.symbol)
                  }}
                  onFocus={(e) => {
                    if (e.currentTarget.matches(":focus-visible")) set(x.symbol)
                  }}
                  onBlur={() => set(undefined)}
                  className={over === x.symbol ? "on" : ""}
                >
                  <i style={{ background: x.tone }} />
                  <span>{title(data, x.symbol)}</span>
                  <strong>{weight(x.valueShown)}</strong>
                </button>
              ))}
            </div>
          </div>
          <small>
            {active
              ? title(data, active.symbol) +
                " · 平均仓位 " +
                weight(active.mean) +
                "，目标 " +
                weight(active.target) +
                "。"
              : field === "mean"
                ? "按每日收盘仓位取平均，含未成交与整手限制。"
                : "按交易日平均目标计算，组合按期初预算加权。"}
            {!active && cash && field === "mean" && cash.mean - cash.target > 1
              ? "现金比目标多 " + fmt(cash.mean - cash.target) + " 个百分点。"
              : ""}
          </small>
        </>
      )}
    </section>
  )
}
