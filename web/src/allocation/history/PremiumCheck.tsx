import { useState } from "react"
import { Note, Panel, Pick, Plot, Table } from "./Elements"
import { money, num, rate, sign, type Report } from "./model"

const keys = ["ndx", "gold", "div", "cn5", "cn7", "broad"]
type Props = {
  d: Report
  book: Report["validation"]["windows"][string]["rows"][string]["book"]
  label: string
  from: string
}
export function PremiumCheck({ d, book, label, from }: Props) {
  const [fund, select] = useState("ndx")
  const data = d.validation.navs,
    mark = data[fund]
  const ndx = data.ndx.latest
  const value = book.terminal
  const options = Object.fromEntries(keys.map((k) => [k, data[k].symbol.slice(0, 6) + " · " + d.assets[k]]))
  return (
    <>
      {value.shares > 0 && (
        <Panel
          title="513100 的溢价如果消失"
          sub={from + " 起 · " + label + " · 仅改变 " + ndx.date + " 期末估值的压力测试"}
        >
          <div className="cy-grid2">
            <div>
              <h3>模拟期末将减少 {money(value.gap)}</h3>
              <p>
                当日收盘 {num(ndx.close, 3)} 元，同日基金净值 {num(ndx.nav, 4)} 元，价差 {rate(ndx.spread)}
                。假设其他资产和单位净值不变，将期末仍持有的 {value.shares.toLocaleString("zh-CN")}{" "}
                份按净值重估，组合会变动 {rate(value.impact)}。
              </p>
            </div>
            <Table label="期末溢价影响" head={["估值口径", "持仓价值", "组合期末", "组合年化"]}>
              <tr>
                <th scope="row">收盘价</th>
                <td>{money(value.market)}</td>
                <td>{money(book.metrics.final)}</td>
                <td>{rate(book.metrics.cagr)}</td>
              </tr>
              <tr>
                <th scope="row">净值重估</th>
                <td>{money(value.nav)}</td>
                <td>{money(value.revised)}</td>
                <td>{rate(value.cagr)}</td>
              </tr>
            </Table>
          </div>
          <Note>
            同日净值事后才可得，且境内外收盘有时差。该差额不是实时参考净值溢价。模拟成交和过去的调仓完全不变，没有假设投资者可以按净值兑现。交易前需重新核对申赎限制、实时估值和停复牌公告。
          </Note>
        </Panel>
      )}
      <Panel
        title="市价与基金净值"
        sub={
          "2019-02 至 2026-11 · " +
          mark.matched.length +
          " 个可配对月末 · 排除 " +
          mark.excluded +
          " 个无法严格配对的月末"
        }
        actions={<Pick active={fund} set={select} options={options} label="查看基金价差" />}
      >
        <Plot
          title="事后同日价差"
          times={mark.matched.map((m) => m.date.slice(0, 7))}
          lines={[{ name: mark.symbol + " 价差", values: mark.matched.map((m) => m.spread) }]}
          compact
          zero
          exportName={mark.symbol + "_事后价差"}
        />
        <Table
          label="净值对照"
          head={[
            "证券代码",
            "期末价差",
            "中位价差",
            "最大溢价",
            "年化起点",
            "市价年化",
            "净值年化",
            "代理年化",
          ]}
        >
          {keys.map((k) => {
            const v = data[k]
            return (
              <tr key={k} data-accent={fund === k ? "a" : undefined}>
                <th scope="row">
                  <button className="cy-link" onClick={() => select(k)}>
                    {v.symbol}
                  </button>
                </th>
                <td>{sign(v.latest.spread)}%</td>
                <td>{rate(v.summary.median)}</td>
                <td>{rate(v.summary.high)}</td>
                <td>{v.first}</td>
                <td>{rate(v.market.cagr)}</td>
                <td>{rate(v.nav.cagr)}</td>
                <td>{rate(v.index.cagr)}</td>
              </tr>
            )
          })}
        </Table>
        <Note>
          价差仅用实际成交且有同日可核净值的月末，缺失点不补值。年化从各基金上市后的首个完整月起算，两条含分配回报分别用自身月末值。
          {mark.symbol} 有 {mark.differentDays}{" "}
          个月的净值末日和交易末日不同。代理年化使用研究基准，不能直接解释为基金超额收益。
        </Note>
      </Panel>
    </>
  )
}
