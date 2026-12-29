import { useState } from "react"
import { Note, Panel, Switch, Table } from "./Elements"
import { rate, type Report } from "./model"

const equity = ["双市场股票", "沪深 300"] as const
const labels = { cn7: "中债 7–10 年", cn10p: "中债 10 年以上", us7: "美债 7–10 年", us20: "美债 20 年以上" }
export function Permanent({ d }: { d: Report }) {
  const [stock, useStock] = useState<(typeof equity)[number]>(equity[0])
  const data = d.bonds.permanent
  const group = stock === equity[0] ? "split" : "permanent"
  return (
    <Panel
      title="永久组合的现金要不要计息"
      sub={data.first + " 至 " + data.last + " · 25% 股票、25% 黄金、25% 国债、25% 现金或人民币短券"}
      actions={<Switch active={stock} set={useStock} choices={equity} label="永久组合权益来源" />}
    >
      <Table
        label="永久组合现金替代"
        head={[
          "国债部分",
          "零息版年化",
          "短券版年化",
          "实际年化",
          "最大回撤",
          "最差实际 5 年年化",
          "5 年缩水次数",
        ]}
      >
        {Object.entries(labels).map(([k, label]) => {
          const v = data.rows[group + "_" + k],
            m = v.bill
          return (
            <tr key={k}>
              <th scope="row">{label}</th>
              <td>{rate(v.zero.cagr)}</td>
              <td>
                <b>{rate(m.cagr)}</b>
              </td>
              <td>{rate(m.real)}</td>
              <td>{rate(m.drawdown)}</td>
              <td>{rate(m.realMin)}</td>
              <td>{m.realLoss} / 189</td>
            </tr>
          )
        })}
      </Table>
      <p>
        同期四等份和简化全天候的年化分别是 {rate(data.reference.equal.cagr)}、
        {rate(data.reference.weather.cagr)}，最大月末回撤分别为 {rate(data.reference.equal.drawdown)}、
        {rate(data.reference.weather.drawdown)}。
      </p>
      <Note>
        实际年化、回撤和五年窗口均指短券版。用上月末 3 个月国债利率买入 91 天贴现券，本月末按当时 3
        个月利率和剩余天数重估。模型年化 {rate(data.bill.cagr)}，仅为补充估算，未计交易成本与期限结构差异。10
        年以上中债与 20 年以上美债的期限不相同。
      </Note>
      <Note>
        有完整观测的两段中，短券模型与中证货币基金指数的年化分别为
        {data.checks
          .map((v) => v.first + " 至 " + v.last + " 的 " + rate(v.bill.cagr) + " 和 " + rate(v.money.cagr))
          .join("，以及")}
        。缺月未填充。
      </Note>
    </Panel>
  )
}
