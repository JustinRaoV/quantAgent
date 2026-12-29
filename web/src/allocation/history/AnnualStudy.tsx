import { useState, type ReactNode } from "react"
import { Note, Panel, Plot, Switch, Table } from "./Elements"
import { names, num, rate, sign, track, type Annual } from "./model"

const mode = ["实际购买力", "名义收益"] as const
const codes = ["equal", "weather", "split", "balanced"]
const labels = ["股 50%", "股 30%", "永久代理", "股债 60/40"]
const title: Record<string, string> = {
  earlyGold: "早期黄金对年度金价",
  spot: "月末现货对年度金价",
  model10USD: "估算 10 年美债对年度债券",
  stocks: "全市场对标普 500",
  bills: "短票对票据年均",
}

export function AnnualStudy({ selector, study }: { selector: ReactNode; study: Annual }) {
  const [view, set] = useState<(typeof mode)[number]>(mode[0])
  const real = view === mode[0]
  const times = Array.from({ length: study.last - study.first + 2 }, (_, i) => String(study.first - 1 + i))
  const lines = codes.map((k, i) => ({ name: labels[i], values: track(study.yearly[k], 100).loss }))
  return (
    <>
      <div className="cy-controls">
        {selector}
        <Switch label="年度金额口径" choices={mode} active={view} set={set} />
      </div>
      <Panel title="美元年度压力测试" sub="1928–2024 · 97 个完整年度 · 所选口径的年化收益">
        <p>
          美国标普 500 含股息、10 年国债、黄金与短票按年再平衡。股 50% 组合另有黄金和国债各 25%。股 30%
          组合另有国债 55%、黄金 15%。永久代理为四种资产各 25%。
        </p>
        <Table label="年度环境对照" head={["阶段", "年份", ...labels]}>
          {study.events.map((x) => (
            <tr key={x.label}>
              <th scope="row">{x.label}</th>
              <td>
                {x.first}
                {x.first !== x.last ? "–" + x.last : ""}
              </td>
              {codes.map((k) => (
                <td key={k}>{rate(x.rows[k][real ? "real" : "cagr"])}</td>
              ))}
            </tr>
          ))}
        </Table>
        <Note>
          {real ? "按美国年末 CPI 折算。" : "按当年美元金额计算。"}
          早期有固定金价、兑金制度变化和持金限制，1975
          年以前仅作制度压力参照。年度和月度组合的国债期限、股票基准及再平衡频率不同，请分别阅读。
        </Note>
      </Panel>
      <Panel title="跌破前高之后" sub="仅按年末美元名义金额计算，遗漏年内一度发生的跌幅">
        <Plot times={times} title="美元年末回撤" lines={lines} zero exportName="美国年度回撤" />
        <Table
          label="年度回撤与长期购买力"
          head={[
            "配置",
            "起算年",
            "年末回撤",
            "实际回撤",
            "最差实际 5 年",
            "最差实际 10 年",
            "最差实际 20 年",
          ]}
        >
          {[study.events[0], study.events[2]].map((e) =>
            codes.map((k, i) => {
              const row = e.rows[k]
              return (
                <tr key={k + e.first}>
                  <th scope="row">{labels[i]}</th>
                  <td>{e.first}</td>
                  <td>{rate(row.drawdown)}</td>
                  <td>{rate(row.realDD)}</td>
                  {[row.five, row.ten, row.twenty].map((h, n) => (
                    <td key={n}>{h ? rate(h.value) + " · " + h.start + " 起" : "—"}</td>
                  ))}
                </tr>
              )
            }),
          )}
        </Table>
        <Note>
          最差实际收益为任意年初开始持有相应年数的年化购买力变化。负值表示期末购买力低于期初。后四行避开美国个人持金限制期。
        </Note>
      </Panel>
      <Panel title="年度资料的交叉检查" sub="把月度序列复合到各自然年，减去年度表相应回报">
        <Table
          label="月度合成年回报校验"
          head={["月度来源与年度参照", "共同年份", "相关系数", "平均差", "最大绝对差所在年", "当年差额"]}
        >
          {Object.entries(study.cross).map(([k, v]) => (
            <tr key={k}>
              <th scope="row">{title[k] ?? names[k]}</th>
              <td>
                {v.first}–{v.last}
              </td>
              <td>{num(v.corr, 3)}</td>
              <td>{sign(v.annualDifference)} 点</td>
              <td>{v.worstAt}</td>
              <td>{sign(v.worst)} 点</td>
            </tr>
          ))}
        </Table>
        <Note>
          使用纽约大学 Damodaran 2026 年 1 月表。年份按实际行读取。2025 年美债收益与该表累计金额反推结果相差{" "}
          {num(study.lastGap, 3)} 个百分点，本表止于 2024
          年。早期金价存在显著口径差异，个别年份不用于精确判断。
        </Note>
      </Panel>
    </>
  )
}
