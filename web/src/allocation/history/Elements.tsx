import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { ChevronDown, ChevronRight, Download } from "lucide-react"
import { download, money, names, num, rate, type Line, type Report, type Weights, type Track } from "./model"

export function Switch<T extends string>({
  choices,
  active,
  set,
  label,
}: {
  choices: readonly T[]
  active: T
  set: (t: T) => void
  label: string
}) {
  return (
    <div className="cy-seg" role="group" aria-label={label}>
      {choices.map((k) => (
        <button key={k} aria-pressed={k === active} onClick={() => set(k)}>
          {k}
        </button>
      ))}
    </div>
  )
}

export function Pick({
  active,
  set,
  label,
  options,
  accent,
}: {
  active: string
  set: (s: string) => void
  label: string
  options: Record<string, string>
  accent?: number
}) {
  return (
    <label className="cy-pick">
      {accent != null && <i style={{ background: colors[accent] }} />}
      <span>{options[active]}</span>
      <ChevronDown aria-hidden />
      <select value={active} aria-label={label} onChange={(e) => set(e.target.value)}>
        {Object.entries(options).map(([k, v]) => (
          <option key={k} value={k}>
            {v}
          </option>
        ))}
      </select>
    </label>
  )
}

export function SpanPick({
  d,
  span,
  set,
  events = false,
}: {
  d: Report
  span: string
  set: (x: string) => void
  events?: boolean
}) {
  const codes = ["all", "early", "backfill", "live", "post", "seen", "noBoom"]
  const text = [
    "完整区间",
    "2021 年前",
    "红利低波发布前",
    "发布后至 2020",
    "发布后全部",
    "2021 年以来",
    "剔除头尾行情",
  ]
  const options = Object.fromEntries(
    codes.map((k, i) => [
      k,
      text[i] + " · " + d.windows[k].first.slice(0, 4) + "–" + d.windows[k].last.slice(0, 4),
    ]),
  )
  if (events)
    for (const [k, v] of Object.entries(d.events)) options[k] = v.label + " · " + v.first + " 至 " + v.last
  return <Pick options={options} label="对照区间" active={span} set={set} />
}

export function Panel({
  children,
  className = "",
  title,
  sub,
  actions,
}: {
  children: ReactNode
  className?: string
  title?: string
  sub?: ReactNode
  actions?: ReactNode
}) {
  return (
    <section className={"cy-panel " + className}>
      {(title || actions) && (
        <header className="cy-split">
          <div>
            {title && <h2>{title}</h2>}
            {sub && <p>{sub}</p>}
          </div>
          {actions}
        </header>
      )}
      {children}
    </section>
  )
}
export function Note({ children }: { children: ReactNode }) {
  return <p className="cy-note">{children}</p>
}

