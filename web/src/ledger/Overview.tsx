import { ChartPie, ChevronRight } from "lucide-react"
import { useState } from "react"
import { useChartWindow } from "../ChartWindow"
import { color, money, pct } from "../core/format"
import { categories, type D, type Point } from "../data"
import { Button, Empty, useDesk } from "../ui"

type Metric = "value" | "twr" | "drawdown"

const displays = { value: "总资产", twr: "收益率", drawdown: "回撤" }

export function HistoryChart({ series }: { series: Point[] }) {
  const stage = useChartWindow()
  const [metric, setMetric] = useState<Metric>("value")
  const [range, setRange] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const end = Date.parse(series.at(-1)?.day || "")
  const points = series.filter((v) => !range || Date.parse(v.day) >= end - range * 86400000)
  const start = Date.parse(points[0]?.day || "")
  const w = 800,
    h = 172
  const numbers = points.flatMap((p) => (p[metric] == null ? [] : [Number(p[metric])]))
  const low = Math.min(...numbers, metric === "value" ? Infinity : 0)
  const high = Math.max(...numbers, metric === "value" ? -Infinity : 0)
  const pad = low === high ? Math.max(0.01, Math.abs(low) * 0.01) : 0
  const min = low - pad,
    max = high + pad
  const span = max - min
  const coord = (p: Point) => (w * (Date.parse(p.day) - start)) / (end - start || 1)
  const ordinate = (v: number) => 10 + ((max - v) / span) * (h - 20)
  const allValid = points.every((p) => p[metric] != null)
  const path = points
    .map((p, i) =>
      p[metric] != null
        ? (i === 0 || points[i - 1][metric] == null ? "M" : "L") +
          coord(p) +
          " " +
          ordinate(Number(p[metric]))
        : "",
    )
    .join(" ")
  const focus = points[hover ?? points.length - 1] || points.at(-1)
  const format = (n: D) => (metric === "value" ? money(n) : pct(n))
  function move(e: React.PointerEvent) {
    const rect = e.currentTarget.getBoundingClientRect(),
      x = ((e.clientX - rect.left) / rect.width) * w
    let nearest = 0
    points.forEach((p, i) => {
      if (Math.abs(coord(p) - x) < Math.abs(coord(points[nearest]) - x)) nearest = i
    })
    setHover(nearest)
  }
  return (
    <section className="card timeline" {...stage.frame}>
      {stage.present(
        <>
          <div className="chart-top">
            <div className="segments">
              {(["value", "twr", "drawdown"] as const).map((m) => (
                <button aria-pressed={metric === m} key={m} onClick={() => setMetric(m)}>
                  {displays[m]}
                </button>
              ))}
            </div>
            <div className="chart-tools">
              <div className="ranges">
                {[30, 90, 365, 0].map((r) => (
                  <button
                    key={r}
                    onClick={() => {
                      setRange(r)
                      setHover(null)
                    }}
                    aria-pressed={r === range}
                  >
                    {r ? (r === 365 ? "1 年" : r + " 天") : "全部"}
                  </button>
                ))}
              </div>
              {(numbers.length >= 2 || stage.wide) && stage.button}
            </div>
          </div>
          {numbers.length < 2 ? (
            <Empty title={numbers.length ? "还需要另一天的估值" : "这一期间缺少可计算的估值"}>
              完成首次核对并累积报价后，这里会显示实际曲线。
            </Empty>
          ) : (
            <div className="chart-body">
              <div className="chart-readout">
                <span>{focus.day}</span> <strong>{format(focus[metric])}</strong>{" "}
                {focus.estimated && "含估算"}
              </div>
              <div className="plot">
                <div className="axis">
                  <span>{format(max)}</span>
                  <span>{format(min + span / 2)}</span>
                  <span>{format(min)}</span>
                </div>
                <div
                  className="chart-area"
                  onPointerMove={move}
                  onPointerDown={move}
                  onPointerLeave={() => setHover(null)}
                  tabIndex={0}
                  role="slider"
                  aria-label={"逐日查看" + displays[metric]}
                  aria-valuemin={0}
                  aria-valuemax={points.length - 1}
                  aria-valuenow={Math.min(hover ?? points.length - 1, points.length - 1)}
                  aria-valuetext={focus.day + " " + format(focus[metric])}
                  onBlur={() => setHover(null)}
                  onKeyDown={(e) => {
                    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return
                    e.preventDefault()
                    const last = points.length - 1
                    const next = (hover ?? last) + (e.key === "ArrowRight" ? 1 : -1)
                    setHover(
                      e.key === "Home" ? 0 : e.key === "End" ? last : Math.min(last, Math.max(0, next)),
                    )
                  }}
                >
                  <svg
                    viewBox={"0 0 " + w + " " + h}
                    preserveAspectRatio="none"
                    aria-label={displays[metric] + "走势，从 " + points[0].day + " 到 " + points.at(-1)?.day}
                    role="img"
                  >
                    <defs>
                      <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
                        <stop stopColor="var(--line)" stopOpacity=".22" />
                        <stop offset="1" stopColor="var(--line)" stopOpacity=".01" />
                      </linearGradient>
                    </defs>
                    {[10, h / 2, h - 10].map((y) => (
                      <line
                        key={y}
                        x1={0}
                        y1={y}
                        x2={w}
                        y2={y}
                        stroke="var(--border)"
                        strokeDasharray="4 4"
                      />
                    ))}
                    {allValid && <path d={path + "L" + w + " " + h + " L0 " + h + " Z"} fill="url(#shade)" />}
                    <path
                      d={path}
                      fill="none"
                      stroke="var(--line)"
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {hover != null && (
                      <line
                        x1={coord(focus)}
                        x2={coord(focus)}
                        y1={0}
                        y2={h}
                        stroke="var(--muted)"
                        strokeDasharray="4 4"
                      />
                    )}
                  </svg>
                  {focus[metric] !== null && (
                    <i
                      style={{
                        left: (coord(focus) / w) * 100 + "%",
                        top: (ordinate(Number(focus[metric])) / h) * 100 + "%",
                      }}
                    />
                  )}
                  <div className="row spread small">
                    <span>{points[0].day}</span>
                    <span>{points.at(-1)?.day}</span>
                  </div>
                </div>
              </div>
              <input
                type="range"
                className="sr-only chart-range"
                aria-label="查看各日估值"
                min={0}
                max={points.length - 1}
                value={hover ?? points.length - 1}
                onChange={(e) => setHover(Number(e.target.value))}
                aria-valuetext={focus.day + " " + format(focus[metric])}
              />
            </div>
          )}
        </>,
        "账本走势",
        "人民币折算 · " + (points[0]?.day ?? "—") + " 至 " + (points.at(-1)?.day ?? "—"),
      )}
    </section>
  )
}

