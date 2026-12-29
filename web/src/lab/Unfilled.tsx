import { useState } from "react"
import { ChevronDown, Download } from "lucide-react"
import { money, number } from "../core/format"
import { Button } from "../ui"
import { csvUnfilled, type Result } from "./model"

type Skipped = Result["unfilled"][number]
type Props = { rows: Skipped[]; multiple: boolean; end: string }

function Evidence({ row }: { row: Skipped }) {
  const s = row.sizing
  if (s?.constraint === "gap")
    return (
      <small>
        差额 {money(s.gap)} · 一手 {money(s.lot_value)}
      </small>
    )
  if (s?.constraint === "budget")
    return (
      <small>
        可预留 {money(s.budget)} · 一手需 {money(s.reserve)}
      </small>
    )
  if (row.opening != null && row.limit != null)
    return (
      <small>
        开盘 {number(row.opening)} · 限价 {number(row.limit)}
      </small>
    )
  return null
}

export function Unfilled({ rows, multiple, end }: Props) {
  const [open, setOpen] = useState(false)
  return (
    <details className="lab-skipped" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        {rows.length} 项未执行调整 <ChevronDown size={15} aria-hidden="true" />
      </summary>
      {open && <Breakdown rows={rows} multiple={multiple} end={end} />}
    </details>
  )
}

function Breakdown({ rows, multiple, end }: Props) {
  const [filter, setFilter] = useState("")
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(row.reason, (counts.get(row.reason) ?? 0) + 1)
  const reasons = [...counts].sort((a, b) => b[1] - a[1])
  const active = counts.has(filter) ? filter : ""
  const shown = active ? rows.filter((row) => row.reason === active) : rows
  return (
    <>
      <div className="row spread wrapline lab-cause-tools">
        {reasons.length > 1 ? (
          <div className="lab-causes" role="group" aria-label="按未执行原因筛选">
            <button type="button" aria-pressed={!active} onClick={() => setFilter("")}>
              全部 {rows.length}
            </button>
            {reasons.map(([reason, count]) => (
              <button
                type="button"
                key={reason}
                aria-pressed={active === reason}
                onClick={() => setFilter(reason)}
              >
                {reason} {count}
              </button>
            ))}
          </div>
        ) : (
          <small>
            {reasons[0][0]} · {rows.length} 项
          </small>
        )}
        <Button tone="link" onClick={() => csvUnfilled(end, shown)}>
          <Download /> 导出 {shown.length} 项
        </Button>
      </div>
      <div key={active} className="lab-scroll" role="region" tabIndex={0} aria-label="未执行调整">
        <table className="lab-table">
          <thead>
            <tr>
              <th>检查日 / 信号日</th>
              <th>定量日 / 参考价</th>
              <th>标的{multiple && " / 策略"}</th>
              <th>拟委托</th>
              <th>原因与依据</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((v, i) => (
              <tr key={i}>
                <td>
                  {v.day ?? "期末"}
                  <small>{v.signal_day}</small>
                </td>
                <td>
                  {v.placed}
                  <small>{number(v.reference)}</small>
                </td>
                <td>
                  {v.symbol}
                  {multiple && <small>{v.part}</small>}
                </td>
                <td>
                  {v.qty > 0 ? (v.side === "buy" ? "买入 " : "卖出 ") + number(v.qty) + " 份" : "未生成买单"}
                </td>
                <td>
                  {v.reason}
                  <Evidence row={v} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
