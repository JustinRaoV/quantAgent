import { FirstYear } from "./FirstYear"
import { useState } from "react"
import { fmt, pct, money } from "../core/format"
import { diff, gain, label, title, yuan, type Recorded } from "./model"

export function Sensitivity({ data, id, other }: { data: Recorded; id: string; other: string }) {
  const [mode, change] = useState("累计收益")
  const [cap, setCap] = useState("0.1")
  const { report: r } = data
  const exp = r.sensitivities
  if (!exp) return <div className="aa-note">请先重算研究，更新起投与成交对照。</div>
  const a = exp.rows[id],
    b = exp.rows[other]
  const row = r.rows[id]
  const col = mode === "累计收益" ? "return_pct" : mode === "最大回撤" ? "max_drawdown" : "cash"
  const values = a.starts.map((v) => v[col]),
    peers = b.starts.map((v) => v[col])
  const min = Math.min(...values, ...peers, 0),
    max = Math.max(...values, ...peers, 0)
  const at = (v: number) => (100 * (v - min)) / (max - min || 1)
  const wins = values.filter((v, i) => v > peers[i]).length
  const rates = Object.keys(a.caps).sort((a, b) => +a - +b)
  const show = col === "return_pct" ? gain : pct
  return (
    <>
      <FirstYear data={data} id={id} other={other} />
      <div className="aa-filters">
        <div>
          <h3>换一个月开始，还会领先吗？</h3>
          <small>
            2021 年每个月各投入 10 万元，持有五年，按自然月、季或年调仓。12 个区间彼此重叠，仅作敏感性检查。
          </small>
        </div>
        <div className="segments" role="group" aria-label="按起投月比较">
          {["累计收益", "最大回撤", "平均现金"].map((m) => (
            <button key={m} aria-pressed={m === mode} onClick={() => change(m)}>
              {m}
            </button>
          ))}
        </div>
      </div>
      <div className="aa-range-heading">
        <span>
          <i />
          {label(row)}
        </span>
        <span>
          <i />
          {label(r.rows[other])}
        </span>
        <b>
          {col === "return_pct" ? "收益更高" : col === "max_drawdown" ? "跌幅更小" : "现金更多"} {wins} / 12
        </b>
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="按月起投对比">
        <table className="aa-table aa-starts">
          <thead>
            <tr>
              <th>起止月份</th>
              <th>主方案</th>
              <th>对照</th>
              <th>差值（点）</th>
              <th>
                <div className="aa-range-label">
                  <span>{pct(min, 1)}</span>
                  <span>{pct(max, 1)}</span>
                </div>
              </th>
            </tr>
          </thead>
          <tbody>
            {a.starts.map((v, i) => {
              const x = at(values[i]),
                y = at(peers[i])
              return (
                <tr key={v.start}>
                  <th>
                    {v.start.slice(0, 7)} 至 {v.end.slice(0, 7)}
                  </th>
                  <td>{show(values[i])}</td>
                  <td>{show(peers[i])}</td>
                  <td>{diff(values[i] - peers[i])}</td>
                  <td>
                    <div className="aa-range" aria-hidden="true">
                      <span style={{ left: Math.min(x, y) + "%", width: Math.abs(x - y) + "%" }} />
                      <i style={{ left: x + "%" }} />
                      <i style={{ left: y + "%" }} />
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="aa-filters">
        <div>
          <h3>单笔成交上限</h3>
          <small>
            全程模拟。上限按下单前 20 日均量计算。调高上限会放宽成交假设，开盘时未必能按模拟价格成交。
          </small>
        </div>
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="历史均量参与率对照">
        <table className="aa-table">
          <thead>
            <tr>
              <th>均量占比上限</th>
              <th>首日现金</th>
              <th>平均现金</th>
              <th>累计收益</th>
              <th>对照收益</th>
              <th>最大回撤</th>
              <th>交易成本</th>
            </tr>
          </thead>
          <tbody>
            {rates.map((rate) => {
              const u = a.caps[rate]
              return (
                <tr key={rate} className={rate === "0.1" ? "selected" : ""}>
                  <th>
                    {rate}% {rate === "0.1" ? "· 原假设" : ""}
                  </th>
                  <td>{pct(u.first_cash)}</td>
                  <td>{pct(u.cash)}</td>
                  <td>{gain(u.return_pct)}</td>
                  <td>{gain(b.caps[rate].return_pct)}</td>
                  <td>{pct(u.max_drawdown)}</td>
                  <td>{yuan(u.trade_cost)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="aa-filters">
        <div>
          <h3>四等份首日建仓</h3>
          <small>
            2021 年 1 月 4 日，单项计划投入 25,000 元。只建仓策略此后不再补单，调仓策略可在下次检查时补足。
          </small>
        </div>
        <select aria-label="首日均量占比上限" value={cap} onChange={(e) => setCap(e.target.value)}>
          {rates.map((v) => (
            <option key={v} value={v}>
              上限 {v}%
            </option>
          ))}
        </select>
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="四等份首笔委托">
        <table className="aa-table">
          <thead>
            <tr>
              <th>ETF</th>
              <th>开盘价</th>
              <th>上限（份）</th>
              <th>成交（份）</th>
              <th>成交金额</th>
              <th>占计划金额</th>
            </tr>
          </thead>
          <tbody>
            {exp.opening[cap].map((v) => (
              <tr key={v.symbol}>
                <th>{title(data, v.symbol)}</th>
                <td>{fmt(+v.open, 3)}</td>
                <td>{fmt(v.volume_cap, 0)}</td>
                <td>{fmt(v.quantity, 0)}</td>
                <td>{v.reason || money(v.value)}</td>
                <td>{pct(+v.value / 250)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="aa-note">
        本页检查均为查看主结果后增加，不计入预设检验。起投表分别固定一年或五年，成交上限表固定全程，不跟随顶部区间。
      </p>
    </>
  )
}
