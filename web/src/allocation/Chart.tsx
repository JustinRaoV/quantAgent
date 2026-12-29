import { useChartWindow } from "../ChartWindow"
import type { Detach as ChartDetach } from "../DetachedChart"
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react"
import { ArrowLeftRight, CalendarRange } from "lucide-react"
import { Interval, boundsFor } from "./Interval"
import { fmt, money, pct } from "../core/format"
import { diff, gain, yuan, type Path } from "./model"

type Metric = "return" | "value" | "drawdown"
const metrics: Record<Metric, string> = { return: "收益", drawdown: "回撤", value: "资产" }
const colors = ["var(--line)", "var(--comparison)"]
export function measures(series: Path, metric: Metric) {
  const initial = series.result.initial * 100
  let high = initial
  return series.path.map((v) => {
    high = Math.max(high, v)
    return metric === "value" ? v / 100 : 100 * (v / (metric === "drawdown" ? high : initial) - 1)
  })
}
function limits(values: number[], count: number) {
  const min = Math.min(...values),
    max = Math.max(...values)
  const step = Math.max(0.0001, (max - min) / count)
  const factor = 10 ** Math.floor(Math.log10(step))
  const unit = ([1, 1.5, 2, 2.5, 3, 4, 5, 7.5, 10].find((k) => k * factor >= step) ?? 10) * factor
  if (min === max) return { low: min - 1, high: max + 1, ticks: [min - 1, min, max + 1] }
  // Preserve useful space near zero when the first drawdown is less than a tick.
  const low = Math.floor(min / (unit / 4)) * (unit / 4)
  const high = Math.ceil(max / (unit / 4)) * (unit / 4)
  const first = Math.ceil(low / unit)
  const ticks = Array.from({ length: Math.floor(high / unit) - first + 1 }, (_, i) => (i + first) * unit)
  return { low, high, ticks }
}
function label(v: number, metric: Metric) {
  if (metric !== "value") return fmt(v, 4, 0) + "%"
  return Math.abs(v) >= 10000 ? fmt(v / 10000, 5, 0) + "万" : fmt(v, 2, 0)
}
function line(ys: number[], width: number, height: number, low: number, high: number) {
  return ys
    .map(
      (v, i) =>
        (i ? "L" : "M") +
        ((i * width) / Math.max(1, ys.length - 1)).toFixed(2) +
        " " +
        (((high - v) * height) / (high - low)).toFixed(2),
    )
    .join("")
}
function format(v: number, metric: Metric) {
  return metric === "value" ? money(v) : gain(v)
}
function pointStyle(x: number, y: number) {
  return { left: x + "%", top: y + "%" }
}

export function Spark({ path }: { path: number[] }) {
  const low = Math.min(...path),
    high = Math.max(...path)
  const d = line(path, 90, 25, low, high === low ? low + 1 : high)
  return (
    <svg className="aa-spark" viewBox="-1 -2 92 29" aria-hidden="true" preserveAspectRatio="none">
      <path
        d={d}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.45}
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  )
}

