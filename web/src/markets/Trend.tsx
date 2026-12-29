import { useEffect, useId, useMemo, useRef, useState, memo, type PointerEvent } from "react"
import { measurement } from "./measure"
import { ChartTools } from "./ChartTools"
import { Period } from "./Period"
import { Grid2X2, Expand, RotateCcw } from "lucide-react"
import { fmt } from "../data"
import { Modal, useDesk } from "../ui"
import { sign, short, tone, wideNumber, type ChartMode, type Detail, type SeriesType } from "./model"
import { comparisons, formatValue, geometry, kinds, plot, ranges, type Plot, type Zoom } from "./plot"

type Layout = ReturnType<typeof geometry>
const n = (v: number) => v.toFixed(2)
function bodies(data: Plot, g: Layout) {
  const up: string[] = [],
    down: string[] = [],
    volumeUp: string[] = [],
    volumeDown: string[] = []
  for (const [i, b] of (data.bars ?? []).entries()) {
    const open = Number(b.open),
      close = Number(b.close),
      high = Number(b.high),
      low = Number(b.low)
    const x = n(g.x(i)),
      rising = close >= open
    if (b.high && b.low) {
      const top = n(g.y(Math.max(open, close))),
        bottom = n(Math.max(g.y(Math.min(open, close)), Number(top) + 1))
      ;(rising ? up : down).push(
        "M" +
          x +
          " " +
          n(g.y(high)) +
          "V" +
          n(g.y(low)) +
          "M" +
          n(g.x(i) - g.barWidth / 2) +
          " " +
          top +
          "h" +
          n(g.barWidth) +
          "V" +
          bottom +
          "h-" +
          n(g.barWidth) +
          "Z",
      )
    }
    if (g.volumeMax && b.volume) {
      const amount = (Number(b.volume) / g.volumeMax) * (g.lower - g.plane - 11)
      ;(rising ? volumeUp : volumeDown).push("M" + x + " " + g.lower + "v-" + n(amount))
    }
  }
  return [up, down, volumeUp, volumeDown].map((a) => a.join(""))
}

