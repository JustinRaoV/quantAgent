import { ChevronRight, History } from "lucide-react"
import { dateLabel, money, time } from "../core/format"
import { useDesk } from "../ui"

export const checkLabels = { confirmed: "已核对", pending: "待核对", stale: "需更新", changed: "有变动" }

export const statusLabels = {
  waiting: "待补资料",
  ready: "待复核",
  balanced: "无需调整",
  limited: "部分受限",
}

export function HistoryList({ all = false }: { all?: boolean }) {
  const { data, open } = useDesk()
  const months = all
    ? data.months
    : data.months.filter((m) => (m.plan.strategy_id || "main") === data.strategy.id)
  if (!months.length) return <p className="padded muted">还没有到首次自动生成日。</p>
  return (
    <div className="history-list">
      {months.map((m) => (
        <button
          className="list-row"
          key={(m.plan.strategy_id || "main") + m.plan.month}
          onClick={() => open({ name: "month", item: m })}
        >
          <History />
          <div className="grow">
            <strong>
              {all ? (m.plan.strategy_name || "四类资产等权") + " · " : ""}
              {dateLabel(m.plan.month)}
            </strong>
            <small>{m.closed ? "复核于 " + time(m.closed) : "更新于 " + time(m.updated)}</small>
          </div>
          <span>{money(m.plan.total)}</span>
          <span className="pill">{m.closed ? "已归档" : statusLabels[m.plan.status]}</span>
          <ChevronRight />
        </button>
      ))}
    </div>
  )
}
