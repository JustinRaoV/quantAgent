import type { Plot } from "./plot"
import { sign } from "./model"

// Price returns use raw closing prices. A cumulative curve must be
// rebased at the chosen starting date. Changes in spreads and drawdowns
// are differences (bps or percentage points), never rates of return.
export function measurement(data: Plot, a: number, b: number) {
  const left = Math.min(a, b),
    right = Math.max(a, b)
  const price = data.scale === "price"
  const label = price ? "未复权价格涨跌" : data.compounded ? "区间收益" : "区间变化"
  const lines = (price ? data.lines.slice(0, 1) : data.lines).map((line) => {
    const x = line.values[left],
      y = line.values[right]
    const missing = x == null || y == null || !Number.isFinite(x) || !Number.isFinite(y)
    const change = missing
      ? null
      : price
        ? x > 0
          ? 100 * (y / x - 1)
          : null
        : data.compounded
          ? x > -100
            ? (100 * (y - x)) / (100 + x)
            : null
          : y - x
    const unit =
      price || data.compounded
        ? "%"
        : data.scale === "bp"
          ? " bp"
          : data.scale === "level"
            ? " 元"
            : " 个百分点"
    return { name: price ? label : line.name, stroke: line.stroke, change, value: sign(change, 2, unit) }
  })
  return { start: data.days[left], end: data.days[right], label, lines }
}
