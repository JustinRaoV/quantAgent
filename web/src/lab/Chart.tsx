import { Detach, backtestSnapshot } from "../DetachedChart"
import { useChartWindow } from "../ChartWindow"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { ChevronDown, X } from "lucide-react"
import { fmt, money, pct } from "../core/format"
import { Button, IconButton } from "../ui"
import { label, type Result, type Snapshot } from "./model"

const percent = (v: number | null | undefined) => (v != null && v > 0 ? "+" : "") + pct(v)
const axis = (lo: number, hi: number, n: number) => {
  const span = Math.max(hi - lo, 0.1)
  const power = 10 ** Math.floor(Math.log10(span / n))
  const step = ([1, 2, 2.5, 5, 10].find((x) => x * power >= span / n) ?? 10) * power
  const min = Math.floor(lo / step) * step
  const max = Math.ceil(hi / step) * step
  return Array.from({ length: Math.max(2, Math.round((max - min) / step) + 1) }, (_, i) => min + i * step)
}
export function Curve({
  result: r,
  drawdown,
  other,
  base,
  selectDay,
  marked,
  height,
}: {
  result: Pick<Result, "start" | "end" | "sessions" | "curve"> & { benchmark: unknown }
  drawdown: boolean
  other?: { study: { name: string }; result: Pick<Result, "curve"> }
  base: string
  selectDay?: (day: string) => void
  marked?: string
  height?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(650)
  const [hover, setHover] = useState<number | null>(null)
  const uid = useId()
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      const w = Math.floor(e.contentRect.width)
      if (w > 0) setWidth(w)
    })
    observer.observe(ref.current!)
    return () => observer.disconnect()
  }, [])
  const curve = r.curve
  const {
    values,
    benchmark,
    comparison,
    ticks,
    h,
    left,
    right,
    top,
    bottom,
    x,
    y,
    line,
    referenceLine,
    otherLine,
  } = useMemo(() => {
    const values = curve.map((p) => (drawdown ? p.drawdown : p.return_pct))
    const benchmark = r.benchmark ? curve.map((p) => (drawdown ? p.benchmark_drawdown : p.benchmark)!) : []
    const comparison = other ? other.result.curve.map((p) => (drawdown ? p.drawdown : p.return_pct)) : []
    const all = [...values, ...benchmark, ...comparison, 0]
    const ticks = axis(Math.min(...all), Math.max(...all), 5)
    const max = ticks[ticks.length - 1],
      min = ticks[0]
    const h = height ?? (width < 490 ? 224 : 282)
    const left = Math.max(
        width < 490 ? 40 : 51,
        ...ticks.map((t) => String(Number(t.toFixed(4))).length * 7 + 23),
      ),
      right = width - 14,
      top = 11,
      bottom = h - 29
    const x = (i: number) => left + ((right - left) * i) / (curve.length - 1)
    const y = (v: number) => top + ((bottom - top) * (max - v)) / (max - min)
    const point = (i: number, v: number) => x(i).toFixed(2) + " " + y(v).toFixed(2)
    const path = (a: number[]) => a.map((v, i) => (i ? "L" : "M") + point(i, v)).join("")
    return {
      values,
      benchmark,
      comparison,
      ticks,
      h,
      left,
      right,
      top,
      bottom,
      x,
      y,
      line: path(values),
      referenceLine: path(benchmark),
      otherLine: path(comparison),
    }
  }, [r, curve, drawdown, width, other, height])
  const last = curve.length - 1
  const dateTicks = Math.min(curve.length, Math.max(2, Math.floor((right - left) / 98) + 1))
  const short = r.start.slice(0, 4) === r.end.slice(0, 4)
  const dateLabel = (d: string) => (short ? d.slice(5) : r.sessions < 130 ? d.slice(2) : d.slice(0, 7))
  const focus = hover == null ? null : Math.max(0, Math.min(last, hover))
  const info = focus == null ? null : curve[focus]
  const mark = marked ? curve.findIndex((d) => d.day === marked) : -1
  return (
    <div
      className="curve"
      ref={ref}
      tabIndex={0}
      role="slider"
      aria-label={drawdown ? "逐日回撤，左右键查看" : "逐日累计收益，左右键查看"}
      aria-valuemin={0}
      aria-valuemax={last}
      aria-valuenow={focus ?? last}
      aria-valuetext={curve[focus ?? last].day + "，" + pct(values[focus ?? last])}
      onFocus={(e) => {
        if (e.target.matches(":focus-visible")) setHover(last)
      }}
      onBlur={() => setHover(null)}
      onKeyDown={(e) => {
        const k = e.key
        if (k === "Enter" && selectDay) {
          selectDay(curve[focus ?? last].day)
          return
        }
        if (k === "Escape") {
          setHover(null)
          return
        }
        if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"].includes(k)) return
        e.preventDefault()
        const delta = (k === "ArrowLeft" || k === "ArrowDown" ? -1 : 1) * (e.shiftKey ? 20 : 1)
        setHover(k === "Home" ? 0 : k === "End" ? last : Math.min(last, Math.max(0, (focus ?? last) + delta)))
      }}
      onPointerLeave={(e) => {
        if (e.pointerType !== "touch") setHover(null)
      }}
      onPointerMove={(e) => {
        const pos = e.clientX - e.currentTarget.getBoundingClientRect().left
        setHover(Math.round(((pos - left) / (right - left)) * last))
      }}
      onClick={
        selectDay
          ? (e) => {
              const pos = e.clientX - e.currentTarget.getBoundingClientRect().left
              const idx = Math.max(0, Math.min(last, Math.round(((pos - left) / (right - left)) * last)))
              selectDay(curve[idx].day)
            }
          : undefined
      }
      onPointerDown={(e) =>
        setHover(
          Math.round(
            ((e.clientX - e.currentTarget.getBoundingClientRect().left - left) / (right - left)) * last,
          ),
        )
      }
    >
      <svg width="100%" height={h} viewBox={"0 0 " + width + " " + h} aria-hidden="true">
        <defs>
          <linearGradient id={uid} x1="0" x2="0" y1={drawdown ? 1 : 0} y2={drawdown ? 0 : 1}>
            <stop offset="0%" stopColor="currentColor" stopOpacity=".18" />
            <stop offset="100%" stopColor="currentColor" stopOpacity=".01" />
          </linearGradient>
        </defs>
        {ticks.map((t) => (
          <g key={t}>
            <line
              x1={left}
              x2={right}
              y1={y(t)}
              y2={y(t)}
              stroke={Math.abs(t) < 1e-8 ? "var(--stroke)" : "var(--border)"}
              strokeDasharray={Math.abs(t) < 1e-8 ? "" : "3 4"}
            />
            <text textAnchor="end" x={left - 9} y={y(t) + 4}>
              {Number(t.toFixed(4))}%
            </text>
          </g>
        ))}
        {Array.from({ length: dateTicks }, (_, i) => {
          const n = Math.round((i * last) / (dateTicks - 1))
          return (
            <text
              key={i}
              x={x(n)}
              y={h - 4}
              textAnchor={!i ? "start" : i === dateTicks - 1 ? "end" : "middle"}
            >
              {dateLabel(curve[n].day)}
            </text>
          )
        })}
        <path
          d={
            line +
            "L" +
            right +
            " " +
            (drawdown ? top : bottom) +
            "L" +
            left +
            " " +
            (drawdown ? top : bottom) +
            "Z"
          }
          fill={"url(#" + uid + ")"}
        />
        <g strokeLinejoin="round" strokeLinecap="round" fill="none">
          {benchmark.length > 0 && (
            <path d={referenceLine} stroke="var(--bench)" strokeWidth="1.65" strokeDasharray="4 3" />
          )}
          {comparison.length > 0 && <path d={otherLine} stroke="var(--compare)" strokeWidth="1.75" />}
          <path d={line} stroke="currentColor" strokeWidth="2.15" />
        </g>
        {mark >= 0 && focus == null && (
          <g>
            <line
              x1={x(mark)}
              x2={x(mark)}
              y1={top}
              y2={bottom}
              stroke="var(--muted)"
              strokeDasharray="3 4"
            />
            <circle
              cx={x(mark)}
              cy={y(values[mark])}
              r="4.5"
              fill="currentColor"
              stroke="var(--surface)"
              strokeWidth="2"
            />
          </g>
        )}
        {focus != null && (
          <line
            x1={x(focus)}
            x2={x(focus)}
            y1={top}
            y2={bottom}
            stroke="var(--muted)"
            strokeDasharray="3 3"
          />
        )}
        {[values, benchmark, comparison].map(
          (a, i) =>
            !!a.length && (
              <circle
                key={i}
                cx={x(focus ?? last)}
                cy={y(a[focus ?? last])}
                r={focus == null ? 3.6 : 4.4}
                stroke="white"
                strokeWidth="1.6"
                fill={["currentColor", "var(--bench)", "var(--compare)"][i]}
              />
            ),
        )}
      </svg>
      {focus != null && info && (
        <div
          className="cross-info"
          style={{
            left: Math.max(0, Math.min(width - 194, x(focus) + (x(focus) > width * 0.58 ? -206 : 14))),
          }}
        >
          <b>{info.day}</b>
          <div>
            <span>当日资产</span>
            {money(info.value)}
          </div>
          <div>
            <span>策略{drawdown ? "回撤" : "收益"}</span>
            {percent(values[focus])}
          </div>
          {!!benchmark.length && (
            <div>
              <span>{base}</span>
              {percent(benchmark[focus])}
            </div>
          )}
          {other && (
            <div>
              <span>{other.study.name}</span>
              {percent(comparison[focus])}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function Chart({
  snapshot,
  other,
  compare,
  remove,
  disabled,
}: {
  snapshot: Snapshot
  other?: Snapshot
  compare: () => void
  remove: () => void
  disabled: boolean
}) {
  const stage = useChartWindow()
  const [drawdown, setDrawdown] = useState(false)
  const { study, result: r } = snapshot
  const stats = r.stats
  const base = study.benchmark ? label(study.benchmark, r.sources) : ""
  const multi = study.parts.length > 1
  const active = drawdown ? "max_drawdown" : "return_pct"
  const metrics = [
    ["累计收益", percent(stats.return_pct), "期末资产相对初始资金的变化，含现金分红并扣除模拟费用"],
    ["年化收益", percent(stats.cagr), "首尾自然日均计入，按 365 天复合年化。不足 30 日不显示"],
    [
      "最大回撤",
      pct(stats.max_drawdown),
      stats.peak_day ? stats.peak_day + " 至 " + stats.trough_day : "按初始资金和历史最高资产计算",
    ],
    ["年化波动", pct(stats.volatility), "日收益样本标准差 × √250"],
    ["夏普比率", fmt(stats.sharpe), "无风险利率按 0 计算，少于 20 个交易日或无波动时不显示"],
  ]
  return (
    <>
      <dl className="lab-metrics">
        {metrics.map(([title, value, hint], i) => (
          <div key={title} title={hint}>
            <dt>{title}</dt>
            <dd
              className={
                i === 0
                  ? stats.return_pct < 0
                    ? "negative"
                    : "positive"
                  : i === 2 && stats.max_drawdown < 0
                    ? "negative"
                    : ""
              }
            >
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="lab-plot" data-dd={drawdown} {...stage.frame}>
        {stage.present(
          <>
            <div className="plot-bar">
              <div className="segments">
                <button type="button" aria-pressed={!drawdown} onClick={() => setDrawdown(false)}>
                  累计收益
                </button>
                <button type="button" aria-pressed={drawdown} onClick={() => setDrawdown(true)}>
                  回撤
                </button>
              </div>
              <div className="chart-tools">
                {!stage.wide && (
                  <Button tone="quiet" disabled={disabled} onClick={compare}>
                    {other ? "更换对比" : "对比策略"}
                    <ChevronDown />
                  </Button>
                )}
                {!stage.wide && (
                  <Detach
                    disabled={disabled}
                    snapshot={() => backtestSnapshot(study.name, r, drawdown, base, other)}
                  />
                )}
                {stage.button}
              </div>
            </div>
            <div className="plot-key">
              {drawdown && <small>最大回撤</small>}
              <span>
                <i />
                {multi ? "组合" : "策略"} <b>{percent(stats[active])}</b>
              </span>
              {r.benchmark && (
                <span>
                  <i className="key-bench" />
                  {base} <b>{percent(r.benchmark[active])}</b>
                </span>
              )}
              {other && (
                <span>
                  <i className="key-compare" />
                  {other.study.name} <b>{percent(other.result.stats[active])}</b>
                  <IconButton title="取消对比" onClick={remove}>
                    <X />
                  </IconButton>
                </span>
              )}
            </div>
            <Curve result={r} drawdown={drawdown} other={other} base={base} height={stage.height} />
          </>,
          study.name,
          "历史模拟 · " + r.start + " 至 " + r.end,
        )}
      </div>
    </>
  )
}
