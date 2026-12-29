import { Expand, Grid2X2, RotateCcw } from "lucide-react"
import { useEffect, useMemo, useState } from "react"
import { Modal, useDesk } from "../ui"
import { ChartTools } from "./ChartTools"
import { Detach, quoteSnapshot } from "../DetachedChart"
import { Interactive } from "./Interactive"
import { type ChartMode, type Detail, type SeriesType } from "./model"
import { Period } from "./Period"
import { comparisons, kinds, plot, ranges, type Zoom } from "./plot"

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
              <Detach
                disabled={!!(loading || data.empty || data.days.length < 2 || disabled)}
                snapshot={() =>
                  quoteSnapshot(
                    data,
                    mode === "compare" ? "标的走势比较" : items[0]?.item.name + " · " + kinds[mode],
                    mode === "candles",
                  )
                }
              />
            )}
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
