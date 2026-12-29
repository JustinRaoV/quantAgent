import { useState } from "react"
import { CalendarDays } from "lucide-react"
import { money, pct } from "../core/format"
import { Button, Hint, Modal } from "../ui"
import { label, monthlyAllocation, type Snapshot, type Study } from "./model"

export function MonthlyAllocation({
  snapshot,
  disabled,
  replace,
  run,
}: {
  snapshot: Snapshot
  disabled: boolean
  replace: boolean
  run: (study: Study) => void
}) {
  const [preview, show] = useState(false)
  const merge = monthlyAllocation(snapshot.study)
  if (!merge) return null
  const { rows, monthly } = merge
  const overlaps = rows.filter((t) => t.count > 1).length
  return (
    <>
      <Button
        tone="soft"
        disabled={disabled}
        onClick={() => show(true)}
        title="查看合并初始目标，按月度再平衡另做回测"
      >
        <CalendarDays />
        合并权重{overlaps > 0 && " · " + overlaps + " 只重复"}
      </Button>
      {preview && (
        <Modal title="合并初始权重" subtitle={snapshot.study.name} onDismiss={() => show(false)} wide>
          <div className="stack">
            <p>按子策略分配比例加权，同一只 ETF 只保留一份。下表为初始目标，实际成交还受整手和费用限制。</p>
            <div className="lab-scroll" tabIndex={0} role="region" aria-label="合并初始权重">
              <table className="lab-table">
                <thead>
                  <tr>
                    <th>标的</th>
                    <th>包含它的策略</th>
                    <th>合计比例</th>
                    <th>目标金额</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.symbol}>
                      <td>
                        {label(row.symbol, snapshot.result.sources)}
                        <small>{row.symbol}</small>
                      </td>
                      <td>{row.count} 条</td>
                      <td>
                        <strong>{pct(Number(row.weight))}</strong>
                      </td>
                      <td>{money((Number(monthly.capital) * Number(row.weight)) / 100)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Hint>
              原组合独立管理每条策略的资金。继续后将使用同一资金池，按上表每月再平衡，沿用历史区间、本金、基准和交易成本重新回测。原组合仍会保留。
            </Hint>
            {replace && <Hint kind="warn">新回测会替换策略工作台中未保存的单策略草稿。</Hint>}
            <div className="modal-footer">
              <Button onClick={() => show(false)}>取消</Button>
              <Button
                tone="solid"
                disabled={disabled}
                onClick={() => {
                  show(false)
                  run(monthly)
                }}
              >
                按合并权重另跑月度回测
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