const Traces = memo(function Traces({
  data,
  g,
  candles,
  id,
}: {
  data: Plot
  g: Layout
  candles: boolean
  id: string
}) {
  const { days, lines, bars, baseline } = data
  const { left, right, plane, lower, x, y, upper, volumeMax } = g
  const year = days.at(-1)?.slice(0, 4) !== days[0]?.slice(0, 4)
  const [up, down, vu, vd] = bodies(data, g)
  const lineFill = (!candles && !!bars) || data.scale === "multiple" || data.scale === "level"
  const band = baseline != null && baseline < g.hi && baseline > g.lo
  return (
    <>
      <defs>
        <linearGradient id={id} x1="0%" x2="0%" y1="0%" y2="100%">
          <stop offset="0" stopColor="var(--line)" stopOpacity=".17" />
          <stop offset=".85" stopColor="var(--line)" stopOpacity=".02" />
          <stop offset="1" stopColor="var(--line)" stopOpacity=".008" />
        </linearGradient>
      </defs>
      {g.labels.map((t) => (
        <g key={t}>
          <line
            x1={left}
            x2={right}
            y1={y(t)}
            y2={y(t)}
            stroke={t === 0 ? "var(--stroke)" : "var(--border)"}
            strokeDasharray={t === 0 ? undefined : "3 4"}
          />
          <text x={left - 10} y={y(t) + 4} textAnchor="end">
            {g.axis(t)}
          </text>
        </g>
      ))}
      {g.dates.map((i, j) => {
        const d = days[i],
          last = j === g.dates.length - 1
        return (
          <g key={d}>
            {j > 0 && !last && (
              <line x1={x(i)} x2={x(i)} y1={upper} y2={lower} stroke="var(--faint)" strokeDasharray="3 4" />
            )}
            <text
              x={j === 0 ? left : last ? right : x(i)}
              y={lower + 20}
              textAnchor={last ? "end" : j === 0 ? "start" : "middle"}
            >
              {data.labels?.[i] ?? (year ? d.slice(0, 7) : short(d))}
            </text>
          </g>
        )
      })}
      {volumeMax > 0 && (
        <>
          <line x1={left} x2={right} y1={plane + 4} y2={plane + 4} stroke="var(--faint)" />
          <text x={left - 10} y={plane + 18} textAnchor="end">
            {volumeMax >= 1e8
              ? fmt(volumeMax / 1e8, 1) + "亿"
              : volumeMax >= 10000
                ? fmt(volumeMax / 10000, 0) + "万"
                : fmt(volumeMax, 0)}
          </text>
          <text x={left - 10} y={lower - 2} textAnchor="end">
            0
          </text>
          <g strokeWidth={g.barWidth} opacity={candles ? 0.7 : 0.5}>
            <path d={vu} stroke="var(--up)" />
            <path d={vd} stroke="var(--down)" />
          </g>
        </>
      )}
      <line x1={left} x2={right} y1={lower} y2={lower} stroke="var(--border)" />
      {band && (
        <line
          x1={left}
          x2={right}
          y1={y(baseline)}
          y2={y(baseline)}
          stroke="var(--gold)"
          strokeDasharray="5 4"
        />
      )}
      {candles && (
        <g strokeWidth={Math.min(1, g.barWidth)}>
          <path d={up} stroke="var(--up)" fill="var(--up)" />
          <path d={down} stroke="var(--down)" fill="var(--down)" />
        </g>
      )}
      {lineFill && <path d={g.path(lines[0].values, true)} fill={"url(#" + id + ")"} />}
      {lines.map((line, i) => {
        if (i === 0 && candles) return null
        const end = line.values.findLastIndex((v) => v != null)
        if (end < 0) return null
        return (
          <g key={i}>
            <path
              fill="none"
              d={g.path(line.values)}
              stroke={line.stroke}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeWidth={candles ? 1.3 : i ? 1.8 : 2.1}
              strokeDasharray={line.dotted ? "5 4" : undefined}
            />
            {data.labels
              ? line.values.map((v, k) =>
                  v == null ? null : (
                    <circle
                      key={k}
                      cx={x(k)}
                      cy={y(v)}
                      r={3.8}
                      strokeWidth={1.7}
                      stroke="var(--surface)"
                      fill={line.stroke}
                    />
                  ),
                )
              : !candles && (
                  <circle
                    cx={x(end)}
                    cy={y(line.values[end]!)}
                    r={3.7}
                    strokeWidth={1.7}
                    stroke="var(--surface)"
                    fill={line.stroke}
                  />
                )}
          </g>
        )
      })}
      {bars?.map((b, i) =>
        b.split || b.cash ? (
          <g key={b.day}>
            <line
              x1={x(i)}
              x2={x(i)}
              y1={upper}
              y2={plane}
              stroke="var(--purple)"
              strokeOpacity=".48"
              strokeDasharray="3 4"
            />
            <circle cx={x(i)} cy={plane - 7} r={8} fill="var(--purple-bg)" />
            <text
              x={x(i)}
              y={plane - 3.5}
              textAnchor="middle"
              style={{ fill: "var(--purple)", fontSize: 10 }}
            >
              {b.split ? "折" : "息"}
            </text>
          </g>
        ) : null,
      )}
    </>
  )
})

function Tooltip({ data, i, candles, left }: { data: Plot; i: number; candles: boolean; left: boolean }) {
  const b = data.bars?.[i]
  return (
    <div className={"m-tooltip " + (left ? "left" : "")}>
      <b>{data.days[i]}</b>
      {b && candles && (
        <>
          <div>
            开盘<strong>{fmt(b.open, 3)}</strong>
          </div>
          <div>
            最高<strong>{fmt(b.high, 3)}</strong>
          </div>
          <div>
            最低<strong>{fmt(b.low, 3)}</strong>
          </div>
        </>
      )}
      {data.lines.map((line, j) => (
        <div key={j}>
          <span>
            <i style={{ background: line.stroke }} />
            {line.name}
          </span>
          <strong>{formatValue(line.values[i], data.scale, line.digits)}</strong>
        </div>
      ))}
      {b && (
        <>
          {data.scale === "percent" ? (
            <>
              <div>
                收盘价<strong>{fmt(b.close, 3)}</strong>
              </div>
              <div>
                单位净值<strong>{fmt(b.nav, 4)}</strong>
              </div>
            </>
          ) : (
            <>
              {!candles && data.volumeUnit !== "股" && (
                <div>
                  同日折溢价<strong className={tone(b.premium)}>{sign(b.premium)}</strong>
                </div>
              )}
              <div>
                成交量
                <strong>
                  {b.approx_volume ? "≈" : ""}
                  {wideNumber(b.volume, data.volumeUnit ?? "份")}
                </strong>
              </div>
            </>
          )}
          {b.conversion && <small>折算日，净值口径不可比</small>}
          {b.cash && <small>每份分红 ¥{fmt(b.cash, 6, 2)}</small>}
          {b.split && <small>份额折算 × {fmt(b.split, 4, 1)}</small>}
        </>
      )}
    </div>
  )
}

