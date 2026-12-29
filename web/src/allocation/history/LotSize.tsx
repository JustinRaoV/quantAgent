import { useState } from "react"
import { Note, Table } from "./Elements"
import { money, rate, type Report } from "./model"

const amountFormat = new Intl.NumberFormat("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const precise = (x: number) => "¥" + amountFormat.format(x)

type Leg = { lots: number; unit: number; target: number }

// A 100-unit ETF lot is quoted in tenths of a yuan. Work in integer jiao.
function paired(a: Leg, b: Leg) {
  const rows = []
  const unit = Math.round(a.unit * 10),
    other = Math.round(b.unit * 10)
  for (const y of [b.lots, b.lots + 1]) {
    for (const x of [a.lots, a.lots + 1]) {
      const u = Math.round(a.target * 10) - x * unit
      const v = Math.round(b.target * 10) - y * other
      if (u + v < 0 || Math.abs(u) >= unit || Math.abs(v) >= other) continue
      rows.push({ x, y, spent: (x * unit + y * other) / 10, score: u * u + v * v + (u + v) ** 2 })
    }
  }
  return rows.sort((a, b) => a.score - b.score || a.y - b.y || a.x - b.x)[0]
}

type Book = Report["validation"]["cadence"][string][string]
export function LotSize({ d, book }: { d: Report; book: Book }) {
  const [amount, set] = useState(100000)
  const funds = ["cn5", "cn7"].map((k) => d.validation.navs[k])
  const rows = funds.flatMap((f) => {
    const item = book.exposures.find((e) => e.symbol === f.symbol)
    if (!item) return []
    const unit = Math.round(f.latest.close * 1000) * 100
    const budget = Math.round(amount * item.target * 10)
    const lots = Math.floor(budget / unit)
    return [
      {
        symbol: f.symbol,
        weight: item.target,
        target: budget / 1000,
        unit: unit / 1000,
        lots,
        held: (unit * lots) / 1000,
      },
    ]
  })
  if (!rows.length) return null
  const sum = rows.reduce((x, r) => x + r.target, 0)
  const kept = rows.reduce((x, r) => x + r.held, 0)
  const joint = rows.length === 2 ? paired(rows[0], rows[1]) : undefined
  return (
    <>
      <div className="cy-split">
        <h3>整手约束会留下多少钱</h3>
        <div className="cy-inline">
          <label className="cy-yield">
            试算本金
            <input
              type="range"
              min={50000}
              max={500000}
              step={5000}
              value={amount}
              aria-label="整手试算本金"
              aria-valuetext={money(amount)}
              onChange={(e) => set(+e.target.value)}
            />
            <b>{money(amount)}</b>
          </label>
          <button className="cy-link" onClick={() => set(100000)}>
            回到 10 万
          </button>
        </div>
      </div>
      <Table
        label="国债整手试算"
        head={["国债 ETF", "目标", "目标金额", "每 100 份", "预算内整手", "对应权重", "多一手后权重"]}
      >
        {rows.map((x) => (
          <tr key={x.symbol}>
            <th scope="row">{x.symbol}</th>
            <td>{rate(x.weight, 1)}</td>
            <td>{money(x.target)}</td>
            <td>{precise(x.unit)}</td>
            <td>{x.lots} 手</td>
            <td>{rate((100 * x.held) / amount)}</td>
            <td>{rate((100 * (x.held + x.unit)) / amount)}</td>
          </tr>
        ))}
      </Table>
      {joint ? (
        <>
          <h3>合看两档国债的 {money(sum)} 预算</h3>
          <Table
            label="国债合并预算"
            head={["预算限制", "5 年国债", "10 年国债", "国债合计", "合计仓位", "预算余额"]}
          >
            {[
              { name: "各自不超标", x: rows[0].lots, y: rows[1].lots, spent: kept },
              { name: "合计不超标", ...joint },
            ].map((r) => (
              <tr key={r.name}>
                <th scope="row">{r.name}</th>
                <td>{r.x} 手</td>
                <td>{r.y} 手</td>
                <td>{precise(r.spent)}</td>
                <td>
                  <b>{rate((100 * r.spent) / amount)}</b>
                </td>
                <td>{precise(sum - r.spent)}</td>
              </tr>
            ))}
          </Table>
          <p aria-live="polite">
            {joint.spent > kept + 0.01 ? (
              <>
                放宽单项限制后，按收盘价可多配 <b>{precise(joint.spent - kept)}</b>{" "}
                国债。两档期限的占比会改变。
              </>
            ) : (
              "在这笔本金下，两种方法得到相同的手数。"
            )}
          </p>
          <Note>
            合并预算允许单项超过目标，两项各自偏差小于一手。按两档差额与剩余预算的平方和最小选择手数。这里只算价格，未预留佣金、滑点和买入限价所需的现金。
          </Note>
        </>
      ) : (
        <p aria-live="polite">
          若各项国债均不超过目标金额，{money(sum)} 中可配置 {money(kept)}，约 <b>{money(sum - kept)}</b>{" "}
          留在现金。
        </p>
      )}
      <Note>
        按 2026-11-30 收盘价静态示意，100
        份一手。只计算国债仓位，不改变上方的模拟或月度计划。实际成交还受现有份额、费用、资金到账和行情变化影响。
      </Note>
    </>
  )
}
