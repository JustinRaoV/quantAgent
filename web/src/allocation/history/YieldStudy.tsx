import { useState } from "react"
import { Note, Panel, Plot, Switch, Table } from "./Elements"
import { num, rate, sign, type Report } from "./model"

const terms = ["10 年", "5 年"] as const
const change = (n: number) => (n === 0 ? "不变" : (n > 0 ? "升" : "降") + Math.abs(n))

export function YieldStudy({ d }: { d: Report }) {
  const [term, select] = useState<(typeof terms)[number]>(terms[0])
  const [currency, setFX] = useState(0)
  const [caseIndex, setCase] = useState(0)
  const ten = term === terms[0]
  const o = d.bonds.outlook[ten ? "10" : "5"]
  const chosen = o.scenarios[caseIndex]
  const ready = o.periods.length - 60
  const cnAsLow = o.historyCN.filter((v) => v <= o.cn).length
  const wide = o.spreadSeries.filter((v) => v >= o.spread).length
  const seen = o.spreadSeries.slice(0, ready).filter((v) => v >= o.spread).length
  const low = Math.min(...o.historyCN.slice(0, ready))
  const rmb = (us: number) => 100 * ((1 + us / 100) * (1 + currency / 100) - 1)
  const delta = rmb(chosen.us) - chosen.cn
  return (
    <>
      <Panel
        title="起始利率能说明什么"
        sub={o.periods[0] + " 至 " + o.date + " · 补充检验 · 两国国债到期收益率"}
        actions={<Switch label="起始利率期限" choices={terms} active={term} set={select} />}
      >
        <div className="cy-sidegrid">
          <Plot
            title="月末到期收益率"
            times={o.periods}
            lines={[
              { name: "中债", values: o.historyCN },
              { name: "美债", values: o.historyUS },
            ]}
            compact
            zero
            exportName={term + "国债收益率"}
          />
          <div className="cy-book">
            <h3>{o.date} 的年利率差</h3>
            <strong>{sign(o.spread, 3)} 个百分点</strong>
            <p>
              中债 {rate(o.cn, 3)}，美债 {rate(o.us, 3)}
              。若未来一年两边收益率和期限结构保持平坦不变，美元兑人民币变动{" "}
              <b>{rate(o.scenarios[0].threshold)}</b> 就能抵消利差。
            </p>
            <Note>到期收益率反映买入时的价格。持有一年还要看期末债券的市价和汇率。</Note>
          </div>
        </div>
        <div className="cy-grid3 cy-decision" role="region" aria-label="可比利率起点">
          <div>
            <h3>中债利率不高于期末</h3>
            <p>
              {cnAsLow} / {o.periods.length} 个月末。已有完整五年回报的起点中，中债利率最低为 {rate(low, 3)}。
            </p>
          </div>
          <div>
            <h3>美债利率高出同样多或更多</h3>
            <p>
              {wide} / {o.periods.length} 个月末。第一次达到这个差值的月份为{" "}
              {o.periods[o.spreadSeries.findIndex((x) => x >= o.spread)]}。
            </p>
          </div>
          <div>
            <h3>类似利差且能观察后续五年</h3>
            <p>
              {seen} / {ready}{" "}
              个可检验起点。利差只看同期限美债收益率减中债收益率。对比包含期末，不能从过去的平均回报推算未来。
            </p>
          </div>
        </div>
        <div className="cy-split">
          <h3>一年后，利率和汇率一起变</h3>
          <div className="cy-inline">
            <label className="cy-yield">
              美元兑人民币
              <input
                type="range"
                min="-15"
                max="15"
                step=".25"
                aria-label="美元兑人民币一年变动"
                aria-valuetext={sign(currency) + "%"}
                value={currency}
                onChange={(e) => setFX(+e.target.value)}
              />
              <b>{sign(currency)}%</b>
            </label>
            <button
              className="cy-link"
              onClick={() => {
                setFX(0)
                setCase(0)
              }}
            >
              重置
            </button>
          </div>
        </div>
        <Table
          label="平价债券压力"
          head={["中债 / 美债（基点）", "中债回报", "美债原币", "折人民币", "相差", "打平汇率变动"]}
        >
          {o.scenarios.map((v, i) => (
            <tr key={i} data-accent={i === caseIndex ? "a" : undefined}>
              <th scope="row">
                <button className="cy-link" onClick={() => setCase(i)} aria-pressed={i === caseIndex}>
                  {change(v.cnShift)} / {change(v.usShift)}
                </button>
              </th>
              <td>{rate(v.cn)}</td>
              <td>{rate(v.us)}</td>
              <td>{rate(rmb(v.us))}</td>
              <td>{sign(rmb(v.us) - v.cn)} 点</td>
              <td>{rate(v.threshold)}</td>
            </tr>
          ))}
        </Table>
        <p aria-live="polite">
          中债利率{change(chosen.cnShift)}
          {chosen.cnShift ? " 个基点" : ""}，美债利率{change(chosen.usShift)}
          {chosen.usShift ? " 个基点" : ""}，美元兑人民币变动 {sign(currency)}%。每投 1 万元，折人民币后美债
          {Math.abs(delta) < 0.005
            ? "与中债持平"
            : (delta > 0 ? "多" : "少") + "约 " + num(Math.abs(delta) * 100, 0) + " 元"}
          。
        </p>
        <Note>
          按期初新买入一只平价付息债券、半年付息、票息留作现金、一年后按平坦曲线卖出估算。100 基点等于 1
          个百分点。未扣税费、折溢价、换汇或对冲成本，结果仅说明敏感度，不代表 ETF 预期收益。
        </Note>
      </Panel>
      <Panel
        title="利率较高的一方，后来赚得更多吗"
        sub={
          "以初始 " +
          term +
          " 国债利率分组，从下月起比较" +
          (ten ? "两国 7–10 年" : "约 5 年中债与 3–7 年美债") +
          "含息指数。差值为美债折人民币减中债"
        }
      >
        <Table
          label="起始利差与后续回报"
          head={["买入时", "持有期", "观测首末月", "美债跑赢", "可不重叠", "年化差中位", "最小差", "最大差"]}
        >
          {o.outcomes.map((v, i) => (
            <tr key={i}>
              <th scope="row">{v.higher ? "美债利率高" : "中债更高或相同"}</th>
              <td>{v.months / 12} 年</td>
              <td>{v.n ? v.first + " 至 " + v.last : "—"}</td>
              <td>{v.n ? v.wins + " / " + v.n : "—"}</td>
              <td>{v.disjoint} 段</td>
              {[v.summary?.median, v.summary?.low, v.summary?.high].map((x, j) => (
                <td key={j}>{x == null ? "—" : sign(x) + " 点"}</td>
              ))}
            </tr>
          ))}
        </Table>
        <Note>
          2022
          年以来的利差尚无完整五年结果。表中美债利率更高的五年和十年窗口，各自最多只有一个不重叠区间。不能把这些高度重合的样本当成独立的成功次数。
        </Note>
      </Panel>
    </>
  )
}
