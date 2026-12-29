import { useChartWindow } from "../ChartWindow"
import { useMemo, useRef, useState, useLayoutEffect, type KeyboardEvent } from "react"
import { fmt, money } from "../core/format"
import { percent } from "../equity/model"
import { friendly, shades, type Trial } from "./model"

type View = "收益" | "回撤" | "资产"
function ticks(low: number, high: number, n: number) {
  const step = Math.max((high - low) / n, 0.000001)
  const power = Math.pow(10, Math.floor(Math.log10(step)))
  const size = ([1, 2, 2.5, 4, 5, 10].find((v) => step <= v * power) ?? 10) * power
  const start = Math.floor(low / size)
  const end = Math.max(start + 1, Math.ceil(high / size))
  return Array.from({ length: end - start + 1 }, (_, i) => size * (start + i))
}
export function CurveChart({
  lines,
  simple = false,
  compact = false,
}: {
  lines: Trial[]
  simple?: boolean
  compact?: boolean
}) {
  const stage = useChartWindow()
  const [view, show] = useState<View>(simple ? "资产" : "收益")
  const host = useRef<HTMLDivElement>(null)
  const [width, resize] = useState(760)
  const [at, trace] = useState<number>()
  useLayoutEffect(() => {
    const el = host.current!
    const watch = new ResizeObserver(([v]) => {
      if (v.contentRect.width > 0) resize(Math.round(v.contentRect.width))
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [stage.wide])
  const height = stage.height ?? (compact ? 210 : width < 540 ? 224 : simple ? 280 : 252)
  const cap = Number(lines[0].study.capital)
  const left = width < 440 ? 49 : 63
  const right = width - 10
  const top = 12,
    bottom = height - 30
  const cash = view === "资产"
  const price = (n: number) => (cash ? money(n, "CNY", 0) : percent(n))
  const data = lines[0].result.curve
  const last = data.length
  const day = (i: number) => (i === 0 ? "起始资金" : data[i - 1][0])
  const lower = cash ? cap : 0
  const model = useMemo(() => {
    const series = lines.map((line) => [
      lower,
      ...line.result.curve.map((v) => (cash ? v[1] : view === "回撤" ? v[2] : 100 * (v[1] / cap - 1))),
    ])
    let a = lower,
      b = lower
    for (const v of series)
      for (const y of v) {
        a = Math.min(a, y)
        b = Math.max(b, y)
      }
    const marks = ticks(a === b ? a - 1 : a, a === b ? b + 1 : b, 5)
    const y = (v: number) => bottom - ((v - marks[0]) / (marks.at(-1)! - marks[0])) * (bottom - top)
    const x = (i: number) => left + ((right - left) * i) / last
    const paths = series.map((v) =>
      v.map((p, i) => (i === 0 ? "M" : "L") + x(i).toFixed(1) + " " + y(p).toFixed(2)).join(""),
    )
    const n = Math.max(2, Math.min(8, Math.floor((right - left) / 92)))
    return {
      marks,
      x,
      y,
      paths,
      series,
      dates: Array.from({ length: n }, (_, i) => Math.max(1, Math.round((i / (n - 1)) * last))),
    }
  }, [lines, view, cap, lower, bottom, cash, right, left, last])
  const { marks, x, y, paths, series, dates } = model
  const current = Math.min(at ?? last, last)
  const selected = lines[0]
  function move(e: KeyboardEvent) {
    const values: Record<string, number> = {
      ArrowLeft: current - 1,
      ArrowRight: current + 1,
      PageUp: current + 20,
      PageDown: current - 20,
      Home: 0,
      End: last,
    }
    if (e.key === "Escape") {
      trace(undefined)
      return
    }
    if (e.key in values) {
      e.preventDefault()
      trace(Math.max(0, Math.min(last, values[e.key])))
    }
  }
  return (
    <div className="qa-curve" {...stage.frame}>
      {stage.present(
        <>
          <div className="os-flex">
            <h3>{cash ? "模拟资产" : view === "收益" ? "累计收益" : "距历史高点的跌幅"}</h3>
            <div className="chart-tools">
              <div className="os-select" role="group" aria-label="曲线指标">
                {(["资产", "收益", "回撤"] as View[]).map((k) => (
                  <button aria-pressed={view === k} onClick={() => show(k)} key={k}>
                    {k}
                  </button>
                ))}
              </div>
              {stage.button}
            </div>
          </div>
          <div className="qa-legend">
            <time>{day(current)}</time>
            {lines.map(({ key, study }, i) => (
              <span key={key}>
                <i style={{ borderColor: shades[key], borderTopStyle: i ? "dashed" : "solid" }} />
                {simple ? friendly[key] : study.name}
                <b>{price(series[i][current])}</b>
              </span>
            ))}
          </div>
          <div
            ref={host}
            role="slider"
            tabIndex={0}
            aria-label="按交易日查看模拟曲线"
            aria-valuemin={0}
            aria-valuemax={last}
            aria-valuenow={current}
            aria-valuetext={
              day(current) +
              "，" +
              lines
                .map((r, i) => (simple ? friendly[r.key] : r.study.name) + " " + price(series[i][current]))
                .join("，")
            }
            className="qa-canvas"
            onKeyDown={move}
            onPointerMove={(e) => {
              const rect = e.currentTarget.getBoundingClientRect()
              trace(
                Math.max(
                  0,
                  Math.min(last, Math.round(((e.clientX - rect.left - left) / (right - left)) * last)),
                ),
              )
            }}
            onPointerDown={(e) =>
              trace(
                Math.max(
                  0,
                  Math.min(
                    last,
                    Math.round(
                      ((e.clientX - e.currentTarget.getBoundingClientRect().left - left) / (right - left)) *
                        last,
                    ),
                  ),
                ),
              )
            }
            onPointerLeave={(e) => {
              if (e.pointerType === "mouse") trace(undefined)
            }}
            onBlur={() => trace(undefined)}
          >
            <svg width="100%" height={height} viewBox={"0 0 " + width + " " + height} aria-hidden="true">
              {marks.map((v, i) => (
                <g key={i}>
                  <line
                    x1={left}
                    x2={right}
                    y1={y(v)}
                    y2={y(v)}
                    stroke={v === lower ? "var(--stroke)" : "var(--border)"}
                    strokeDasharray={v === lower ? "" : "3 3"}
                  />
                  <text x={left - 10} y={y(v) + 4} textAnchor="end">
                    {cash ? fmt(v / 10000, Math.abs(v / 10000) < 1 ? 2 : 1, 0) + "万" : fmt(v, 1, 0) + "%"}
                  </text>
                </g>
              ))}
              {cash && !marks.includes(cap) && (
                <line
                  x1={left}
                  x2={right}
                  y1={y(cap)}
                  y2={y(cap)}
                  stroke="var(--stroke)"
                  strokeDasharray="5 4"
                />
              )}
              {dates.map((i, j) => (
                <text
                  key={i}
                  x={x(i)}
                  y={height - 5}
                  textAnchor={j === 0 ? "start" : j === dates.length - 1 ? "end" : "middle"}
                >
                  {day(i).slice(0, 7).replace("-", ".")}
                </text>
              ))}
              {lines
                .map(({ key }, i) => (
                  <path
                    key={key}
                    d={paths[i]}
                    stroke={shades[key]}
                    fill="none"
                    strokeWidth={i ? 1.65 : 2.2}
                    strokeLinejoin="round"
                    strokeDasharray={i === 1 ? "6 3" : i ? "3 2" : ""}
                  />
                ))
                .reverse()}
              {at != null && (
                <line
                  x1={x(current)}
                  x2={x(current)}
                  y1={top}
                  y2={bottom}
                  stroke="var(--subtle)"
                  strokeDasharray="4 3"
                />
              )}
              {lines.map(({ key }, i) => (
                <circle
                  key={key}
                  cx={x(current)}
                  cy={y(series[i][current])}
                  r={i ? 3.4 : 4.3}
                  fill={shades[key]}
                  stroke="var(--surface)"
                  strokeWidth="1.5"
                />
              ))}
            </svg>
          </div>
          <div className="qa-curve-foot">
            <span>
              {selected.result.start} 至 {selected.result.end} · {fmt(last, 0)} 个交易日
            </span>
            <span>滑动或按 ← → 查看</span>
          </div>
        </>,
        simple ? friendly[selected.key] : selected.study.name,
        "历史模拟 · " + selected.result.start + " 至 " + selected.result.end,
      )}
    </div>
  )
}