export function Interactive({
  data,
  candles,
  zoom,
  tall,
  reader = false,
  reset,
}: {
  data: Plot
  candles: boolean
  zoom: (r: Zoom) => void
  tall: boolean
  reader?: boolean
  reset?: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const id = useId()
  const [width, resize] = useState(640)
  const [height, setHeight] = useState(window.innerHeight)
  const [idx, focus] = useState<number | null>(null)
  const [drag, setDrag] = useState<number | null>(null)
  const [anchor, pin] = useState<number | null>(null)
  useEffect(() => {
    const observer = new ResizeObserver(([e]) => {
      if (e.contentRect.width > 0) resize(Math.floor(e.contentRect.width))
    })
    observer.observe(ref.current!)
    const measure = () => setHeight(window.innerHeight)
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [])
  useEffect(() => {
    focus(null)
    setDrag(null)
    pin(null)
  }, [data])
  const g = useMemo(
    () => geometry(data, width, candles, tall, height, reader),
    [data, width, candles, tall, height, reader],
  )
  const last = data.days.length - 1
  const fit = (i: number) => Math.max(0, Math.min(last, i))
  const i = fit(idx ?? data.marker ?? last)
  const point = (event: PointerEvent) =>
    fit(Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left - g.left) / g.space))
  const edge = drag ?? anchor
  const span = reader && edge != null && edge <= last && i !== edge ? measurement(data, edge, i) : null
  const text = span
    ? [span.start + " 至 " + span.end, ...span.lines.map((l) => l.name + " " + l.value)].join("，")
    : data.days[i] +
      "，" +
      data.lines.map((l) => l.name + " " + formatValue(l.values[i], data.scale, l.digits)).join("，")
  return (
    <>
      <div
        className="m-legend"
        title={data.labels ? undefined : "图例为区间末次有效值，移动光标查看历史数据"}
      >
        {data.lines.map((line, j) => {
          const pos = data.labels ? i : line.values.findLastIndex((v) => v != null)
          return (
            <span key={j} title={data.days[pos]}>
              <i className={line.dotted ? "dash" : ""} style={{ borderColor: line.stroke }} />
              {line.name}
              <b>{formatValue(line.values[pos] ?? null, data.scale, line.digits)}</b>
              {!data.labels && pos >= 0 && pos !== last && <small>{short(data.days[pos])}</small>}
            </span>
          )
        })}
        {g.volumeMax > 0 && (
          <span className="m-vol-label">
            成交量 <b>{wideNumber(data.bars?.[last]?.volume ?? null, data.volumeUnit ?? "份")}</b>
          </span>
        )}
        {data.baseline != null && (
          <span>
            <i className="dash" style={{ borderColor: "var(--gold)" }} />
            {data.baselineName}
            <b>{formatValue(data.baseline, data.scale)}</b>
          </span>
        )}
        {data.labels && <span className="m-hover-date">{data.days[i]}</span>}
      </div>
      <div
        ref={ref}
        className="m-plot"
        role="slider"
        tabIndex={0}
        aria-label={data.labels ? (data.stepsLabel ?? "逐项查看期限") : "逐日查看图表"}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={i}
        aria-valuetext={text}
        onDoubleClick={
          reader
            ? () => {
                pin(null)
                setDrag(null)
                reset?.()
              }
            : undefined
        }
        aria-description={
          reader
            ? "方向键逐日查看，按住 Shift 配合方向键或拖动鼠标测量区间，回车放大，按 Escape 退出"
            : data.labels
              ? "方向键" + (data.stepsLabel ?? "逐项查看期限")
              : "方向键逐日查看，拖动鼠标放大区间，按 Escape 退出查看"
        }
        onKeyDown={(event) => {
          const move = (
            {
              ArrowRight: 1,
              ArrowLeft: -1,
              ArrowUp: 1,
              ArrowDown: -1,
              Home: -last,
              End: last,
              PageUp: 10,
              PageDown: -10,
            } as Record<string, number>
          )[event.key]
          if (move !== undefined) {
            event.preventDefault()
            if (reader) pin(event.shiftKey ? (anchor ?? i) : null)
            focus(fit(i + move))
          }
          if (reader && event.key === "Enter" && span) {
            event.preventDefault()
            pin(null)
            zoom({ first: span.start, last: span.end })
          }
          if (event.key === "Escape" && (drag != null || idx != null || anchor != null)) {
            event.preventDefault()
            pin(null)
            focus(null)
            setDrag(null)
          }
        }}
        onPointerMove={(event) => {
          if (anchor == null) focus(point(event))
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return
          const p = point(event)
          pin(null)
          focus(p)
          if (event.pointerType === "mouse" && !data.labels) {
            event.currentTarget.setPointerCapture(event.pointerId)
            setDrag(p)
          }
        }}
        onPointerUp={(event) => {
          if (drag != null) {
            const to = point(event)
            if (reader && event.shiftKey && to !== drag) {
              focus(to)
              pin(drag)
            } else if (Math.abs(to - drag) >= 4)
              zoom({ first: data.days[Math.min(drag, to)], last: data.days[Math.max(drag, to)] })
            setDrag(null)
          }
        }}
        onPointerLeave={(e) => {
          if (drag == null && anchor == null && e.pointerType === "mouse") focus(null)
        }}
        onPointerCancel={() => {
          pin(null)
          setDrag(null)
          focus(null)
        }}
        onBlur={() => {
          pin(null)
          focus(null)
          setDrag(null)
        }}
      >
        <svg width="100%" height={g.height} viewBox={"0 0 " + width + " " + g.height} aria-hidden="true">
          <Traces data={data} g={g} candles={candles} id={id} />
          {idx != null && (
            <>
              {edge != null && (
                <>
                  <rect
                    x={g.x(Math.min(i, edge))}
                    y={g.upper}
                    width={Math.abs(g.x(i) - g.x(edge))}
                    height={g.lower - g.upper}
                    fill="var(--line)"
                    fillOpacity=".1"
                  />
                  {span && (
                    <line
                      x1={g.x(edge)}
                      x2={g.x(edge)}
                      y1={g.upper}
                      y2={g.lower}
                      stroke="var(--subtle)"
                      strokeDasharray="3 3"
                    />
                  )}
                </>
              )}
              <line
                x1={g.x(i)}
                x2={g.x(i)}
                y1={g.upper}
                y2={g.lower}
                stroke="var(--subtle)"
                strokeDasharray="3 3"
              />
              {data.lines.map(
                (l, j) =>
                  l.values[i] != null && (
                    <circle
                      key={j}
                      cx={g.x(i)}
                      cy={g.y(l.values[i]!)}
                      r={4}
                      fill={l.stroke}
                      stroke="var(--surface)"
                      strokeWidth={1.5}
                    />
                  ),
              )}
            </>
          )}
        </svg>
        {span ? (
          <div className={"m-tooltip m-measure" + (i > last / 2 ? " left" : "")}>
            <b>
              {span.start} – {span.end}
            </b>
            {data.scale !== "price" && <small>{span.label}</small>}
            {span.lines.map((l, j) => (
              <div key={j}>
                <span>
                  <i style={{ background: l.stroke }} />
                  {l.name}
                </span>
                <strong className={tone(l.change)}>{l.value}</strong>
              </div>
            ))}
            {anchor != null && <small>回车放大 · Esc 取消</small>}
          </div>
        ) : (
          idx != null && drag == null && <Tooltip data={data} i={i} candles={candles} left={i > last / 2} />
        )}
      </div>
    </>
  )
}

