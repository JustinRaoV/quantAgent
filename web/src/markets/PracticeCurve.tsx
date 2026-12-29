import { useId, useMemo, useState } from "react"
import { signed } from "../core/format"

export interface Moment {
  month: number
  gain: number
  loss: number
}

function scale(curve: Moment[], metric: "gain" | "loss") {
  const values = curve.map((point) => point[metric])
  const low = Math.min(0, ...values)
  const high = Math.max(0, ...values)
  const span = high - low || 1
  const unit = 10 ** Math.floor(Math.log10(span / 3))
  const step = ([1, 2, 2.5, 5, 10].find((v) => v * unit >= span / 4) ?? 10) * unit
  const bottom = Math.floor(low / step) * step
  const top = high || low ? Math.ceil(high / step) * step : step * 2
  const ticks = Array.from({ length: 1 + Math.round((top - bottom) / step) }, (_, index) =>
    Number((bottom + step * index).toPrecision(4)),
  )
  const y = (value: number) => (100 * (top - value)) / (top - bottom)
  const x = (i: number) => (100 * i) / (values.length - 1)
  const path = values
    .map((value, i) => (i ? "L" : "M") + x(i).toFixed(3) + " " + y(value).toFixed(3))
    .join(" ")
  return { ticks, x, y, path }
}

export function PracticeCurve({ curve }: { curve: Moment[] }) {
  const id = useId()
  const [metric, choose] = useState<"gain" | "loss">("gain")
  const [cursor, inspect] = useState<number>()
  const { x, y, ticks, path } = useMemo(() => scale(curve, metric), [curve, metric])
  const index = cursor ?? curve.length - 1
  const point = curve[index]
  const value = point[metric]
  const caption = cursor === undefined ? "期末" : "第 " + point.month + " 月 · 第 " + (index + 1) + " 天"
  const label = metric === "gain" ? "累计收益" : "回撤"
  return (
    <div className={"practice-chart " + metric}>
      <div className="practice-axis">
        <span>
          {caption}
          <strong>{signed(value)}%</strong>
        </span>
        <div role="group" aria-label="模拟曲线">
          <button type="button" aria-pressed={metric === "gain"} onClick={() => choose("gain")}>
            累计收益
          </button>
          <button type="button" aria-pressed={metric === "loss"} onClick={() => choose("loss")}>
            回撤
          </button>
        </div>
      </div>
      <div
        className="practice-plot"
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") inspect(undefined)
        }}
        onPointerMove={(e) => {
          const { left, width } = e.currentTarget.getBoundingClientRect()
          inspect(Math.round(Math.min(1, Math.max(0, (e.clientX - left) / width)) * (curve.length - 1)))
        }}
      >
        {ticks.map((t) => (
          <div className="practice-tick" key={t} style={{ top: y(t) + "%" }}>
            <span>{t}%</span>
          </div>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient
              id={id}
              x1="0"
              x2="0"
              y1={metric === "gain" ? "0" : "1"}
              y2={metric === "gain" ? "1" : "0"}
            >
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.24" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.015" />
            </linearGradient>
          </defs>
          <path
            d={
              path + " L100 " + (metric === "gain" ? 100 : 0) + " L0 " + (metric === "gain" ? 100 : 0) + " Z"
            }
            fill={"url(#" + id + ")"}
          />
          <path
            d={path}
            fill="none"
            stroke="currentColor"
            strokeWidth="1.9"
            vectorEffect="non-scaling-stroke"
            strokeLinejoin="round"
          />
        </svg>
        <div
          className="practice-locator"
          style={{ left: x(index) + "%", borderWidth: cursor === undefined ? 0 : 1 }}
        >
          <i style={{ top: y(value) + "%" }} />
        </div>
        <input
          type="range"
          value={index}
          min={0}
          max={curve.length - 1}
          aria-label={"查看每日模拟" + label}
          aria-valuetext={caption + " " + label + signed(value) + "%"}
          onChange={(e) => inspect(e.currentTarget.valueAsNumber)}
          onBlur={() => inspect(undefined)}
          onKeyDown={(e) => {
            if (e.key === "Escape") inspect(undefined)
          }}
        />
      </div>
      <div className="practice-months" aria-hidden="true">
        <span>第 1 月</span>
        <span>6 月</span>
        <span>12 月</span>
        <span>18 月</span>
        <span>24 月</span>
      </div>
    </div>
  )
}