export function Table({
  label,
  head,
  children,
  extra = "",
}: {
  label: string
  head: string[]
  children: ReactNode
  extra?: string
}) {
  return (
    <div className={"cy-scroll " + extra} role="region" tabIndex={0} aria-label={label}>
      <table>
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

export function RowButton({ name, go }: { name: string; go: () => void }) {
  return (
    <button className="cy-link" onClick={go}>
      {name}
      <ChevronRight aria-hidden />
    </button>
  )
}
const colors = ["var(--line)", "var(--cy-teal)", "var(--purple)", "var(--gold)"]
export const assetColor: Record<string, string> = {
  ndx: "var(--line)",
  cn5: "var(--cy-teal)",
  cn7: "var(--cyan)",
  us7: "var(--purple)",
  gold: "var(--gold)",
  div: "var(--cy-indigo)",
  cash: "var(--bench-line)",
  broad: "var(--rose)",
  us20: "var(--purple)",
}

export function Composition({
  w,
  d,
  title,
  legend = true,
}: {
  w: Weights
  d: Report
  title: string
  legend?: boolean
}) {
  const rows = Object.entries(w).filter(([, x]) => x > 0)
  const items = rows.map(([k, v], i) => ({
    label: (d.assets[k] ?? names[k] ?? k) + " " + num(v, Number.isInteger(v) ? 0 : 1) + "%",
    v,
    color: assetColor[k] ?? colors[i % 4],
  }))
  return (
    <div className="cy-mix">
      <div
        role="img"
        className="cy-holdings"
        aria-label={title + "，" + items.map((v) => v.label).join("，")}
      >
        {items.map((x) => (
          <div key={x.label} title={x.label} style={{ width: x.v + "%", background: x.color }} />
        ))}
      </div>
      {legend && (
        <div className="cy-key">
          {items.map((x) => (
            <span key={x.label}>
              <i style={{ background: x.color }} />
              {x.label}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

type PlotProps = {
  lines: Line[]
  times: string[]
  format?: (v: number) => string
  title: string
  zero?: boolean
  compact?: boolean
  exportName?: string
}
export function Plot({
  lines,
  times,
  format = rate,
  title,
  zero = false,
  compact = false,
  exportName,
}: PlotProps) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(700)
  const [at, inspect] = useState<number>()
  const [pinned, pin] = useState(false)
  const id = useId().replaceAll(":", "") + "wash"
  const end = times.length - 1
  const key = title + times[0] + times.at(-1) + lines.map((v) => v.name).join()
  useEffect(() => {
    inspect(undefined)
    pin(false)
  }, [key])
  useEffect(() => {
    const ob = new ResizeObserver(([e]) => {
      if (e.contentRect.width > 0) setWidth(e.contentRect.width)
    })
    ob.observe(box.current!)
    return () => ob.disconnect()
  }, [])
  const values = lines.flatMap((v) => v.values)
  const min = Math.min(...values, ...(zero ? [0] : [])),
    max = Math.max(...values, ...(zero ? [0] : []))
  const unit = Math.max((max - min) / (compact ? 3.5 : 4.6), 0.0001)
  const power = 10 ** Math.floor(Math.log10(unit))
  const step = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * power >= unit) ?? 10) * power
  const low = min === max ? min - 1 : Math.floor(min / step) * step
  const high = max === min ? max + 1 : Math.ceil(max / step) * step
  const tickCount = max === min ? 2 : Math.round((high - low) / step)
  const ticks = Array.from({ length: tickCount + 1 }, (_, i) => low + (i * (high - low)) / tickCount)
  const xtickCount = Math.min(end + 1, Math.max(2, Math.min(8, Math.floor(width / 86))))
  const xticks = Array.from({ length: xtickCount }, (_, i) =>
    Math.round((end * i) / Math.max(1, xtickCount - 1)),
  )
  const position = (n: number) => Math.max(0, Math.min(end, Math.round(n)))
  const cursor = position(at ?? end)
  const x = (i: number) => (i * 100) / Math.max(1, end)
  const y = (value: number) => ((high - value) * 100) / (high - low)
  const paths = lines.map(({ values }) =>
    values
      .map((v, i) => (i === 0 ? "M" : "L") + (10 * x(i)).toFixed(2) + " " + (3 * y(v)).toFixed(2))
      .join(""),
  )
  const desc = [times[cursor], ...lines.map((line) => line.name + " " + format(line.values[cursor]))].join(
    "，",
  )
  const pointer = (clientX: number) => {
    const rect = box.current!.getBoundingClientRect()
    return position(((clientX - rect.left) / rect.width) * end)
  }
  const valueTick = (v: number) => {
    if (format === money) return Math.abs(v) >= 10000 ? Number((v / 1e4).toFixed(2)) + "万" : money(v)
    if (format !== rate) return format(v)
    return Number(v.toFixed(2)) + "%"
  }
  return (
    <div className={"cy-chart" + (compact ? " cy-low" : "")}>
      <div className="cy-chart-caption">
        <span>
          {times[cursor]}
          {pinned ? " · 已固定" : ""}
        </span>
        {lines.map((v, i) => (
          <span key={i}>
            <i style={{ background: v.color ?? colors[i] }} />
            {v.name} <b>{format(v.values[cursor])}</b>
          </span>
        ))}
        {exportName && (
          <button
            className="cy-download"
            title="导出图表数据"
            aria-label="导出图表数据"
            onClick={() =>
              download(exportName, [
                [times[0].length === 4 ? "年份" : "月份", ...lines.map((v) => v.name + " · " + title)],
                ...times.map((m, i) => [
                  m,
                  ...lines.map((l) => +l.values[i].toFixed(format === money ? 2 : 6)),
                ]),
              ])
            }
          >
            <Download aria-hidden />
          </button>
        )}
      </div>
      <div
        className="cy-plot"
        ref={box}
        role="slider"
        tabIndex={0}
        aria-label={title + "，方向键逐" + (times[0].length === 4 ? "年" : "月") + "查看，回车固定"}
        aria-valuemin={1}
        aria-valuemax={end + 1}
        aria-valuenow={cursor + 1}
        aria-valuetext={desc}
        onPointerMove={(e) => {
          if (!pinned || e.pointerType === "touch") inspect(pointer(e.clientX))
        }}
        onPointerLeave={(e) => {
          if (!pinned && e.pointerType !== "touch") inspect(undefined)
        }}
        onClick={(e) => {
          const i = pointer(e.clientX)
          inspect(i)
          pin(!(at === i && pinned))
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft" || e.key === "ArrowDown") inspect(position(cursor - 1))
          else if (e.key === "ArrowRight" || e.key === "ArrowUp") inspect(position(cursor + 1))
          else if (e.key === "Home") inspect(0)
          else if (e.key === "End") inspect(end)
          else if (e.key === "Escape") {
            inspect(undefined)
            pin(false)
          } else if (e.key === "Enter" || e.key === " ") {
            pin(!pinned)
            inspect(cursor)
          } else return
          e.preventDefault()
        }}
      >
        {ticks.map((t, i) => (
          <div
            className={"cy-rule" + (Math.abs(t) < 1e-10 ? " iszero" : "")}
            key={i}
            style={{ top: y(t) + "%" }}
          >
            <span>{valueTick(t)}</span>
          </div>
        ))}
        <svg viewBox="0 0 1000 300" aria-hidden preserveAspectRatio="none">
          <defs>
            <linearGradient x1="0" y1="0" x2="0" y2="1" id={id}>
              <stop offset="0" stopColor="var(--line)" stopOpacity=".13" />
              <stop offset="1" stopColor="var(--line)" stopOpacity=".008" />
            </linearGradient>
          </defs>
          {!zero && <path d={paths[0] + "L1000 300L0 300Z"} fill={"url(#" + id + ")"} />}
          {paths.map((d, i) => (
            <path
              d={d}
              key={i}
              vectorEffect="non-scaling-stroke"
              strokeWidth={i ? 1.85 : 2.1}
              stroke={lines[i].color ?? colors[i]}
              strokeLinejoin="round"
              strokeLinecap="round"
              fill="none"
            />
          ))}
        </svg>
        {at != null && <div className="cy-cursor" style={{ left: x(cursor) + "%" }} />}
        {lines.map((v, i) => (
          <b
            className="cy-dot"
            key={i}
            style={{
              left: x(cursor) + "%",
              top: y(v.values[cursor]) + "%",
              background: v.color ?? colors[i],
            }}
          />
        ))}
        {xticks.map((n, i) => (
          <span
            key={i}
            className="cy-xtick"
            style={{
              left: x(n) + "%",
              transform: i === 0 ? "none" : i === xticks.length - 1 ? "translateX(-100%)" : undefined,
            }}
          >
            {(times.length < 90 || i === 0 || i === xticks.length - 1
              ? times[n]
              : times[n].slice(0, 4)
            ).replace("-", ".")}
          </span>
        ))}
      </div>
    </div>
  )
}

export function CompareStats({ pair, labels }: { pair: Track[]; labels: string[] }) {
  const points = [
    ["期末金额", ...pair.map((x) => money(x.end))],
    ["累计收益", ...pair.map((x) => rate(100 * (x.end / x.capital - 1)))],
    ["年化收益", ...pair.map((x) => (x.balance.length > 12 ? rate(x.cagr) : "不足一年"))],
    ["最大回撤", ...pair.map((x) => rate(x.drawdown))],
  ]
  return (
    <dl className="cy-totals">
      {points.map(([name, a, b]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <span aria-label={labels[0] + " " + name + " " + a}>{a}</span>
            {b && <small aria-label={labels[1] + " " + name + " " + b}>{b}</small>}
          </dd>
        </div>
      ))}
    </dl>
  )
}

export function Heat({ n, scale = 10, children }: { n: number; scale?: number; children: ReactNode }) {
  return (
    <td>
      <span
        className="cy-heat"
        style={
          {
            "--hue": n > 0 ? "var(--up-bg)" : "var(--down-bg)",
            "--shade": Math.min(85, Math.abs(n / scale) * 80) + "%",
          } as CSSProperties
        }
      >
        {children}
      </span>
    </td>
  )
}
