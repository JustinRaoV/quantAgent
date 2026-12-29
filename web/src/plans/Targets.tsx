import { ChevronRight } from "lucide-react"
import { color, fmt, number, pct, signed } from "../core/format"
import { golden, type Bucket, type BucketKey, type D, type Plan } from "../data"
import { Button, useDesk } from "../ui"

type Highlight = { focus: BucketKey | null; setFocus: (key: BucketKey | null) => void }

export function Ring({ items, focus, setFocus }: { items: Bucket[] } & Highlight) {
  const { open } = useDesk()
  const current = items.find((x) => x.key === focus)
  const equal = items.every((x) => Number(x.target_pct) === Number(items[0].target_pct))
  const label = current ? current.label : equal ? "每类目标" : "配置项"
  const percent = current?.target_pct ?? (equal ? items[0].target_pct : undefined)
  const start = (i: number) => items.slice(0, i).reduce((sum, x) => sum + Number(x.target_pct), 0)
  const gap = (item: Bucket) => (items.length === 1 ? 0 : Math.min(Number(item.target_pct) * 0.12, 1))
  return (
    <div className="ring-layout">
      <div className="ring">
        <svg
          viewBox="0 0 160 160"
          aria-label={"目标配置 " + items.map((i) => i.label + " " + number(i.target_pct) + "%").join("，")}
          role="img"
        >
          {items.map((item, i) => (
            <circle
              key={item.key}
              pathLength="100"
              fill="none"
              cx="80"
              cy="80"
              r="67"
              stroke={color(i)}
              strokeWidth={focus === item.key ? 23 : 19}
              opacity={!focus || focus === item.key ? 1 : 0.27}
              strokeDasharray={String(Number(item.target_pct) - gap(item)) + " 100"}
              transform={"rotate(" + (-90 + (start(i) + gap(item) / 2) * 3.6) + " 80 80)"}
              onClick={() => open({ name: "bucket", key: item.key })}
              onMouseEnter={() => setFocus(item.key)}
              onMouseLeave={() => setFocus(null)}
            />
          ))}
        </svg>
        <div className="ring-label">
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
        </div>
      </div>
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
  return (
    <div className="table-wrap" role="region" aria-label="配置明细表" tabIndex={0}>
      <table className="targets">
        <thead>
          <tr>
            <th>资产类别</th>
            <th>{plan.total == null ? "目标占比" : "目标 / 当前占比"}</th>
            <th>目标金额 (¥)</th>
            <th>当前市值 (¥)</th>
            <th>调整差额 (¥)</th>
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
                <td>{fmt(b.target)}</td>
                <td>{fmt(b.value)}</td>
                <td>
                  <Delta gap={b.gap} />
                  {b.residual != null && Number(b.residual) !== 0 && (
                    <small>
                      预计仍{Number(b.residual) > 0 ? "低" : "高"} {fmt(Math.abs(Number(b.residual)))}
                    </small>
                  )}
                </td>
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