export function Trend({
  items,
  mode,
  change,
  loading,
  info,
  canCompare,
}: {
  items: Detail[]
  mode: ChartMode
  change: (v: ChartMode) => void
  loading: boolean
  info: () => void
  canCompare: boolean
}) {
  const { open } = useDesk()
  const reference = items[0]?.item.index
  const [months, range] = useState(6)
  const [zoom, select] = useState<Zoom | null>(null)
  const [multiple, setMultiple] = useState<"pe" | "pb">("pe")
  const [comparison, compare] = useState<SeriesType>("total")
  const [full, expand] = useState(false)
  const [stats, report] = useState(false)
  const key = items.map((f) => f.item.symbol).join()
  useEffect(() => select(null), [mode, key])
  const data = useMemo(
    () => plot(items, mode, months, zoom, multiple, comparison),
    [items, mode, months, zoom, multiple, comparison],
  )
  const disabled = mode === "compare" && !canCompare
  function body(tall: boolean) {
    return (
      <div className="m-chart-body">
        <div className="m-toolbar">
          <div className="m-nav" role="group" aria-label="图表类型">
            {(Object.keys(kinds) as ChartMode[]).map((k) =>
              k === "valuation" && mode !== "compare" && (reference === "CGB5Y" || reference === "AU9999") ? (
                <button type="button" key={k} onClick={() => open({ name: "references", reference })}>
                  {reference === "CGB5Y" ? "国债利率" : "现货黄金"}
                </button>
              ) : (
                <button
                  type="button"
                  key={k}
                  aria-pressed={mode === k}
                  onClick={() => {
                    select(null)
                    change(k)
                  }}
                >
                  {kinds[k]}
                </button>
              ),
            )}
          </div>
          <div className="m-range" role="group" aria-label="图表区间">
            {zoom && (
              <button
                type="button"
                title="取消区间放大"
                aria-label="取消区间放大"
                onClick={() => select(null)}
              >
                <RotateCcw />
              </button>
            )}
            {ranges.map(([v, name]) => (
              <button
                type="button"
                key={v}
                aria-label={"图表 · " + (v === 0 ? "全部" : name)}
                aria-pressed={!zoom && months === v}
                onClick={() => {
                  select(null)
                  range(v)
                }}
              >
                {name}
              </button>
            ))}
            {!tall && (
              <button
                className="m-expand"
                aria-label="放大图表"
                title="放大图表"
                onClick={() => expand(true)}
              >
                <Expand />
              </button>
            )}
          </div>
        </div>
        {mode === "valuation" && items[0]?.multiples && (
          <div className="m-chart-select">
            <span>{items[0].item.profile?.tracker}</span>
            <div className="m-range">
              {(["pe", "pb"] as const).map((k) => (
                <button key={k} aria-pressed={k === multiple} onClick={() => setMultiple(k)}>
                  {k.toUpperCase()}
                </button>
              ))}
            </div>
          </div>
        )}
        {mode === "compare" && !disabled && (
          <div className="m-chart-select m-period-actions">
            <div className="m-range">
              {(Object.keys(comparisons) as SeriesType[]).map((k) => (
                <button key={k} aria-pressed={k === comparison} onClick={() => compare(k)}>
                  {comparisons[k]}
                </button>
              ))}
            </div>
            <button type="button" disabled={loading || data.days.length < 2} onClick={() => report(true)}>
              <Grid2X2 />
              区间统计
            </button>
          </div>
        )}
        {loading || data.empty || data.days.length < 2 || disabled ? (
          <div className="m-plot-empty" role="status">
            {loading
              ? "正在读取本地数据…"
              : disabled
                ? "在下方勾选 2 至 6 只 ETF 后进行比较"
                : data.empty || "区间内采样点不足，请扩大时间范围"}
          </div>
        ) : (
          <>
            <Interactive data={data} candles={mode === "candles"} zoom={select} tall={tall} />
            <div className="m-plot-foot">
              <ChartTools
                data={data}
                mode={mode}
                items={items}
                multiple={multiple}
                comparison={comparison}
                select={select}
              />
              <button onClick={info}>数据口径</button>
            </div>
          </>
        )}
      </div>
    )
  }
  return (
    <>
      {body(false)}
      {full && (
        <Modal
          title={mode === "compare" ? "标的走势比较" : items[0]?.item.name + " · " + kinds[mode]}
          wide
          onDismiss={() => expand(false)}
        >
          <div className="m-expanded">{body(true)}</div>
        </Modal>
      )}
      {stats && mode === "compare" && !loading && data.days.length >= 2 && (
        <Period items={items} days={data.days} close={() => report(false)} />
      )}
    </>
  )
}