export function Performance({
  candidate,
  baseline,
  dates,
  controls,
  ordinary = false,
  Detach,
}: {
  // The standalone report cannot depend on browser sessions or launch a connected view.
  Detach?: typeof ChartDetach
  candidate: Path
  baseline?: Path
  dates: string[]
  controls?: ReactNode
  ordinary?: boolean
}) {
  const [metric, choose] = useState<Metric>(ordinary ? "value" : "return")
  const [at, select] = useState<number>()
  const [pinned, pin] = useState(false)
  const [selection, setSelection] = useState<[string, string]>()
  const bounds = selection ? boundsFor(dates, ...selection) : null
  const drag = useRef<{ id: number; start: number; x: number; moved: boolean }>(undefined)
  const anchor = useRef<number>(undefined)
  const ignoreClick = useRef(false)
  const stage = useChartWindow()
  const wide = stage.wide
  const [width, resize] = useState(670)
  const box = useRef<HTMLDivElement>(null)
  const gradient = "fill" + useId().replaceAll(":", "")
  const length = dates.length
  useEffect(() => {
    const el = box.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) resize(Math.floor(entry.contentRect.width))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [wide])
  const firstDate = dates[0]
  const lastDate = dates.at(-1)
  useEffect(() => {
    clear()
  }, [firstDate, lastDate, candidate.result.run_id, baseline?.result.run_id])
  const { series, low, high, ticks, paths, xticks } = useMemo(() => {
    const series = [measures(candidate, metric), ...(baseline ? [measures(baseline, metric)] : [])]
    const origin = metric === "value" ? candidate.result.initial : 0
    const { low, high, ticks } = limits([origin, ...series.flat()], width > 480 ? 5 : 4)
    const paths = series.map((y) => line(y, 1000, 300, low, high))
    const size = Math.min(length, Math.max(2, Math.min(7, Math.ceil(width / 102))))
    const xticks = Array.from({ length: size }, (_, i) => Math.round(((length - 1) * i) / (size - 1)))
    return { series, low, high, ticks, paths, xticks }
  }, [candidate, baseline, metric, width, length])
  const idx = Math.min(at ?? length - 1, length - 1)
  const place = (position: number) => (100 * position) / Math.max(1, length - 1)
  const focus = place(idx)
  const cursor = (v: number) => Math.min(length - 1, Math.max(0, Math.round(v)))
  const a = candidate.result,
    b = baseline?.result
  function clear() {
    select(undefined)
    pin(false)
    anchor.current = undefined
    drag.current = undefined
    setSelection(undefined)
  }
  function locate(event: Pick<PointerEvent<HTMLDivElement>, "clientX" | "currentTarget">) {
    const rect = event.currentTarget.getBoundingClientRect()
    return cursor(((event.clientX - rect.left) / rect.width) * (length - 1))
  }
  function measure(start: number, end: number) {
    select(end)
    pin(true)
    setSelection(start === end ? undefined : [dates[Math.min(start, end)], dates[Math.max(start, end)]])
  }
  const contents = (
    <>
      {wide ? (
        <div className="aa-wide-head">
          <h2>历史模拟 · {candidate.name}</h2>
          <span>
            {dates[0]} 至 {dates.at(-1)}
          </span>
        </div>
      ) : (
        controls
      )}
      {ordinary && b && baseline ? (
        <div className="aa-stats aa-both">
          {[a, b].map((result, i) => (
            <div key={i}>
              <span>{i === 0 ? candidate.name : baseline.name} · 期末</span>
              <strong>{yuan(result.ending)}</strong>
              <em>{gain(result.return_pct)}</em>
              <small>最大跌幅 {pct(Math.abs(result.max_drawdown))}</small>
            </div>
          ))}
        </div>
      ) : (
        <div className="aa-stats">
          <div>
            <span>期末资产</span>
            <strong>{yuan(a.ending)}</strong>
            <em>{gain(a.return_pct)}</em>
          </div>
          <div>
            <span>年化收益</span>
            <strong>{gain(a.cagr)}</strong>
            <small>{a.volatility == null ? "短区间" : "年化波动 " + pct(a.volatility)}</small>
          </div>
          <div>
            <span>最大回撤</span>
            <strong>{pct(a.max_drawdown)}</strong>
            <small title={a.trough ?? "未发生回撤"}>
              {a.trough ? "峰谷损失 " + yuan(Math.abs(a.risk.decline)) : "未发生回撤"}
            </small>
          </div>
          <div>
            <span>交易成本</span>
            <strong>{yuan(a.trade_cost)}</strong>
            <small>{fmt(a.trade_count, 0)} 笔成交</small>
          </div>
        </div>
      )}
      <div className="aa-chart-top">
        <div className="aa-legend" aria-label={at == null ? "期末" : dates[idx]} role="group">
          {[candidate, ...(baseline ? [baseline] : [])].map((s, j) => (
            <div key={j}>
              <i className={j ? "secondary" : ""} />
              <span title={s.name}>{s.name}</span>
              <b>{format(series[j][idx], metric)}</b>
            </div>
          ))}
        </div>
        <div className="aa-chart-actions">
          <div className="segments" role="group" aria-label="图表指标">
            {(Object.keys(metrics) as Metric[]).map((m) => (
              <button key={m} aria-pressed={metric === m} onClick={() => choose(m)}>
                {metrics[m]}
              </button>
            ))}
          </div>
          {!wide && !ordinary && Detach && (
            <Detach
              snapshot={() => ({
                title: candidate.name + " · " + metrics[metric],
                note: "资产配置 · 历史模拟",
                scale: metric === "value" ? "level" : "percent",
                days: dates,
                compounded: metric === "return",
                lines: [candidate, ...(baseline ? [baseline] : [])].map((item, i) => ({
                  name: item.name,
                  digits: 2,
                  values: series[i],
                  dotted: i > 0,
                })),
              })}
            />
          )}
          {stage.button}
        </div>
      </div>
      <div className="aa-chart" ref={box}>
        {ticks.map((v, i) => (
          <div
            aria-hidden="true"
            key={i}
            className={"aa-gridline" + (Math.abs(v) < 1e-8 ? " base" : "")}
            style={{ bottom: ((v - low) / (high - low)) * 100 + "%" }}
          >
            <span>{label(v, metric)}</span>
          </div>
        ))}
        {xticks.map((k, i) => (
          <span
            key={i}
            aria-hidden="true"
            className="aa-xtick"
            style={{
              left: place(k) + "%",
              transform: "translateX(" + (i === 0 ? 0 : i === xticks.length - 1 ? -100 : -50) + "%)",
            }}
          >
            {length < 95 ? dates[k].slice(5) : dates[k].slice(0, 7).replace("-", ".")}
          </span>
        ))}
        <svg viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="var(--line)" stopOpacity=".2" />
              <stop offset="70%" stopColor="var(--line)" stopOpacity=".065" />
              <stop offset="100%" stopColor="var(--line)" stopOpacity=".012" />
            </linearGradient>
          </defs>
          <path
            d={paths[0] + (metric === "drawdown" ? "L1000 0L0 0Z" : "L1000 300L0 300Z")}
            fill={"url(#" + gradient + ")"}
          />
          {paths.map((d, i) => (
            <path
              key={i}
              d={d}
              fill="none"
              stroke={colors[i]}
              strokeWidth={i ? 1.7 : 2.1}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={i ? "5 4" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          ))}
        </svg>
        {bounds && (
          <span
            className="aa-band"
            style={{ left: place(bounds[0]) + "%", width: place(bounds[1]) - place(bounds[0]) + "%" }}
          />
        )}
        {at != null && <div className="aa-crosshair" style={{ left: focus + "%" }} />}
        {series.map((v, i) => (
          <i
            key={i}
            className="aa-chart-dot"
            style={{ ...pointStyle(focus, ((high - v[idx]) / (high - low)) * 100), background: colors[i] }}
          />
        ))}
        {at != null && (
          <span
            aria-hidden="true"
            className="aa-floating"
            style={{ left: "clamp(40px," + focus + "%,100% - 40px)" }}
          >
            {pinned ? "· " : ""}
            {dates[idx]}
          </span>
        )}
        <div
          tabIndex={0}
          role="slider"
          aria-label="逐日查看，方向键移动，回车固定"
          aria-description={
            "横向拖动或按住 Shift 加方向键可比较区间，退出键" + (wide ? "收起图表。" : "清除选择。")
          }
          aria-valuemin={1}
          aria-valuemax={length}
          aria-valuenow={idx + 1}
          aria-valuetext={
            dates[idx] +
            " " +
            format(series[0][idx], metric) +
            (baseline ? " 对照 " + format(series[1][idx], metric) : "")
          }
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return
            ignoreClick.current = false
            const start = e.shiftKey ? (anchor.current ?? idx) : locate(e)
            drag.current = { id: e.pointerId, start, x: e.clientX, moved: false }
            e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerMove={(e) => {
            const current = drag.current
            if (current && e.pointerId === current.id) {
              if (!current.moved && Math.abs(e.clientX - current.x) < 6) return
              current.moved = true
              anchor.current = current.start
              measure(current.start, locate(e))
            } else if (!pinned && !selection && e.pointerType !== "touch") select(locate(e))
          }}
          onPointerUp={(e) => {
            const current = drag.current
            if (!current || e.pointerId !== current.id) return
            drag.current = undefined
            if (current.moved) {
              measure(current.start, locate(e))
              ignoreClick.current = true
            }
          }}
          onPointerCancel={() => {
            drag.current = undefined
          }}
          onPointerLeave={(e) => {
            if (!pinned && e.pointerType !== "touch") select(undefined)
          }}
          onClick={(e) => {
            if (ignoreClick.current) {
              ignoreClick.current = false
              return
            }
            const k = locate(e)
            if (e.shiftKey) {
              anchor.current ??= idx
              measure(anchor.current, k)
              return
            }
            anchor.current = k
            setSelection(undefined)
            select(k)
            pin(!pinned || idx !== k || !!selection)
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              if (!wide && (pinned || selection)) {
                e.preventDefault()
                clear()
              }
              return
            }
            if ([" ", "Enter"].includes(e.key)) {
              e.preventDefault()
              select(idx)
              pin(!pinned)
              return
            }
            const target: Record<string, number> = {
              ArrowLeft: idx - 1,
              ArrowDown: idx - 1,
              ArrowRight: idx + 1,
              ArrowUp: idx + 1,
              Home: 0,
              End: length - 1,
              PageUp: idx + 20,
              PageDown: idx - 20,
            }
            if (Object.hasOwn(target, e.key)) {
              e.preventDefault()
              const next = cursor(target[e.key])
              if (e.shiftKey) {
                anchor.current ??= idx
                measure(anchor.current, next)
              } else {
                setSelection(undefined)
                anchor.current = next
                select(next)
                pin(true)
              }
            }
          }}
          className="aa-chart-control"
        />
      </div>
      {selection ? (
        <Interval
          dates={dates}
          inputs={selection}
          candidate={candidate}
          baseline={baseline}
          change={(input) => {
            if (!input) return clear()
            setSelection(input)
            const span = boundsFor(dates, ...input)
            anchor.current = span?.[0]
            select(span?.[1])
            pin(true)
          }}
        />
      ) : (
        <div className="aa-chart-foot">
          <span>
            <button
              type="button"
              title="拖动曲线、按住 Shift 加方向键，或输入日期"
              disabled={length < 2}
              onClick={() => {
                anchor.current = Math.max(0, length - 21)
                measure(anchor.current, length - 1)
              }}
            >
              <CalendarRange />
              测量区间
            </button>
            <span className="aa-day-count">{at == null ? fmt(length, 0) + " 个交易日" : dates[idx]}</span>
            {pinned && <button onClick={clear}>回到期末</button>}
          </span>
          {b && (
            <span>
              <ArrowLeftRight />
              {at != null ? metrics[metric] + "差额" : "期末差额"}{" "}
              {at == null
                ? money(a.ending - b.ending, "CNY", 0)
                : metric === "value"
                  ? money(series[0][idx] - series[1][idx])
                  : diff(series[0][idx] - series[1][idx]) + " 个百分点"}
            </span>
          )}
        </div>
      )}
      {!ordinary && (
        <details className="aa-more-stats">
          <summary>波动与费用</summary>
          <div>
            <span>
              年化波动 <b>{pct(a.volatility)}</b>
            </span>
            <span>
              峰谷损失 <b>{a.trough ? yuan(Math.abs(a.risk.decline)) : "—"}</b>
            </span>
            <span>
              成交 {fmt(a.trade_count, 0)} 笔 · 成本 <b>{yuan(a.trade_cost)}</b>
            </span>
          </div>
        </details>
      )}
    </>
  )
  return (
    <section className="aa-performance" {...stage.frame}>
      {stage.present(contents, "历史模拟", undefined, "aa-expanded")}
    </section>
  )
}
