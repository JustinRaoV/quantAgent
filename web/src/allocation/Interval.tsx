import { CalendarRange, X } from "lucide-react"
import { fmt } from "../core/format"
import { diff, gain, type Path } from "./model"

export type Bounds = [number, number]

// A chart selection measures changes between two existing closing valuations,
// including their then-current holdings. Never rebase a path onto fresh capital.
export function changeBetween(path: number[], [left, right]: Bounds) {
  const start = path[left],
    end = path[right]
  if (!Number.isFinite(start) || start <= 0 || !Number.isFinite(end) || left >= right) return null
  return 100 * (end / start - 1)
}
export function boundsFor(dates: string[], from: string, to: string): Bounds | null {
  if (!from || !to || from >= to) return null
  const a = dates.findIndex((day) => day >= from)
  const b = dates.findLastIndex((day) => day <= to)
  return a < 0 || b <= a ? null : [a, b]
}
export function Interval({
  dates,
  candidate,
  baseline,
  inputs,
  change,
}: {
  dates: string[]
  candidate: Path
  baseline?: Path
  inputs: [string, string]
  change: (inputs?: [string, string]) => void
}) {
  const bounds = boundsFor(dates, ...inputs)
  const delta = bounds ? changeBetween(candidate.path, bounds) : null
  const other = bounds && baseline ? changeBetween(baseline.path, bounds) : null
  return (
    <section className="aa-interval" aria-label="已选区间">
      <div className="aa-inputs">
        <strong>
          <CalendarRange />
          区间涨跌
        </strong>
        <div>
          <input
            type="date"
            aria-label="测量起日"
            min={dates[0]}
            max={dates.at(-1)}
            value={inputs[0]}
            onChange={(e) => change([e.target.value, inputs[1]])}
          />
          <span>至</span>
          <input
            type="date"
            aria-label="测量止日"
            min={dates[0]}
            max={dates.at(-1)}
            value={inputs[1]}
            onChange={(e) => change([inputs[0], e.target.value])}
          />
        </div>
        <button type="button" aria-label="清除区间" title="清除区间" onClick={() => change()}>
          <X />
        </button>
      </div>
      <div role="status">
        {bounds ? (
          <>
            <div className="aa-changes">
              <span>
                {candidate.name}
                <b>{gain(delta)}</b>
              </span>
              {baseline && (
                <span>
                  {baseline.name}
                  <b>{gain(other)}</b>
                </span>
              )}
              {delta != null && other != null && (
                <span>
                  相差<b>{diff(delta - other)} 个百分点</b>
                </span>
              )}
            </div>
            <small>
              按 {dates[bounds[0]]} 至 {dates[bounds[1]]} 的收盘资产计算，间隔 {fmt(bounds[1] - bounds[0], 0)}{" "}
              个交易日。沿用原持仓。
            </small>
          </>
        ) : (
          <small className="warning-text">请选择至少包含两个交易日的区间。</small>
        )}
      </div>
    </section>
  )
}
