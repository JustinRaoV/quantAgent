import { useMemo, useState, type PointerEvent } from "react"
import { useChartWindow } from "../ChartWindow"
import { moveCursor } from "../charts/cursor"
import { money, pct } from "../core/format"
import type { D, Point } from "../data"
import { Empty } from "../ui"
import { closest, displays, valuationWindow, type Metric } from "./valuation"

const metrics: Metric[] = ["value", "twr", "drawdown"]
const ranges = [30, 90, 365, 0] as const

export function HistoryChart({
  series,
  masked = false,
  ordinary = false,
}: {
  series: Point[]
  masked?: boolean
  ordinary?: boolean
}) {
  const stage = useChartWindow()
  const [choice, setMetric] = useState<Metric>(ordinary ? "twr" : "value")
  const [range, setRange] = useState(0)
  const [compare, showNet] = useState(true)
  const [hover, trace] = useState<number>()
  const metric = masked && choice === "value" ? "twr" : choice
  const model = useMemo(
    () => valuationWindow(series, metric, range, compare),
    [series, metric, range, compare],
  )
  const { points, width, height, valid, solid, dashed, net, min, max, estimates, missing, longest } = model
  const last = points.length - 1
  const current = Math.min(hover ?? last, last)
  const focus = points[current]
  const row = focus?.row
  const label = displays[metric]
  const format = (n: D) => (n == null ? "缺少估值" : metric === "value" ? money(n) : pct(n))
  const amount = !masked && metric === "value"
  const includeNet = !!net && amount
  const change = !masked && row?.flow != null && Number(row.flow) !== 0
  const period = (points[0]?.row.day ?? "—") + " 至 " + (points.at(-1)?.row.day ?? "—")
  const basis =
    metric === "value"
      ? "账面总资产 · 人民币"
      : metric === "twr"
        ? "自记账起的时间加权收益"
        : "相对历次记录高点的回撤"
  const x = (n: number) => (n / width) * 100 + "%"
  const y = (n: number) => (n / height) * 100 + "%"
  function move(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    trace(closest(points, ((e.clientX - rect.left) / rect.width) * width))
  }
  return (
    <section className="card timeline" aria-label="账本走势" {...stage.frame}>
      {stage.present(
        <>
          <div className="chart-top">
            <div className="segments" role="group" aria-label="账本指标">
              {metrics
                .filter((m) => !masked || m !== "value")
                .map((m) => (
                  <button key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>
                    {displays[m]}
                  </button>
                ))}
            </div>
            <div className="chart-tools">
              <div className="ranges" role="group" aria-label="显示记录范围">
                {ranges.map((days) => (
                  <button
                    key={days}
                    aria-pressed={range === days}
                    onClick={() => {
                      setRange(days)
                      trace(undefined)
                    }}
                  >
                    {days === 365 ? "1 年" : days ? days + " 天" : "全部"}
                  </button>
                ))}
              </div>
              {(valid >= 2 || stage.wide) && stage.button}
            </div>
          </div>
          {valid < 2 ? (
            <Empty title={valid ? "还需要另一天的估值" : "这段时间缺少可计算的" + label}>
              {range
                ? "选择「全部」查看更早记录。"
                : valid
                  ? "新的估值日会自动加入曲线。"
                  : metric === "value"
                    ? "请核对报价与汇率。"
                    : "请核对资金流水、估值和汇率。"}
            </Empty>
          ) : (
            <>
              <div className="valuation-key">
                <span>{basis}</span>
                {model.comparable && !masked && (
                  <button type="button" aria-pressed={compare} onClick={() => showNet(!compare)}>
                    对照净投入
                  </button>
                )}
              </div>
              <div className="chart-body">
                <div className="chart-readout">
                  <time>{row.day}</time>
                  <strong>{format(row[metric])}</strong>
                  {focus.estimated && <span className="valuation-estimate">估算</span>}
                  {includeNet && <span>净投入 {money(row.net)}</span>}
                  {change && (
                    <span>
                      {Number(row.flow) > 0 ? "净转入" : "净转出"} {money(Math.abs(Number(row.flow)))}
                    </span>
                  )}
                </div>
                <div className="plot">
                  <div className="axis" aria-hidden="true">
                    <span>{format(max)}</span>
                    <span>{format((min + max) / 2)}</span>
                    <span>{format(min)}</span>
                  </div>
                  <div
                    className="chart-area"
                    onPointerMove={move}
                    onPointerDown={move}
                    onPointerLeave={(e) => {
                      if (e.pointerType === "mouse") trace(undefined)
                    }}
                    tabIndex={0}
                    role="slider"
                    aria-label={"按记录日期查看" + label}
                    aria-valuemin={0}
                    aria-valuemax={last}
                    aria-valuenow={current}
                    aria-valuetext={[
                      row.day,
                      format(row[metric]),
                      focus.estimated ? "估算" : "",
                      includeNet ? "净投入 " + money(row.net) : "",
                      change ? "当日净资金流 " + money(row.flow) : "",
                    ]
                      .filter(Boolean)
                      .join("，")}
                    onBlur={() => trace(undefined)}
                    onKeyDown={(e) => moveCursor(e, current, last, trace)}
                  >
                    <svg
                      viewBox={"0 0 " + width + " " + height}
                      preserveAspectRatio="none"
                      aria-hidden="true"
                    >
                      {[10, height / 2, height - 10].map((at) => (
                        <line
                          key={at}
                          x1={0}
                          y1={at}
                          x2={width}
                          y2={at}
                          stroke="var(--border)"
                          strokeDasharray="4 4"
                        />
                      ))}
                      <g fill="none" strokeWidth="2.2" stroke="var(--line)">
                        {includeNet && (
                          <path
                            d={net}
                            stroke="var(--purple)"
                            strokeWidth="1.8"
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                        <path d={solid} vectorEffect="non-scaling-stroke" />
                        <path d={dashed} strokeDasharray="5 5" vectorEffect="non-scaling-stroke" />
                      </g>
                      {hover != null && (
                        <line
                          x1={focus.x}
                          x2={focus.x}
                          y1={0}
                          y2={height}
                          stroke="var(--muted)"
                          strokeDasharray="4 4"
                        />
                      )}
                    </svg>
                    {model.markers.map(
                      (i) =>
                        i !== current && (
                          <i
                            key={i}
                            className={"valuation-point" + (points[i].estimated ? " estimate" : "")}
                            style={{ left: x(points[i].x), top: y(points[i].y!) }}
                          />
                        ),
                    )}
                    {focus.y != null && (
                      <i
                        className={focus.estimated ? "estimate" : ""}
                        style={{ left: x(focus.x), top: y(focus.y) }}
                      />
                    )}
                    <div className="row spread small">
                      <span>{points[0].row.day}</span>
                      <span>{points[last].row.day}</span>
                    </div>
                  </div>
                </div>
              </div>
              <div className="valuation-note">
                <span>{valid} 个记录日</span>
                {estimates > 0 && <span className="valuation-estimate">含 {estimates} 个估算日</span>}
                {missing > 0 && <span>另有 {missing} 天无法计算，曲线断开</span>}
                {dashed && (
                  <span>
                    虚线
                    {longest > 7
                      ? "跨越长间隔" + (estimates ? "或涉及估算" : "") + "，最长相隔 " + longest + " 天"
                      : "涉及估算"}
                  </span>
                )}
                {range > 0 && metric !== "value" && <span>范围只裁剪图表，不重置起点</span>}
              </div>
            </>
          )}
        </>,
        "账本走势",
        basis + " · " + period,
      )}
    </section>
  )
}
