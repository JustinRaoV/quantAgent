import { useMemo } from "react"
import { PerformanceChart } from "../charts/Performance"
import { friendly, shades, type Trial } from "./model"

export function CurveChart({
  lines,
  simple = false,
  compact = false,
}: {
  lines: Trial[]
  simple?: boolean
  compact?: boolean
}) {
  const series = useMemo(
    () =>
      lines.map(({ key, study, result }) => ({
        key,
        name: simple ? friendly[key] : study.name,
        color: shades[key],
        curve: result.curve,
      })),
    [lines, simple],
  )
  return (
    <PerformanceChart
      lines={series}
      capital={Number(lines[0].study.capital)}
      simple={simple}
      compact={compact}
    />
  )
}
