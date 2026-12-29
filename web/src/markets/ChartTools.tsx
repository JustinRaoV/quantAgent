import { useMemo, useState } from "react"
import { CalendarDays, Download } from "lucide-react"
import { Button, Field, Modal } from "../ui"
import { kinds, plot, type Plot, type Zoom } from "./plot"
import type { ChartMode, Detail, SeriesType } from "./model"
import { saveCsv } from "../csv"
import { chartCsv } from "./csv"

interface Props {
  items: Detail[]
  data: Plot
  mode: ChartMode
  multiple: "pe" | "pb"
  comparison: SeriesType
  select: (zoom: Zoom) => void
}

function DateRange({
  items,
  data,
  mode,
  multiple,
  comparison,
  select,
  close,
}: Props & { close: () => void }) {
  const [first, start] = useState(data.days[0])
  const [last, end] = useState(data.days.at(-1)!)
  const available = useMemo(() => {
    if (mode === "valuation") return items[0].multiples?.[multiple].map((v) => v.day) ?? []
    const rest = items.slice(1).map((item) => new Set(item.bars.map((v) => v.day)))
    return items[0].bars.filter((b) => rest.every((m) => m.has(b.day))).map((b) => b.day)
  }, [items, mode, multiple])
  const min = available[0],
    max = available.at(-1)!
  const sample = useMemo(
    () =>
      first && last && first < last && first >= min && last <= max
        ? plot(items, mode, 0, { first, last }, multiple, comparison)
        : null,
    [items, mode, multiple, comparison, first, last, min, max],
  )
  const valid = sample && sample.days.length >= 2 && !sample.empty
  return (
    <Modal title="自选图表区间" subtitle={"可用范围 " + min + " 至 " + max} onDismiss={close}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) {
            select({ first, last })
            close()
          }
        }}
      >
        <div className="m-date-grid">
          <Field label="开始日期">
            <input
              type="date"
              required
              min={min}
              max={max}
              value={first}
              onChange={(e) => start(e.target.value)}
            />
          </Field>
          <Field label="结束日期">
            <input
              type="date"
              required
              min={min}
              max={max}
              value={last}
              onChange={(e) => end(e.target.value)}
            />
          </Field>
        </div>
        <p className="small" role="status">
          {valid
            ? sample.days[0] +
              " 至 " +
              sample.days.at(-1) +
              "，共 " +
              sample.days.length +
              " 个" +
              (mode === "compare" ? "共同交易日" : "观测日") +
              "。非交易日向区间内取值。"
            : (sample?.empty ?? "请在可用范围内选择先后的两个日期，至少覆盖两个观测日。")}
        </p>
        <div className="m-date-actions">
          <Button
            tone="quiet"
            onClick={() => {
              start(min)
              end(max)
            }}
          >
            全部日期
          </Button>
          <Button onClick={close}>取消</Button>
          <Button type="submit" disabled={!valid} tone="solid">
            应用区间
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export function ChartTools(props: Props) {
  const { data, items, mode, comparison } = props
  const [choosing, change] = useState(false)
  function download() {
    const title = mode === "compare" ? items.length + "只ETF" : items[0].item.symbol
    saveCsv(
      chartCsv(items, data, mode, comparison),
      title + "-" + kinds[mode] + "-" + data.days[0] + "-" + data.days.at(-1) + ".csv",
    )
  }
  return (
    <>
      <button
        className="m-choose-date"
        type="button"
        onClick={() => change(true)}
        aria-label={"自选图表区间 " + data.days[0] + " — " + data.days.at(-1)}
        title={data.days.length + " 个观测日 · 点击自选区间"}
      >
        <CalendarDays />
        {data.days[0]} — {data.days.at(-1)}
      </button>
      <span className="m-plot-note">{data.note ?? "不复权 · 拖动选区放大"}</span>
      <button type="button" aria-label="导出当前图表 CSV" title="导出当前图表 CSV" onClick={download}>
        <Download />
      </button>
      {choosing && <DateRange {...props} close={() => change(false)} />}
    </>
  )
}
