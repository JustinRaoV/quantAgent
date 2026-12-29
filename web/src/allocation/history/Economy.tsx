import { useState } from "react"
import { Heat, Note, Panel, Pick, Switch, Table } from "./Elements"
import { names, rate, sign, type Report } from "./model"

const lenses = {
  CN: "中国增长与通胀",
  US: "美国增长与通胀",
  rates10: "中美利率 · 同为 10 年",
  rates: "中美利率 · 中债期限组",
  fx: "人民币汇率",
  cleanCN: "中国 · 剔除持平和换表季度",
}
const stat = ["平均收益", "中位数", "最差一期", "亏损次数"] as const
const growth: Record<string, string> = {
  upUp: "增长加速 · 通胀上升",
  upFlat: "增长加速 · 通胀未升",
  flatUp: "增长未加速 · 通胀上升",
  flatFlat: "增长未加速 · 通胀未升",
}
const rates: Record<string, string> = {
  upUp: "中美利率均上升",
  upFlat: "中国升 · 美国未升",
  flatUp: "中国未升 · 美国升",
  flatFlat: "中美利率均未升",
}
const monthly: Record<string, string> = {
  both: "纳指和黄金同跌",
  recession: "美国衰退",
  equity: "等权两股指下跌",
  goldDown: "黄金下跌",
  ndxDown: "纳指下跌",
}
const indicators = ["equal", "weather", "split", "permanent", "equalUS", "cn7", "us7", "us7USD"]
const groups = ["组合", "单项资产"] as const
const ret = ["累计收益", "最大回撤"] as const
type Lens = keyof typeof lenses
const quarter = (end: string) => end.slice(0, 4) + " Q" + Number(end.slice(5)) / 3

