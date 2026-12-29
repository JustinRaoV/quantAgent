import { useState } from "react"
import { Note, Panel, Pick, Plot, Switch, Table } from "./Elements"
import { money, names, rate, type Report } from "./model"

const plans = ["equal", "weather", "eq40", "split", "permanent", "balanced"]
const views = ["到期金额", "期间最低", "实际购买力"] as const
const spans = { "12": "持有一年", "36": "持有三年", "60": "持有五年" }
export function ActualHold({
  d,
  selected,
  set,
}: {
  d: Report
  selected: string
  set: (name: string) => void
}) {
  const [h, choose] = useState("12")
  const [view, see] = useState<(typeof views)[number]>(views[0])
  const field = view === views[0] ? "final" : view === views[1] ? "floor" : "real"
  const group = d.validation.starts
  const now = group[selected][h]
  const keys = [selected, selected === "equal" ? "weather" : "equal"]
  return (
    <Panel
      title="换个月投入 10 万"
      sub="已经上市的 ETF · 每次从现金开始 · 横轴为起投月"
      actions={
        <div className="cy-inline">
          <Pick label="模拟建仓时长" active={h} set={choose} options={spans} />
          <Switch label="模拟建仓指标" active={view} set={see} choices={views} />
        </div>
      }
    >
      <Plot
        title={"起投月对应的" + view}
        times={now.map((z) => z.first)}
        format={money}
        compact
        lines={keys.map((k) => ({ name: names[k], values: group[k][h].map((z) => z[field]) }))}
        exportName={"真实行情独立建仓_" + h + "个月_" + view}
      />
      <Table
        label="独立起投"
        head={[
          "月调配置",
          "最差到期",
          "到期最差起投月",
          "最差年化",
          "期间最低",
          "最深回撤",
          "到期亏损",
          "购买力缩水",
        ]}
      >
        {plans.map((k) => {
          const z = group[k][h],
            low = z.reduce((a, b) => (b.final < a.final ? b : a))
          return (
            <tr key={k} data-accent={keys[0] === k ? "a" : keys[1] === k ? "b" : undefined}>
              <th scope="row">
                <button className="cy-link" onClick={() => set(k)}>
                  {names[k]}
                </button>
              </th>
              <td>{money(low.final)}</td>
              <td>{low.first}</td>
              <td>{rate(low.cagr)}</td>
              <td>{money(Math.min(...z.map((v) => v.floor)))}</td>
              <td>{rate(Math.min(...z.map((v) => v.drawdown)))}</td>
              <td>
                {z.filter((v) => v.final < d.capital).length} / {z.length}
              </td>
              <td>
                {z.filter((v) => v.real < d.capital).length} / {z.length}
              </td>
            </tr>
          )
        })}
      </Table>
      <Note>
        {now[0].first} 至 {now.at(-1)!.first} 共 {now.length} 个起投月，只能分成{" "}
        {Math.floor((now.length + Number(h) - 1) / Number(h))}{" "}
        段不重叠持有期。期间最低为整个期间内的最小日末资产与本金中的较低值。最深回撤从各模拟账户内的高点起算，可能来自另一个月开始的账户。实际购买力按各自投入前月末的物价计。没有用后续行情选起投时间。
      </Note>
    </Panel>
  )
}
