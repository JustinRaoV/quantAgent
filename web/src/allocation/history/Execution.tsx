import { LotSize } from "./LotSize"
import { ActualHold } from "./ActualHold"
import { PremiumCheck } from "./PremiumCheck"
import { useState } from "react"
import { Note, Panel, Pick, Plot, Switch, Table } from "./Elements"
import { money, names, num, rate, shift, sign, track, type Report } from "./model"

const options = {
  joint: "2019-02 起 · 核心组合",
  long: "2017-09 起 · 境内永久",
  commodity: "2020-02 起 · 含商品",
  previous: "2021-01 起 · 原研究",
}
const cadence: Record<string, string> = {
  monthly: "每月",
  quarterly: "每季",
  semiannual: "每半年",
  annual: "每年",
}
const compare = ["资产", "回撤"] as const
export function Execution({ d }: { d: Report }) {
  const [which, show] = useState("joint")
  const [plan, choose] = useState("equal")
  const [mode, set] = useState<(typeof compare)[number]>("资产")
  const check = d.validation
  const w = check.windows[which]
  const order = ["equal", "weather", "weatherLocal", "split", "permanent", "eq40", "balanced"].filter(
    (k) => w.rows[k],
  )
  const key = w.rows[plan] ? plan : order[0]
  const row = w.rows[key],
    book = row.book
  const start = d.months.indexOf(w.first)
  const series = [{ name: "逐日撮合后", x: book.monthly }]
  if (check.stitched[key]) {
    series.push(
      { name: "ETF 月末市价", x: check.stitched[key].monthly.slice(start) },
      { name: "指数代理", x: d.monthly[key].slice(start) },
    )
  }
  const lines = series.map((s) => {
    const x = track(s.x)
    return { name: s.name, values: mode === "资产" ? x.balance : x.loss }
  })
  const title = (k: string) => names[k] ?? d.names[k]
  return (
    <>
      <div className="cy-controls">
        <div className="cy-inline">
          <Pick label="基金实测区间" active={which} set={show} options={options} />
          <Pick
            label="实测方案"
            active={key}
            set={choose}
            options={Object.fromEntries(order.map((k) => [k, title(k)]))}
          />
        </div>
        <Switch choices={compare} active={mode} set={set} label="基金实测曲线" />
      </div>
      <div className="cy-sidegrid">
        <Panel title="10 万元的三种结果" sub={title(key) + " · " + w.first + " 至 " + w.last + " · 月末对照"}>
          <Plot
            times={[shift(w.first, -1), ...d.months.slice(start)]}
            lines={lines}
            title={mode}
            format={mode === "资产" ? money : rate}
            zero={mode === "回撤"}
            exportName={"可成交检验_" + key}
          />
          <Note>
            {key === "weatherLocal"
              ? "本地商品为有色金属、能源化工、豆粕各 2.5%，没有对应的长期同口径指数，仅展示撮合。"
              : "指数链和 ETF 月末链均假设允许碎份、月末调回目标、分配再投。撮合链从每月首个交易日执行，保留整手、费用、现金和成交约束，图中为其月末值。"}
          </Note>
        </Panel>
        <Panel title="逐日撮合后" className="cy-book" sub={"真实基金行情 · 历史模拟"}>
          <strong>{money(book.metrics.final)}</strong>
          <dl>
            {[
              ["年化收益", rate(book.metrics.cagr)],
              ["逐日最大回撤", rate(book.max_drawdown)],
              ["月末最大回撤", rate(book.metrics.drawdown)],
              ["成交笔数", book.trade_count],
              ["交易成本", money(book.trade_cost)],
              ["平均现金", rate(book.cash)],
              ["双倍交易成本期末", money(book.stress.ending)],
            ].map(([k, v]) => (
              <div key={k}>
                <dt>{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <Note>
            {String(book.peak)} 至 {String(book.trough)} 为最大跌幅区间。
            {book.recovered ? String(book.recovered) + " 收复高点。" : "期末未收复。"}未加杠杆。
          </Note>
        </Panel>
      </div>
      <Panel title="目标配比和实际仓位" sub={title(key) + " · 按每个交易日收盘后权重统计"}>
        <Table
          label="模拟仓位偏差"
          head={["资产", "目标", "平均持仓", "平均偏离", "最低", "最高", "期末", "方差贡献"]}
        >
          {book.exposures.map((z) => (
            <tr key={z.symbol}>
              <th scope="row">{z.symbol === "cash" ? "现金" : z.symbol}</th>
              <td>{rate(z.target, 1)}</td>
              <td>{rate(z.mean)}</td>
              <td>{sign(z.mean - z.target)} 点</td>
              <td>{rate(z.low)}</td>
              <td>{rate(z.high)}</td>
              <td>{rate(z.end)}</td>
              <td>{rate(z.risk, 1)}</td>
            </tr>
          ))}
        </Table>
        <Note>
          共 {book.trade_count} 笔模拟成交，{book.blocked} 笔调整未能执行。
          {Object.entries(book.blockedBy)
            .map(([k, n]) => k + " " + n + " 次")
            .join("，")}
          。国债 ETF 单价较高，按整手买卖时，剩余现金也可能明显高于计划。
        </Note>
        <LotSize d={d} book={book} />
      </Panel>
      <PremiumCheck d={d} book={book} label={title(key)} from={w.first} />
      {which === "joint" && <ActualHold d={d} selected={key} set={choose} />}
      <Panel title="真正能买到以后" sub="同一笔本金独立建仓 · 前三列收益均按同一月数年化">
        <Table
          label="上市后实际成交模拟"
          head={["方案", "指数", "ETF 市价", "撮合后", "期末金额", "逐日回撤", "累计成本", "平均现金"]}
        >
          {order.map((k) => {
            const v = w.rows[k]
            return (
              <tr key={k} data-accent={k === key ? "a" : undefined}>
                <th scope="row">
                  <button className="cy-link" onClick={() => choose(k)}>
                    {title(k)}
                  </button>
                </th>
                <td>{rate(v.base?.cagr)}</td>
                <td>{rate(v.fund.cagr)}</td>
                <td>
                  <b>{rate(v.book.metrics.cagr)}</b>
                </td>
                <td>{money(v.book.metrics.final)}</td>
                <td>{rate(v.book.max_drawdown)}</td>
                <td>{money(v.book.trade_cost)}</td>
                <td>{rate(v.book.cash)}</td>
              </tr>
            )
          })}
        </Table>
        <Note>
          佣金万二，每笔最低 5
          元，滑点万二，遵循原引擎的交易单位、参与上限、买入跳空和分红到账规则。日线首笔成交价可能来自停牌后复牌，无法验证盘中排队或真实成交。原工作台的年化按实际天数，此处由月末序列统一计算。美债没有对应的本地撮合结果。
        </Note>
      </Panel>
      {which === "joint" && check.cadence[key] && (
        <Panel
          title={title(key) + " · 改变调仓节奏"}
          sub="同一组已上市 ETF 和 10 万元本金 · 2019-02 至 2026-11 · 补充检验"
        >
          <Table
            label="成交频率对照"
            head={[
              "调仓",
              "年化",
              "逐日回撤",
              "期末金额",
              "成交笔数",
              "交易成本",
              "平均现金",
              "高于目标的现金",
            ]}
          >
            {Object.entries(cadence).map(([freq, label]) => {
              const z = check.cadence[key][freq]
              return (
                <tr key={freq}>
                  <th scope="row">{label}</th>
                  <td>{rate(z.metrics.cagr)}</td>
                  <td>{rate(z.max_drawdown)}</td>
                  <td>{money(z.metrics.final)}</td>
                  <td>{z.trade_count}</td>
                  <td>{money(z.trade_cost)}</td>
                  <td>{rate(z.cash)}</td>
                  <td>{rate(z.unplanned)}</td>
                </tr>
              )
            })}
          </Table>
          <Note>
            每种节奏都从期初重新建仓，随后按自然月、季、半年或年度的首个交易日尝试调回目标。计划中的现金和整手取整、跳空、成交不足造成的余额要区分看待。
          </Note>
        </Panel>
      )}
      <Panel
        title="把 ETF 从上市后接进来"
        sub="2006-01 至 2026-11 · 每项从上市后首个完整月切换到 ETF 含分配市价回报"
      >
        <Table
          label="跨上市日接续"
          head={[
            "方案",
            "全部换成 ETF",
            "纯指数年化",
            "接续年化",
            "境内接续年化",
            "逐日链月末回撤",
            "逐日链每日回撤",
            "最深谷底",
          ]}
        >
          {Object.entries(check.stitched).map(([k, x]) => {
            const v = d.daily.rows[k]
            return (
              <tr key={k}>
                <th scope="row">{title(k)}</th>
                <td>{x.fullFrom}</td>
                <td>{rate(d.windows.all.rows[k].cagr)}</td>
                <td>{rate(x.metrics.cagr)}</td>
                <td>{rate(x.exchange.cagr)}</td>
                <td>{rate(v.monthly.drawdown)}</td>
                <td>{rate(v.daily.drawdown)}</td>
                <td>{v.daily.trough}</td>
              </tr>
            )
          })}
        </Table>
        <Note>
          各列年化按各市场月末价。境内接续在基金上市前，分别从 2008-02、2008-09、2009-01 起改用上证 5
          年国债全价、上金所 Au99.99、上证 10 年国债，之前仍用原代理。最后三列采用同一条独立逐日估值链，共{" "}
          {d.daily.count.toLocaleString("zh-CN")}{" "}
          个境内交易日。基金上市前使用境内收盘前已知的美股、汇率和美元黄金现货，故与各市场月末口径不同。两种接续均为税费前试算。
        </Note>
      </Panel>
      <Panel title="上市和跟踪偏差" sub="同月回报配对 · 跟踪误差为月收益差的样本标准差乘以 √12">
        <Table
          label="上市后偏差"
          head={[
            "基金或替代序列",
            "参照",
            "首个回报月",
            "月数",
            "相关系数",
            "年化差",
            "跟踪误差",
            "最大差异月",
          ]}
        >
          {check.checks.map((v) => {
            const etf = check.funds[v.test.slice(4)]
            return (
              <tr key={v.test}>
                <th scope="row">{etf ? etf.symbol : names[v.test]}</th>
                <td>{d.assets[v.ref] ?? names[v.ref]}</td>
                <td>{v.first}</td>
                <td>{v.months}</td>
                <td>{num(v.corr, 3)}</td>
                <td>{sign(v.gap)} 点</td>
                <td>{rate(v.tracking)}</td>
                <td>{v.at}</td>
              </tr>
            )
          })}
        </Table>
        <Note>
          比较使用实际市价与研究代理。费用、交易时差、折溢价、票息再投方式和不同基准都会产生差异，不能据此评价基金经理的跟踪能力。
        </Note>
      </Panel>
    </>
  )
}
