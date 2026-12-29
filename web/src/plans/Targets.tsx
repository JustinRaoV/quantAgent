import { ChevronRight } from "lucide-react"
import { color, fmt, number, pct, signed } from "../core/format"
import { golden, type D, type Plan } from "../data"
import { Button, useDesk } from "../ui"
import { lotGap, projection } from "./projection"

import { AllocationRing, type Highlight } from "../charts/AllocationRing"

export function Ring({ items, focus, setFocus }: { items: Plan["buckets"] } & Highlight) {
  const { open } = useDesk()
  const current = items.find((x) => x.key === focus)
  const equal = items.every((x) => Number(x.target_pct) === Number(items[0].target_pct))
  const label = current ? current.label : equal ? "每类目标" : "配置项"
  const percent = current?.target_pct ?? (equal ? items[0].target_pct : undefined)
  return (
    <div className="ring-layout">
      <AllocationRing
        items={items.map((item, i) => ({ ...item, tint: color(i) }))}
        focus={focus}
        setFocus={setFocus}
        choose={(key) => open({ name: "bucket", key })}
      >
        <b>
          {percent != null ? (
            <>
              {number(percent)}
              <span>%</span>
            </>
          ) : (
            items.length
          )}
        </b>
        <small title={label}>{label}</small>
      </AllocationRing>
      <div className="legend">
        {items.map((item, i) => (
          <button
            key={item.key}
            data-highlighted={item.key === focus || undefined}
            onFocus={() => setFocus(item.key)}
            onBlur={() => setFocus(null)}
            onMouseEnter={() => setFocus(item.key)}
            onMouseLeave={() => setFocus(null)}
            onClick={() => open({ name: "bucket", key: item.key })}
          >
            <i style={{ background: color(i) }} />
            <span title={item.label}>{item.label}</span>
            {!equal && <small>{number(item.target_pct)}%</small>}
          </button>
        ))}
      </div>
    </div>
  )
}

export function Delta({ gap }: { gap: D }) {
  return gap == null ? (
    <span className="muted">—</span>
  ) : (
    <span className={Number(gap) > 0 ? "positive" : Number(gap) < 0 ? "negative" : ""}>{signed(gap)}</span>
  )
}

export function TargetTable({ plan, focus, setFocus }: { plan: Plan } & Highlight) {
  const { open } = useDesk()
  const after = projection(plan)
  return (
    <div className="table-wrap" role="region" aria-label="配置明细表" tabIndex={0}>
      <table className="targets">
        <thead>
          <tr>
            <th>资产类别</th>
            <th>{plan.total == null ? "目标占比" : "目标 / 当前占比"}</th>
            <th>目标金额 (¥)</th>
            <th>当前市值 (¥)</th>
            <th>目标差额 (¥)</th>
            {after && <th>预计调后占比</th>}
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          {plan.buckets.map((b, idx) => {
            const mapped = b.instruments.length > 0
            const symbols = b.instruments
              .map((x) => (x.symbol === golden ? "兴业银行积存金" : x.symbol))
              .filter((s, i, arr) => arr.indexOf(s) === i)
            return (
              <tr
                key={b.key}
                data-highlighted={b.key === focus || undefined}
                onMouseEnter={() => setFocus(b.key)}
                onMouseLeave={() => setFocus(null)}
                onFocus={() => setFocus(b.key)}
                onBlur={() => setFocus(null)}
              >
                <td>
                  <div className="asset-label">
                    <span className="swatch" style={{ background: color(idx) }} />
                    <div>
                      <strong>{b.label}</strong>
                      <small>{mapped ? symbols.join(" / ") : "待绑定代码"}</small>
                    </div>
                  </div>
                </td>
                <td>
                  <div className="plan-weight">
                    <span>
                      {number(b.target_pct)}%{b.weight != null && <small> / {pct(b.weight)}</small>}
                    </span>
                    <div aria-hidden="true">
                      <i
                        style={{ background: color(idx), width: Math.min(100, Number(b.target_pct)) + "%" }}
                      />
                      {b.weight != null && (
                        <em style={{ left: Math.max(0, Math.min(100, Number(b.weight))) + "%" }} />
                      )}
                    </div>
                  </div>
                </td>
                <td data-label={"目标 " + number(b.target_pct) + "%"}>{fmt(b.target)}</td>
                <td>{fmt(b.value)}</td>
                <td>
                  <Delta gap={b.gap} />
                </td>
                {after && (
                  <td className="target-after">
                    <strong>{pct(after.weights[idx])}</strong>
                    {b.residual != null && Number(b.residual) !== 0 && (
                      <small>
                        {Number(b.residual) > 0 ? "低" : "高"} {fmt(Math.abs(Number(b.residual)))}
                        {lotGap(b) && <span className="lot-rounding"> · 不足一手</span>}
                      </small>
                    )}
                  </td>
                )}
                <td>
                  <Button
                    tone="link"
                    onClick={() => (mapped ? open({ name: "bucket", key: b.key }) : open({ name: "plan" }))}
                  >
                    {mapped ? "查看详情" : "绑定代码"}
                    <ChevronRight />
                  </Button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
