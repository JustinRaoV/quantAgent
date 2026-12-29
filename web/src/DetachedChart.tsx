import { PanelsTopLeft } from "lucide-react"
import { useMemo, useState } from "react"
import { createRoot } from "react-dom/client"
import { color } from "./core/format"
import { useDesk } from "./ui"
import { Interactive } from "./markets/Interactive"
import type { Zoom } from "./markets/plot"
import "./markets/markets.css"
import type { Point } from "./lab/model"
import type { Plot } from "./markets/plot"

type Series = Omit<Plot["lines"][number], "stroke"> & { stroke?: string }
type ChartSnapshot = Omit<Plot, "lines"> & { title: string; candles?: boolean; lines: Series[] }

function Snapshot({ data, close }: { data: ChartSnapshot; close: () => void }) {
  const [zoom, focus] = useState<Zoom | null>(null)
  const view = useMemo<Plot>(() => {
    const i = zoom ? data.days.indexOf(zoom.first) : 0
    const j = zoom ? data.days.indexOf(zoom.last) + 1 : data.days.length
    return {
      ...data,
      days: data.days.slice(i, j),
      bars: data.bars?.slice(i, j),
      lines: data.lines.map((line, k) => ({
        ...line,
        stroke: line.stroke ?? color(k),
        values: line.values.slice(i, j),
      })),
    }
  }, [data, zoom])
  return (
    <main className="snapshot-window market">
      <header>
        <h1>{data.title}</h1>
        {zoom && (
          <button type="button" onClick={() => focus(null)}>
            完整区间
          </button>
        )}
        <button type="button" onClick={close}>
          关闭快照
        </button>
      </header>
      <p>
        {data.note} · {view.days[0]} 至 {view.days.at(-1)}
      </p>
      <Interactive data={view} candles={!!data.candles} zoom={focus} tall reader reset={() => focus(null)} />
      <footer>
        打开时的快照 · 不自动更新<span>拖动量取区间，回车放大，双击复原</span>
      </footer>
    </main>
  )
}

// The empty document holds only the computed series. Cut its opener and
// discard the browser's copy of sessionStorage before rendering anything.
function openChart(data: ChartSnapshot) {
  const child = window.open("", "_blank", "popup,width=920,height=640")
  if (!child) return false
  try {
    child.opener = null
    child.sessionStorage.clear()
    const page = child.document
    page.title = data.title + " · QuantAgent"
    page.documentElement.lang = "zh-CN"
    Object.assign(page.documentElement.dataset, document.documentElement.dataset)
    document.querySelectorAll('link[rel="stylesheet"],style').forEach((node) => {
      const style = node.cloneNode(true) as HTMLElement
      if (node instanceof HTMLLinkElement) style.setAttribute("href", node.href)
      page.head.append(style)
    })
    const root = createRoot(page.body.appendChild(page.createElement("div")))
    const close = () => child.close()
    const clean = () => {
      window.removeEventListener("pagehide", close)
      window.removeEventListener("qa:locked", close)
      root.unmount()
    }
    window.addEventListener("pagehide", close)
    window.addEventListener("qa:locked", close)
    child.addEventListener("pagehide", clean, { once: true })
    root.render(<Snapshot data={data} close={close} />)
    return true
  } catch {
    child.close()
    return false
  }
}

export function Detach({ snapshot, disabled }: { snapshot: () => ChartSnapshot; disabled?: boolean }) {
  const { notify } = useDesk()
  return (
    <button
      type="button"
      className="chart-size chart-detach"
      aria-label="在独立窗口查看图表"
      title="在独立窗口保留此刻的图表"
      disabled={disabled}
      onClick={() => {
        const data = snapshot()
        if (!data.days.length || !data.lines.length) return notify("当前没有可查看的图表")
        if (!openChart(data)) notify("无法打开快照，请允许浏览器为此网站打开弹出窗口。")
      }}
    >
      <PanelsTopLeft />
    </button>
  )
}

export function quoteSnapshot(plot: Plot, title: string, candles: boolean): ChartSnapshot {
  return { ...plot, title, candles }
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