export function Allocation({ category, filter }: { category: string; filter: (s: string) => void }) {
  const { data, open } = useDesk()
  const p = data.portfolio
  const total = Number(p.value)
  if (!(total > 0) || p.cash == null || p.positions.some((x) => x.value == null)) return null
  const groups = new Map<string, number>()
  p.positions.forEach((x) => groups.set(x.category, (groups.get(x.category) ?? 0) + Number(x.value)))
  const rows = [...groups.entries()].sort((a, b) => b[1] - a[1])
  rows.push(["cash", Number(p.cash)])
  return (
    <section className="card mix-card">
      <div className="row spread">
        <h2 className="row">
          <ChartPie />
          资产分布
        </h2>
        <Button tone="link" onClick={() => open({ name: "scenario" })}>
          压力测试
          <ChevronRight />
        </Button>
      </div>
      <div className="mix-stack" aria-hidden="true">
        {rows.map(([key, v], i) => (
          <div
            key={key}
            style={{ width: pct((v / total) * 100), backgroundColor: key === "cash" ? "#9cadbe" : color(i) }}
          />
        ))}
      </div>
      <ul>
        {rows.map(([key, v], i) => (
          <li key={key}>
            <i style={{ backgroundColor: key === "cash" ? "#9cadbe" : color(i) }} />
            {key === "cash" ? (
              <span>{categories[key]}</span>
            ) : (
              <button
                type="button"
                className="mix-filter"
                aria-label={"筛选持仓 " + categories[key]}
                aria-pressed={category === key}
                onClick={() => filter(category === key ? "" : key)}
              >
                {categories[key]}
                <ChevronRight />
              </button>
            )}
            <strong>{pct((v / total) * 100, 1)}</strong>
            <span>{money(v)}</span>
          </li>
        ))}
      </ul>
      {Object.keys(p.gaps).length > 0 && <small>含待核实报价，请先检查估值日期。</small>}
    </section>
  )
}
