import { Permanent } from "./Permanent"
import { YieldStudy } from "./YieldStudy"
import { useState } from "react"
import { Note, Panel, Plot, RowButton, SpanPick, Switch, Table } from "./Elements"
import { num, rate, selected, sign, track, type Report } from "./model"

const groups = ["只看债券", "四等份", "简化全天候", "双市场永久"] as const
const routes = [
  ["cn7", "us7", "us7USD"],
  ["equalCN", "equalUS", "equalMix"],
  ["weather", "weatherUS", "weatherMix"],
  ["split", "splitUS", "splitMix"],
]
const views = ["资产", "回撤"] as const
const labels = ["1–3 年对 1–3 年", "约 5 年对 3–7 年", "7–10 年对 7–10 年", "10 年以上对 20 年以上"]
const windows = ["all", "early", "backfill", "live", "seen", "post", "noBoom"]

export function Bonds({ d }: { d: Report }) {
  const [span, choose] = useState("all")
  const [family, group] = useState<(typeof groups)[number]>(groups[0])
  const [metric, set] = useState<(typeof views)[number]>(views[0])
  const n = groups.indexOf(family)
  const codes = routes[n]
  const { labels: dates, returns, range } = selected(d, span)
  const row = d.bonds.segments[span]
  const titles = n ? ["中债", "美债折人民币", "中美各半"] : ["中债", "美债折人民币", "美债原币"]
  const rows = range.rows
  const gap = rows[codes[1]].cagr - rows[codes[0]].cagr
  const update = (k: string) => {
    choose(k)
    window.scrollTo(0, 0)
  }
  return (
    <>
      <div className="cy-controls">
        <Switch label="债券放在哪种配置" choices={groups} active={family} set={group} />
        <SpanPick span={span} set={choose} d={d} />
      </div>
      <div className="cy-sidegrid">
        <Panel
          title={n ? family + "里换掉 " + (n === 2 ? 40 : 25) + "% 的国债" : "同期限的两国国债"}
          sub={range.first + " 至 " + range.last + " · 7–10 年含息回报"}
          actions={<Switch label="债券图" choices={views} active={metric} set={set} />}
        >
          <Plot
            title={metric === "回撤" ? "债券回撤" : "起始值 100 的增长"}
            times={dates}
            zero={metric === "回撤"}
            lines={codes.map((k, i) => {
              const x = track(returns(k), 100)
              return { name: titles[i], values: metric === "回撤" ? x.loss : x.balance }
            })}
            format={metric === "回撤" ? rate : point}
            exportName={"中美国债_" + family}
          />
          <Table label="同期限对照" head={["7–10 年债券", "年化", "最大回撤", "年化波动", "累计"]}>
            {codes.map((key, i) => (
              <tr key={key} data-accent={i === 0 ? "a" : i === 1 ? "b" : undefined}>
                <th scope="row">{titles[i]}</th>
                <td>
                  <b>{rate(rows[key].cagr)}</b>
                </td>
                <td>{rate(rows[key].drawdown)}</td>
                <td>{rate(rows[key].vol)}</td>
                <td>{rate(rows[key].total)}</td>
              </tr>
            ))}
          </Table>
          <Note>
            {n
              ? "除这部分国债以外，资产与调仓节奏相同。"
              : "各自以 100 为起点。美元原币序列只展示债券本身，不含汇率对冲成本。"}
            {n === 2 ? "另有 15% 约 5 年中债未变。" : ""}美债折人民币后比中债方案年化{gap < 0 ? "低" : "高"}{" "}
            {num(Math.abs(gap))} 个百分点。
          </Note>
        </Panel>
        <Panel title="汇率带来了什么" sub="仅考察 7–10 年美债本身 · 年化" className="cy-fx">
          <dl>
            {[
              ["美元债券回报", row.dollar.cagr],
              ["美元兑人民币", row.fx.cagr],
              ["折人民币后", row.rmb.cagr],
              ["同期中债", row.cn.cagr],
            ].map(([title, v], i) => (
              <div key={title}>
                <dt>{title}</dt>
                <dd>{sign(Number(v))}%</dd>
                <dd className="cy-ratebar" aria-hidden>
                  <i
                    style={{
                      width:
                        (Math.abs(Number(v)) * 40) /
                          Math.max(
                            1,
                            Math.abs(row.fx.cagr),
                            Math.abs(row.cn.cagr),
                            Math.abs(row.dollar.cagr),
                            Math.abs(row.rmb.cagr),
                          ) +
                        "%",
                      left: Number(v) < 0 ? undefined : "50%",
                      right: Number(v) < 0 ? "50%" : undefined,
                      background: i === 3 ? "var(--line)" : i === 2 ? "var(--cy-teal)" : "var(--bench-line)",
                    }}
                  />
                </dd>
              </div>
            ))}
          </dl>
          <p>
            按这段历史的债券收益，美元兑人民币年化变动为 <b>{sign(row.breakeven)}%</b> 时，两边刚好打平。
          </p>
          <Note>人民币回报等于美元资产与汇率两个增长倍数的乘积减一。打平点是事后换算，不能预测汇率。</Note>
        </Panel>
      </div>
      <Panel
        title="同一笔钱，换一个年代"
        sub="债券单独持有 · 下列收益均为年化。末两列是未对冲美债折人民币后跑赢中债的起投月数"
      >
        <Table
          label="国债分期"
          head={["起止月份", "中债", "美元原币", "汇率", "折人民币", "年化差", "5 年跑赢", "10 年跑赢"]}
        >
          {windows.map((k) => {
            const x = d.bonds.segments[k],
              v = x.rmb.cagr - x.cn.cagr
            return (
              <tr key={k} data-accent={span === k ? "a" : undefined}>
                <th scope="row">
                  <RowButton name={x.first + " 至 " + x.last} go={() => update(k)} />
                </th>
                <td>{rate(x.cn.cagr)}</td>
                <td>{rate(x.dollar.cagr)}</td>
                <td>{rate(x.fx.cagr)}</td>
                <td>{rate(x.rmb.cagr)}</td>
                <td>{sign(v)} 点</td>
                {[x.five, x.ten].map((h, i) => (
                  <td key={i}>{h ? h.wins + " / " + h.n : "—"}</td>
                ))}
              </tr>
            )
          })}
        </Table>
        <Note>各起投月大量重叠，次数不能当作胜率预测。美债原币和折人民币年化之间的差还包括乘积项。</Note>
      </Panel>
      <Permanent d={d} />
      <YieldStudy d={d} />
      <Panel
        title="期限换了，风险也变了"
        sub="相同观察期 · 2007-02 至 2026-11 · 各期限均为历史财富或回报指数"
      >
        <Table
          label="债券期限比较"
          head={[
            "中债对美债",
            "中债年化",
            "美债原币年化",
            "美债人民币年化",
            "中债回撤",
            "美债人民币回撤",
            "相关系数",
          ]}
        >
          {["short", "mid", "matched", "loose"].map((k, i) => {
            const x = d.bonds.matched[k]
            return (
              <tr key={k}>
                <th scope="row">{labels[i]}</th>
                <td>{rate(x.cn.cagr)}</td>
                <td>{rate(x.dollar.cagr)}</td>
                <td>{rate(x.rmb.cagr)}</td>
                <td>{rate(x.cn.drawdown)}</td>
                <td>{rate(x.rmb.drawdown)}</td>
                <td>{num(x.correlation)}</td>
              </tr>
            )
          })}
        </Table>
        <p>
          从 {d.bonds.extra.longest.first} 起，7–10 年中债年化 {rate(d.bonds.extra.longest.cn.cagr)}
          ，美债折人民币年化 {rate(d.bonds.extra.longest.rmb.cagr)}。同期美债原币年化为{" "}
          {rate(d.bonds.extra.longest.dollar.cagr)}。
        </p>
        <Note>
          约 5 年中债由 3–5 年和 5–7
          年两段等权构成。期限相近仍有久期、息票及市场差异，最后一行期限也不相同。511010 为中国国债
          ETF，美元债券仅作研究参照。
        </Note>
      </Panel>
    </>
  )
}
function point(x: number) {
  return num(x, 1)
}
