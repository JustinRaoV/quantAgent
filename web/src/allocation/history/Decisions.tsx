import { useState } from "react"
import { ArrowRight } from "lucide-react"
import { Note, Panel, RowButton, Table } from "./Elements"
import { money, names, rate, type Page, type Report } from "./model"

const plans = ["equal", "eq40", "weather", "split", "permanent", "equalUS"]
const why: Record<string, string> = {
  equal: "纳指和黄金回落时，两份风险可能同时出现。过去还有很大一部分跌幅来自红利低波。",
  eq40: "两个股票仓位各减 5 个百分点，补到 5 年国债。历史跌幅比四等份小，仍要考虑较大的本金波动。",
  weather: "债券合计 55%，更依赖国内利率。债券收益下行或黄金转弱时，长期回报可能低得多。",
  split: "保留 25% 现金，便于有支出需求时调度。这里按零息估算，会损失一部分购买力。",
  permanent: "境内永久组合只有沪深 300 一项股票来源。较长的权益低迷期仍可造成购买力下降。",
  equalUS: "按汇率折算美债，纳指与国际金价也用美元计价。该美债仓位没有接入境内 ETF 成交模拟。",
}

export function Decisions({
  d,
  go,
  change,
  simple,
}: {
  d: Report
  go: (k: Page) => void
  simple: boolean
  change: (a: string, b: string) => void
}) {
  const [budget, limit] = useState(20000)
  const [focus, see] = useState("weather")
  const all = d.windows.all.rows
  const fig = d.sensitivity.combined.rows
  const row = fig[focus]
  const original = d.validation.windows.joint.rows.equal.book.terminal
  const cost = (drop: number) => (-d.capital * drop) / 100
  const compare = () => {
    change(focus, focus === "equal" ? "weather" : "equal")
    document.querySelector(".cy-page:not([hidden]) .cy-controls")?.scrollIntoView({ block: "start" })
  }
  return (
    <Panel title="高点有 10 万，最多能接受跌多少" sub="固定比较完整样本和附加压力，不随上方日期切换">
      <div className="cy-split">
        <label className="cy-yield">
          可承受的账面损失
          <input
            type="range"
            aria-label="可承受的账面损失"
            aria-valuetext={money(budget)}
            value={budget}
            min={0}
            max={50000}
            step={1000}
            onChange={(e) => limit(+e.target.value)}
          />
          <b>{money(budget)}</b>
        </label>
        <small>这是便于比较的示例，在本页调整，不会写入你的偏好。</small>
      </div>
      <Table
        label="持有风险对照"
        head={[
          "研究方案",
          "历史跌幅折合",
          "压力跌幅折合",
          "与设定金额比较",
          "历史最长未回本",
          "压力实际年化",
        ]}
      >
        {plans.map((k) => {
          const v = all[k],
            base = cost(v.drawdown),
            shock = cost(fig[k].stable.drawdown)
          return (
            <tr key={k} data-accent={focus === k ? "a" : undefined}>
              <th scope="row">
                <RowButton name={names[k]} go={() => see(k)} />
              </th>
              <td>{money(base)}</td>
              <td>{money(shock)}</td>
              <td>{base > budget ? "历史已超过" : shock > budget ? "压力下超过" : "两种情形内未超"}</td>
              <td>{v.underwater} 个月</td>
              <td>{rate(fig[k].stable.real)}</td>
            </tr>
          )
        })}
      </Table>
      <div className="cy-split">
        <p>
          <b>{names[focus]}　</b>
          {why[focus]}
        </p>
        <button className="cy-link" onClick={compare}>
          放到上方对比 <ArrowRight />
        </button>
      </div>
      <Note>
        把月末最大回撤按高点 10 万元折算。压力下，纳指与黄金的人民币长期涨幅归零，以沪深 300
        替换红利低波，债券回报调至 2026 年 11
        月末对应国债起始利率，美债的汇率长期变动归零，计入参考成本。调整后{names[focus]}最差五年实际年化为{" "}
        {rate(row.stable.realMin)}。真实跌幅可能更深。
      </Note>
      <div className="cy-grid3 cy-decision">
        <div>
          <h3>长期支出用人民币</h3>
          <p>
            优先比较简化全天候和权益 40%。历史上前者跌幅较小，后者保留了更多股票。应急和近期支出另留现金。
          </p>
          {!simple && (
            <button className="cy-link" onClick={() => go("稳健性")}>
              查看压力条件 <ArrowRight />
            </button>
          )}
        </div>
        <div>
          <h3>美债何时有用</h3>
          <p>
            2020 年一季度美债折人民币涨了 {rate(d.events.covid.rows.us7.total)}，2022 年却跌了{" "}
            {rate(-d.events.tight.rows.us7.total)}。有美元开支或希望分散利率风险时，先看中美各半。
          </p>
          <button className="cy-link" onClick={() => go("中债与美债")}>
            对比同期限债券 <ArrowRight />
          </button>
        </div>
        <div>
          <h3>实际买入前核对价差</h3>
          <p>
            2019 年 2 月起的四等份模拟中，只将期末 513100 换成同日净值估算，组合就会少 {money(original.gap)}
            。日常检查需关注实时估值和停牌。
          </p>
          <button className="cy-link" onClick={() => go("基金实测")}>
            核对基金市价 <ArrowRight />
          </button>
        </div>
      </div>
    </Panel>
  )
}
