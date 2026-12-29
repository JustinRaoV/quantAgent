import { useState } from "react"
import { Note, Panel, Pick, Switch, Table } from "./Elements"
import { names, num, rate, sign, type Metrics, type Report } from "./model"

const cells: Record<string, string> = {
  every1: "按月恢复目标",
  goldFlat: "仅黄金长期零涨幅",
  techFlat: "仅纳指长期零涨幅",
  bothFlat: "两者长期零涨幅",
  noTech: "纳指换现金",
  noGold: "黄金换现金",
  broad: "红利低波换沪深 300",
  divWide: "红利低波换中证红利",
  spot: "黄金换月末现货",
  noFX: "美债去掉汇率变化",
  fee1: "计入参考成本",
  fee2: "参考成本翻倍",
}
const other: Record<string, string> = {
  sseBonds: "上证 5 年全价和 10 年国债",
  large: "红利低波换上证 180 全收益",
  sge: "黄金改为上金所 Au99.99",
  point: "换成 5 年和 10 年期中债指数",
  money: "现金换中证货币基金指数",
  issuer: "国际金价及美债换在美基金回报",
}
const scenarios: Record<string, string> = {
  fee: "历史路径，计入成本",
  yields: "仅调整中美债的长期回报",
  flat: "仅将纳指和黄金长期涨幅设为零",
  broad: "两者零涨幅，红利低波换沪深 300",
  stable: "再调整债券，汇率长期不变",
  weak: "再调整债券，美元年贬 3%",
  strong: "再调整债券，美元年升 3%",
}
const periods = ["共同区间", "2021 年前", "2021 年以来"] as const
const ranges = ["common", "early", "seen"]
const alt = [
  "equal",
  "equalCN",
  "equalUS",
  "us5",
  "weather",
  "weatherUS",
  "allUS",
  "goodsCN",
  "goodsUS",
  "ultra",
  "permanent",
  "permanentLong",
  "split",
  "splitShortCN",
  "splitLongCN",
  "splitLong",
]
const range = (v: Metrics[], k: "drawdown" | "cagr") => {
  const data = v.map((row) => row[k])
  return rate(Math.min(...data)) + " 至 " + rate(Math.max(...data))
}
export function Stress({ d, initial }: { d: Report; initial: string }) {
  const { standard, matched, phases, extended, plans } = d.sensitivity
  const [key, show] = useState(standard[initial] ? initial : "equal")
  const [period, use] = useState<(typeof periods)[number]>(periods[0])
  const sub = extended[ranges[periods.indexOf(period)]]
  const test = standard[key]
  const joint = d.sensitivity.combined
  const scenario = joint.rows[key]
  const fx = Object.hasOwn(d.plans[key], "us7")
  return (
    <>
      <div className="cy-controls">
        <Pick
          label="压力测试方案"
          options={Object.fromEntries(d.order.filter((k) => standard[k]).map((k) => [k, d.names[k]]))}
          active={key}
          set={show}
        />
        <small>完整区间 · 保留不利结果，不按收益重选</small>
      </div>
      <Panel title="如果纳指和黄金不再大涨" sub="逐项改变假设，比较 2006-01 至 2026-11 整段表现">
        <Table label="投资假设敏感性" head={["假设", "年化", "与原方案差", "最大月末回撤", "年化波动"]}>
          {Object.entries(cells)
            .filter(([k]) => test[k])
            .map(([k, label]) => {
              const v = test[k]
              return (
                <tr key={k} data-accent={k === "every1" ? "a" : k === "bothFlat" ? "b" : undefined}>
                  <th scope="row">{label}</th>
                  <td>{rate(v.cagr)}</td>
                  <td>{k === "every1" ? "—" : sign(v.cagr - test.every1.cagr) + " 点"}</td>
                  <td>{rate(v.drawdown)}</td>
                  <td>{rate(v.vol)}</td>
                </tr>
              )
            })}
        </Table>
        <Note>
          零涨幅假设从每月人民币对数收益中减去全期均值，保留波动顺序。此项使用事后信息，只能解释对趋势的依赖。参考成本为非现金仓位每年
          0.4%，加每笔买卖金额的 0.04%，不含最低佣金与税费。
        </Note>
      </Panel>
      <Panel title="几件不利的事一起发生" sub="追加压力测试 · 每行均按参考成本计算，沿用历史波动和实际 CPI">
        <Table
          label="叠加压力"
          head={["条件", "名义年化", "实际年化", "名义回撤", "最差实际 5 年年化", "购买力缩水"]}
        >
          {Object.entries(scenarios)
            .filter(([k]) => fx || !["weak", "strong"].includes(k))
            .map(([k, title]) => {
              const v = scenario[k]
              return (
                <tr key={k} data-accent={k === "stable" ? "b" : undefined}>
                  <th scope="row">{fx || k !== "stable" ? title : "再将中债的回报调低"}</th>
                  <td>{rate(v.cagr)}</td>
                  <td>{rate(v.real)}</td>
                  <td>{rate(v.drawdown)}</td>
                  <td>{rate(v.realMin)}</td>
                  <td>{v.realLoss} / 192</td>
                </tr>
              )
            })}
        </Table>
        <Note>
          将债券月度对数回报整体平移，让全期年化与 2026-11-30 对应国债的起始收益率一致。约 5 年和 7–10
          年中债分别用 {rate(joint.rates.cn5, 3)}、{rate(joint.rates.cn7, 3)}，美债美元回报用{" "}
          {rate(joint.rates.us7USD)}。仅调整债券时保留原汇率。最后{fx ? "三行" : "一行"}
          把纳指与黄金的人民币长期涨幅设为零、红利低波换成沪深 300，再调整债券。
          {fx ? "汇率情景只作用于美债。" : ""}{" "}
          不涉及的资产不变。右栏按五年期末实际购买力判断，窗口重叠。这些是反事实试算，不能作为预测。
        </Note>
      </Panel>
      <Panel title="同一周期换个调仓月" sub="初始权重不变，遍历所有起始月份，列出各自范围">
        <Table
          label="月份选择影响"
          head={["调仓周期", "起始月数", "1 月对齐年化", "全部年化区间", "全部最大回撤区间"]}
        >
          {[
            [3, "每季度"],
            [6, "每半年"],
            [12, "每年"],
          ].map(([n, label]) => {
            const v = phases[key][String(n)]
            return (
              <tr key={n}>
                <th scope="row">{label}</th>
                <td>{v.length}</td>
                <td>{rate(v[0].cagr)}</td>
                <td>{range(v, "cagr")}</td>
                <td>{range(v, "drawdown")}</td>
              </tr>
            )
          })}
        </Table>
        <Note>
          所有方案在 2005 年 12 月末按目标建仓，每轮调回指定月份月初的权重。区间展示不同日历安排的实际差异。
        </Note>
      </Panel>
      <Panel title="更换数据代理" sub="在两种来源都有完整数据的月份重新比较">
        <Table label="替换对照" head={["变更", "起始月", "原年化", "变更后年化", "原回撤", "变更后回撤"]}>
          {Object.entries(matched)
            .filter(([, w]) => w.rows[key])
            .map(([k, w]) => {
              const { before, after } = w.rows[key]
              return (
                <tr key={k}>
                  <th scope="row">{other[k]}</th>
                  <td>{w.first}</td>
                  <td>{rate(before.cagr)}</td>
                  <td>{rate(after.cagr)}</td>
                  <td>{rate(before.drawdown)}</td>
                  <td>{rate(after.drawdown)}</td>
                </tr>
              )
            })}
        </Table>
        <Note>
          中证货币基金指数在本次下载中存在缺月，因此只从 2017 年 4 月开始检验。所有比较截至 2026 年 11 月。
        </Note>
      </Panel>
      <Panel
        title="完整美债、商品和现金替代"
        sub={sub.first + " 至 " + sub.last + " · 单独对照，含商品方案采用 7.5% 黄金和 7.5% S&P GSCI 总回报"}
        actions={<Switch choices={periods} active={period} set={use} label="补充方案区间" />}
      >
        <Table label="延伸资产对照" head={["方案", "年化", "最大回撤", "年化波动", "目标占比"]}>
          {alt.map((k) => {
            const x = sub.rows[k]
            const w = d.plans[k] ?? plans[k][1]
            return (
              <tr key={k}>
                <th scope="row">{d.names[k] ?? plans[k][0]}</th>
                <td>{rate(x.cagr)}</td>
                <td>{rate(x.drawdown)}</td>
                <td>{rate(x.vol)}</td>
                <td className="cy-long">
                  {Object.entries(w)
                    .map(([asset, weight]) => (names[asset] ?? d.assets[asset]) + " " + weight + "%")
                    .join(" · ")}
                </td>
              </tr>
            )
          })}
        </Table>
        <Note>
          美元资产均折为人民币。3–7 年美债最早从 2007 年 2
          月有完整月回报。长期国债、超长国债与现金替代的利率敏感度不同。
        </Note>
      </Panel>
      <Panel title="收益差有多可靠" sub="八组预设配对，全部展示 · 各栏为 95% 联合区间，单位为百分点">
        <Table
          label="区块重采样"
          head={["候选减参照", "均值差 × 12", "6 个月区块", "12 个月区块", "24 个月区块"]}
        >
          {d.tests.map((row) => (
            <tr key={row.candidate + row.control}>
              <th scope="row">
                {names[row.candidate]} − {names[row.control]}
              </th>
              <td>{sign(row.difference)}</td>
              {row.bands.map((z) => (
                <td key={z.block}>
                  {num(z.low)} 至 {num(z.high)}
                </td>
              ))}
            </tr>
          ))}
        </Table>
        <Note>
          对配对月收益差的算术均值乘 12，区别于复合年化。每个区块长度用相同抽样位置对八组做 8,192
          次循环区块抽样，以最大标准化绝对差校正。区间跨零表示方向不确定。回算、资产选择和反复看历史的偏差仍然存在。
        </Note>
      </Panel>
    </>
  )
}
