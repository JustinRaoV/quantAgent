import { useMemo } from "react"
import { fmt, pct, color } from "../core/format"
import { Modal } from "../ui"
import { sign, tone, type Detail } from "./model"
import { period } from "./periodStats"

export function Period({ items, days, close }: { items: Detail[]; days: string[]; close: () => void }) {
  const { rows, moves, matched, asof, correlations } = useMemo(() => period(items, days), [items, days])
  const label = (i: number) => (
    <>
      <i style={{ background: color(i) }} />
      {rows[i].item.name}
      <small>{rows[i].item.symbol}</small>
    </>
  )
  return (
    <Modal
      wide
      title="区间统计与相关性"
      subtitle={days[0] + " — " + days.at(-1) + " · " + days.length + " 个共同交易日 · 当前图表区间"}
      onDismiss={close}
    >
      <div className="m-period">
        <div className="m-period-table" role="region" tabIndex={0} aria-label="区间统计，左右滚动查看更多">
          <table aria-label="共同区间表现">
            <thead>
              <tr>
                <th scope="col">标的</th>
                <th scope="col">总收益</th>
                <th scope="col">最大回撤</th>
                <th scope="col">年化波动率</th>
                <th scope="col">折溢价中位</th>
                <th scope="col">末次折溢价</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={r.item.symbol}>
                  <th scope="row">{label(i)}</th>
                  <td className={tone(r.performance)}>{sign(r.performance)}</td>
                  <td className={tone(r.worst)}>{sign(r.worst)}</td>
                  <td>{pct(r.volatility)}</td>
                  <td className={tone(r.premium)}>{sign(r.premium)}</td>
                  <td className={tone(r.current)}>{sign(r.current)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          收益和回撤按共同交易日收盘计入分红与折算，不含交易费用。
          {asof
            ? "全部标的均有同日收盘与净值的日期共 " + matched + " 个，末次为 " + asof + "。"
            : "没有全部标的都能配对净值的日期。"}
        </p>
        <div className="m-heat-header">
          <h3>日收益相关性</h3>
          <span>
            −1 <i /> +1
          </span>
        </div>
        <div
          className="m-period-table"
          role="region"
          tabIndex={0}
          aria-label="日收益相关性，左右滚动查看更多"
        >
          <table className="m-heat" aria-label="皮尔逊相关系数">
            <thead>
              <tr>
                <th scope="col">标的</th>
                {rows.map((r, i) => (
                  <th key={r.item.symbol} scope="col" title={r.item.name}>
                    <i style={{ background: color(i) }} />
                    {r.item.symbol.slice(0, 6)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {correlations.map((row, i) => (
                <tr key={rows[i].item.symbol}>
                  <th scope="row">{rows[i].item.name}</th>
                  {row.map((v, j) => (
                    <td
                      key={j}
                      title={rows[i].item.name + " / " + rows[j].item.name}
                      style={{
                        background:
                          v == null
                            ? "var(--soft)"
                            : "color-mix(in srgb, var(" +
                              (v < 0 ? "--cyan" : "--line") +
                              ") " +
                              Math.abs(v) * 25 +
                              "%, var(--surface))",
                      }}
                    >
                      {fmt(v, 2)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p>
          用 {moves} 组起止日相同且各自连续的日收益计算。波动率以样本标准差乘 √250
          年化，相关性采用皮尔逊系数。少于 20 组时两项留空，任一序列无波动时相关性留空。
        </p>
      </div>
    </Modal>
  )
}
