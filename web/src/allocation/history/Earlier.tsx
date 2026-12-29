import { AnnualStudy } from "./AnnualStudy"
import { useState } from "react"
import { Composition, Note, Panel, Pick, Plot, Switch, Table } from "./Elements"
import { names, num, rate, shift, sign, track, type Report } from "./model"

const eras = {
  tech: "1999–2005 · 纳指泡沫",
  early: "1994 起 · 中美价格指数",
  whole: "2002 起 · 含股息与中美债",
  domestic: "2002 起 · 中国国债",
  growth: "1986 起 · 纳指与美股",
  long: "1968 起 · 美元资产",
  post: "1972 起 · 美元资产",
  spot: "1980 起 · 美元资产",
}
const views = ["回撤", "累计收益"] as const
const detail: Record<string, string> = {
  early:
    "1994 年 1 月汇率并轨后起算。纳指 100 和上证综指均取价格指数，未含股息。美元金价、美债估算收益和纳指按月折人民币。",
  tech: "纳指 100 使用全收益指数，上证综指使用价格指数。黄金取美元现货月末价，5 年和 10 年美债按当期收益率估算，美元资产不对冲汇率。",
  whole:
    "2002 年 8 月起使用上证 180 全收益替代红利低波，纳指同样含股息，黄金取美元现货折人民币。对照债券时仅更换 7–10 年国债。",
  domestic:
    "中债国债总财富指数自 2002 年起可用。用上证综指价格替代红利低波，纳指 100 含股息。黄金和纳指折人民币。",
  growth:
    "从 1986 年 2 月起，权益仓各半投入纳指 100 价格指数和美国全市场含股息指数，两者成份有重叠。纳指这一半缺少分红，全期保持同一口径。",
  long: "从 1968 年 5 月起检验美国经济周期。早期黄金采用第三方历史回报代理，1980 年起采用美元现货。早期存在金本位与个人持金限制。",
  post: "从 1972 年开始，剔除美元停止兑金之前的阶段。1970 年代黄金来自第三方历史回报代理，1980 年起采用美元现货。",
  spot: "全部月份使用美元黄金现货月末价，避开 1970 年代的黄金快速重估。美国广泛股票和短期国库券来自 Kenneth French 数据库。",
}
const compare = ["equal", "weather", "split"]
export function Earlier({ d }: { d: Report }) {
  const [era, pick] = useState("tech")
  const [view, metric] = useState<(typeof views)[number]>("回撤")
  const r = d.prior
  const trackEra = era === "annual" ? "long" : era
  const data =
    trackEra === "early" || trackEra === "tech" || trackEra === "domestic" || trackEra === "whole"
      ? r[trackEra]
      : r.usd[trackEra]
  const options = r.annual ? { ...eras, annual: "1928 起 · 美元年度对照" } : eras
  const selector = <Pick active={era} options={options} label="历史代理区间" set={pick} />
  if (era === "annual" && r.annual) return <AnnualStudy selector={selector} study={r.annual} />
  const us = data.currency === "USD"
  const labels: Record<string, string> = {
    equalUS: "四等份代理 · 美债",
    equalCN: "四等份代理 · 7–10 年中债",
    equalMix: "四等份代理 · 中美各半",
    weatherUS: "简化全天候代理 · 换美债",
    splitUS: "永久组合代理 · 美债",
    eq40: "权益 40% 代理",
    equal: us ? "美股 50% 组合" : "四等份代理",
    weather: "简化全天候代理",
    split: "永久组合代理",
    balanced: "美国股债 60/40",
    ...namesForAssets,
  }
  const growth = era === "growth"
  const times = Array.from({ length: data.months + 1 }, (_, i) => shift(data.first, i - 1))
  const lines = compare.map((k) => {
    const x = track(data.paths[k], 100)
    return { name: labels[k], values: view === "回撤" ? x.loss : x.balance.map((n) => n - 100) }
  })
  return (
    <>
      <div className="cy-controls">
        {selector}
        <Switch choices={views} active={view} set={metric} label="早期图表指标" />
      </div>
      <Panel
        className="cy-history"
        title={us ? "美国投资环境 · 全部用美元" : "早期压力测试 · 折算人民币"}
        sub={data.first + " 至 " + data.last + " · " + data.months + " 个月 · 代理资产独立试算"}
      >
        <p>
          {detail[era]}
          {us && "永久组合的现金使用美国短期国库券。"} 这段数据与主样本分开，不能接成一条可交易的净值。
        </p>
        <Plot title={view} lines={lines} zero times={times} exportName={"历史参照_" + era + "_" + view} />
        <div className="cy-grid3">
          {compare.map((k) => (
            <div key={k}>
              <h3>{labels[k]}</h3>
              <Composition w={data.plans[k]} d={d} title={labels[k]} />
            </div>
          ))}
        </div>
        <Note>
          {us
            ? (growth ? "" : "股票为美国全市场含息回报。") + "黄金和美债均以美元计，无人民币汇率。"
            : era === "whole"
              ? "上证 180 的行业、风格和选样与红利低波不同。这一扩展单独列出。"
              : "上证综指没有股息，和红利低波暴露不同。"}
          {era !== "domestic" &&
            era !== "whole" &&
            "美债是按上月平价票息、本月同期限收益率重估的模型，忽略非平坦曲线和精确滚降。"}{" "}
          所有配置每月等比例调回目标。
        </Note>
      </Panel>
      <Panel title="这些时期发生了什么" sub="各时段独立计算累计回报，不同事件可能重叠">
        <Table
          label="早期事件"
          head={[
            "情形",
            "时间范围",
            ...compare.map((k) => labels[k]),
            us && !growth ? "美国股票" : "纳指 100",
            "黄金",
          ]}
        >
          {data.events.map((event) => (
            <tr key={event.key}>
              <th scope="row">{event.label}</th>
              <td>
                {event.first} 至 {event.last}
              </td>
              {[
                ...compare,
                growth ? "ndxPrice" : us ? "stocks" : era === "early" ? "ndxP" : "ndx",
                us ? "metalUSD" : "goldSpot",
              ].map((k) => (
                <td key={k}>{rate(event.rows[k].total)}</td>
              ))}
            </tr>
          ))}
        </Table>
        <Table
          label="早期项目总览"
          head={["完整区间", "年化", "最大月末回撤", "年化波动", "峰值", "低点", "收复前高"]}
        >
          {[...compare, ...Object.keys(data.table).filter((k) => !compare.includes(k))].map((k) => {
            const row = data.table[k]
            return (
              <tr key={k}>
                <th scope="row">{labels[k] ?? names[k]}</th>
                <td>{rate(row.cagr)}</td>
                <td>{rate(row.drawdown)}</td>
                <td>{rate(row.vol)}</td>
                {row.drawdown === 0 ? (
                  <td colSpan={3}>无回撤</td>
                ) : (
                  <>
                    <td>{row.peak}</td>
                    <td>{row.trough}</td>
                    <td>{row.recovered ?? "未收复"}</td>
                  </>
                )}
              </tr>
            )
          })}
        </Table>
      </Panel>
      {r.annual && (
        <Panel title="再往前，年度数据能看到什么" sub="1928–2024 · 美国 · 年度再平衡">
          <p>
            用独立的年度资料对比大萧条、战后通胀、利率上行和股债同时下跌的阶段。比较名义金额之外，也看一笔钱最终能买到多少。
          </p>
          <div>
            <button
              className="cy-link"
              onClick={() => {
                pick("annual")
                window.scrollTo(0, 0)
              }}
            >
              查看 97 年的年度对照
            </button>
          </div>
        </Panel>
      )}
      <Panel title="代理与可观察数据的差距" sub="在同时有两套数据的时期复核 · 差值为前者减后者">
        <Table
          label="代理交叉检查"
          head={["代理对参照", "起止", "相关系数", "年化差", "跟踪误差", "最大单月差"]}
        >
          {r.checks.map((z) => (
            <tr key={z.test}>
              <th scope="row">
                {names[z.test]} 对 {names[z.ref] ?? d.assets[z.ref]}
              </th>
              <td>
                {z.first} 至 {z.last}
              </td>
              <td>{num(z.corr, 3)}</td>
              <td>{sign(z.gap)} 点</td>
              <td>{rate(z.tracking)}</td>
              <td>{rate(z.worst)}</td>
            </tr>
          ))}
        </Table>
        <Note>
          相关高仍会有长期偏差。表中金价回报代理仅用于 1980 年前。早期金价来源在 1969、1970 年存在明显差异，以
          1972 年起的对照复核。美国资产延伸试算未纳入主样本的配对检验。
        </Note>
      </Panel>
    </>
  )
}
const namesForAssets: Record<string, string> = {
  ndx: "纳指全收益",
  ndxP: "纳指价格",
  shanghai: "上证综指价格",
  stocks: "美国全市场",
  goldSpot: "国际黄金折人民币",
}