export function Economy({ d }: { d: Report }) {
  const [view, choose] = useState<Lens>("CN")
  const [method, statistic] = useState<(typeof stat)[number]>(stat[0])
  const [event, metric] = useState<(typeof ret)[number]>(ret[0])
  const [family, set] = useState<(typeof groups)[number]>("组合")
  const [index, see] = useState(8)
  const r = d.regimes,
    q = r.quarters[index]
  const label: Record<string, string> =
    view === "rates" || view === "rates10"
      ? rates
      : view === "fx"
        ? { strong: "人民币贬值", weak: "人民币升值或持平" }
        : growth
  const kind = (m: typeof q) => {
    if (view === "rates10")
      return m.china10 === null ? "" : (m.china10 > 0 ? "up" : "flat") + (m.usa > 0 ? "Up" : "Flat")
    if (view === "rates") return (m.china > 0 ? "up" : "flat") + (m.usa > 0 ? "Up" : "Flat")
    if (view === "fx") return m.currency > 0 ? "strong" : "weak"
    if (view === "cleanCN" && (m.CN.vintageChange || !m.CN.dg || !m.CN.di)) return ""
    return m[view === "US" ? "US" : "CN"].state
  }
  const fields = family === "组合" ? indicators : ["ndx", "div", "gold", "broad", "cn5", "cn7", "us7", "fx"]
  function grid(section: Lens | "months", titles: Record<string, string>) {
    const info = r[section]
    const namesRow = fields.map((k) => names[k])
    const area = section === "months" ? "同月压力" : "季度分组"
    return (
      <Table label={area} head={["情形", section === "months" ? "月数" : "季数", ...namesRow]}>
        {Object.entries(titles).map(([k, title]) => {
          const row = info[k]
          if (!row) return null
          return (
            <tr key={k} data-accent={section !== "months" && kind(q) === k ? "a" : undefined}>
              <th scope="row">{title}</th>
              <td>{row.equal.n}</td>
              {fields.map((code) => {
                const entry = row[code],
                  n = [entry.avg, entry.median, entry.low][stat.indexOf(method)]
                return method === "亏损次数" ? (
                  <td key={code}>
                    {entry.losses} / {entry.n}
                  </td>
                ) : (
                  <Heat key={code} n={n} scale={method === "最差一期" ? 20 : 6}>
                    {rate(n)}
                  </Heat>
                )
              })}
            </tr>
          )
        })}
      </Table>
    )
  }
  return (
    <>
      <div className="cy-controls">
        <Switch choices={groups} label="观察对象" active={family} set={set} />
        <div className="cy-inline">
          <Pick active={view} label="经济分组" options={lenses} set={(k) => choose(k as Lens)} />
          <Pick
            active={method}
            label="分组统计"
            options={Object.fromEntries(stat.map((k) => [k, k]))}
            set={(k) => statistic(k as typeof method)}
          />
        </div>
      </div>
      <Panel
        title={lenses[view]}
        sub={
          (view === "rates10" ? "2006 年二季度" : "2006 年一季度") +
          "至 2026 年三季度 · " +
          r.quarters.filter((t) => kind(t)).length +
          " 个可比季度" +
          " · 单季" +
          method
        }
      >
        {grid(view, label)}
        <Note>
          {view === "rates10"
            ? "两国均按 10 年期国债收益率曲线的季末变化分组。首季缺少上一年末的中国曲线，留空。收益仍为 7 至 10 年期含息指数。"
            : view === "rates"
              ? "中国使用中债国债总指数 7–10 年平均现金流法到期收益率，美国采用 10 年期国债固定期限收益率。比较季末与上季末，单位为基点。"
              : view === "fx"
                ? "美元兑人民币的季末变动为正，表示美元升值、人民币贬值。"
                : "增长看实际 GDP 单季同比，通胀看季末 CPI 同比，两者均与上一季度比较，保留一位小数。未升包括持平。"}{" "}
          分组使用后来公布或修订的资料，只能用于回顾。
        </Note>
      </Panel>
      <Panel title="逐季查看" sub="选择一个季度，核对宏观环境和当季收益">
        <div className="cy-calendar" role="group" aria-label="选择季度">
          {Array.from({ length: 21 }, (_, i) => (
            <div key={i}>
              <b>{String(2006 + i).slice(2)}</b>
              {r.quarters.slice(i * 4, i * 4 + 4).map((m, j) => {
                const k = kind(m)
                return (
                  <button
                    key={j}
                    className={"cy-state-" + k}
                    aria-pressed={index === i * 4 + j}
                    title={quarter(m.end) + " " + (label[k] ?? "已剔除")}
                    aria-label={j + 1 + " 季度 · " + quarter(m.end) + " " + (label[k] ?? "已剔除")}
                    onClick={() => see(i * 4 + j)}
                  >
                    {j + 1}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
        <div className="cy-key">
          {Object.entries(label).map(([k, x]) => (
            <span key={k}>
              <i className={"cy-state-" + k} />
              {x}
            </span>
          ))}
        </div>
        <div className="cy-quarter">
          <b>
            {quarter(q.end)} · {label[kind(q)] ?? "此季度未计入统计"}
          </b>
          <p>
            {(["CN", "US"] as const).map((k) => (
              <span key={k}>
                {k === "CN" ? "中国" : "美国"}实际 GDP 同比 {rate(q[k].growth, 1)}（{sign(q[k].dg, 1)}{" "}
                点），CPI 同比 {rate(q[k].inflation, 1)}（{sign(q[k].di, 1)} 点）
              </span>
            ))}
          </p>
          <p>
            {view === "rates10"
              ? q.china10 === null
                ? "中债 10 年期缺少上季末观测"
                : "中债 10 年期变动 " + sign(q.china10, 1) + " bp"
              : "中债 7 至 10 年期变动 " + sign(q.china, 1) + " bp"}
            ，美债 10 年期 {sign(q.usa, 1)} bp。美元兑人民币变动 {sign(q.currency)}%。
          </p>
        </div>
        <Table label="单季回报" head={fields.map((k) => names[k])}>
          <tr>
            {fields.map((k) => (
              <Heat key={k} n={r.returns[k][index]}>
                {rate(r.returns[k][index])}
              </Heat>
            ))}
          </tr>
        </Table>
      </Panel>
      <Panel title="同一个月遇到逆风" sub={"从 251 个月中筛选 · 单月" + method}>
        {grid("months", monthly)}
        <Note>
          美国衰退采用 NBER 事后划分。两股指为人民币计价纳指与红利低波，等权相加。不同条件可能选中同一个月。
        </Note>
      </Panel>
      <Panel
        title="历史压力与反弹"
        sub="每段从头投入，日期有重叠。回撤按该段内部月末高点计算。"
        actions={<Switch label="事件指标" choices={ret} active={event} set={metric} />}
      >
        <Table label="历史事件" head={["阶段", "月份", ...fields.map((k) => names[k])]}>
          {Object.values(d.events)
            .sort((a, b) => a.first.localeCompare(b.first))
            .map((w) => (
              <tr key={w.label}>
                <th scope="row">{w.label}</th>
                <td>
                  {w.first} 至 {w.last}
                </td>
                {fields.map((k) => {
                  const n = w.rows[k][event === ret[0] ? "total" : "drawdown"]
                  return (
                    <Heat key={k} n={n} scale={35}>
                      {rate(n)}
                    </Heat>
                  )
                })}
              </tr>
            ))}
        </Table>
      </Panel>
    </>
  )
}
