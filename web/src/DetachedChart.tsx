import { PanelsTopLeft } from "lucide-react"
import { appKit, sendDesktop } from "./desktop"
import type { Point } from "./lab/model"
import type { Plot } from "./markets/plot"

type Series = {
  name: string
  values: (number | null)[]
  digits: number
  dotted?: boolean
}
export type ChartSnapshot = {
  title: string
  note: string
  days: string[]
  scale: "price" | "percent" | "bp" | "yuan"
  compounded?: boolean
  lines: Series[]
  volume?: (number | null)[]
  volumeUnit?: "股" | "份"
  estimated?: boolean[]
  ohl?: [number, number, number][]
}

// Send only the visible, already-computed series on an explicit click.
// No URLs, account details, live subscriptions or background data requests.
export function Detach({ snapshot, disabled }: { snapshot: () => ChartSnapshot; disabled?: boolean }) {
  if (!appKit) return null
  return (
    <button
      type="button"
      className="chart-size chart-detach"
      aria-label="在独立窗口查看图表"
      title="在独立窗口查看此时的图表，可与工作台并排"
      disabled={disabled}
      onClick={() => sendDesktop({ kind: "chart", ...snapshot() })}
    >
      <PanelsTopLeft />
    </button>
  )
}

export function quoteSnapshot(plot: Plot, title: string, candles: boolean): ChartSnapshot {
  if (!["price", "percent", "bp"].includes(plot.scale)) throw Error("不支持此图的单位")
  const bars = plot.bars
  return {
    title,
    note: plot.note || "",
    days: plot.days,
    scale: plot.scale as ChartSnapshot["scale"],
    compounded: !!plot.compounded,
    lines: plot.lines.map(({ name, values, digits, dotted }) => ({ name, values, digits, dotted: !!dotted })),
    ...(bars
      ? {
          volume: bars.map((b) => (b.volume == null ? null : Number(b.volume))),
          volumeUnit: plot.volumeUnit ?? "份",
          estimated: bars.map((b) => !!b.approx_volume),
          ...(candles
            ? {
                ohl: bars.map((b): [number, number, number] => [
                  Number(b.open),
                  Number(b.high),
                  Number(b.low),
                ]),
              }
            : {}),
        }
      : {}),
  }
}

export function backtestSnapshot(
  name: string,
  result: { curve: Point[]; benchmark: unknown },
  drawdown: boolean,
  base: string,
  other?: { study: { name: string }; result: { curve: Point[] } },
): ChartSnapshot {
  const measure = (p: Point) => (drawdown ? p.drawdown : p.return_pct)
  const lines: Series[] = [{ name, digits: 2, values: result.curve.map(measure) }]
  if (result.benchmark)
    lines.push({
      name: base || "基准",
      digits: 2,
      dotted: true,
      values: result.curve.map((p) => (drawdown ? p.benchmark_drawdown : p.benchmark) ?? null),
    })
  if (other) {
    const byDay = new Map(other.result.curve.map((p) => [p.day, measure(p)]))
    lines.push({
      name: other.study.name,
      digits: 2,
      values: result.curve.map((p) => byDay.get(p.day) ?? null),
    })
  }
  return {
    title: name + " · " + (drawdown ? "回撤" : "累计收益"),
    note: "历史模拟 · " + (drawdown ? "相对此前最高资产的回撤" : "含现金分红，扣除模拟成本"),
    days: result.curve.map((p) => p.day),
    scale: "percent",
    compounded: !drawdown,
    lines,
  }
}
