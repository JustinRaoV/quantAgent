import { useState } from "react"
import { Download } from "lucide-react"
import { Heat, Note, Panel, Pick, Table } from "./Elements"
import { download, holds, rate, track, type Track } from "./model"

const groups = ["两者都亏", "只有纳指亏", "只有黄金亏", "两者都没亏"]

type Props = {
  dates: string[]
  pair: Track[]
  titles: string[]
  cpi?: number[]
  ndx: number[]
  gold: number[]
  years: number
  options: number[]
  set: (n: number) => void
}

// Ex-post intersections only. The holding period and CPI basis match the chart.
export function CoLoss({ dates, pair, titles, cpi, ndx, gold, years, options, set }: Props) {
  const [open, detail] = useState(false)
  const [filter, show] = useState("0")
  const h = years * 12
  const columns = [track(ndx, 100, cpi), track(gold, 100, cpi), ...pair].map(
    (series) => holds(series, h).rates,
  )
  const cuts = columns[0].map((n, i) => ({
    start: dates[i],
    end: dates[i + h - 1],
    idx: i,
    group: (n < 0 ? 0 : 2) + (columns[1][i] < 0 ? 0 : 1),
    values: columns.map((v) => v[i]),
  }))
  const data = groups.map((_, k) => cuts.filter((e) => e.group === k))
  const dual = data[0]
  const selected = data[Number(filter)]
  const title = cpi ? "实际" : "名义"
  const header = ["纳指", "黄金", ...titles]
  const columnsForFile = ["起始月", "到期月", "分组", ...header.map((l) => l + title + "年化%")]
  const distinct = (items: typeof cuts) => {
    let first = 0,
      n = 0
    for (const item of items)
      if (item.idx >= first) {
        n++
        first = item.idx + h
      }
    return n
  }
  return (
    <Panel
      title="纳指和黄金能否同时亏损"
      sub={dates[0] + " 至 " + dates.at(-1) + " · 按到期盈亏分组 · " + title + "年化的平均值"}
      actions={
        <Pick
          label="同跌持有年数"
          active={String(years)}
          options={Object.fromEntries(options.map((n) => [n, "持有 " + n + " 年"]))}
          set={(v) => set(+v)}
        />
      }
    >
      <div className="cy-split cy-overlap">
        <p>
          <b>
            {dual.length} / {cuts.length}
          </b>{" "}
          个起投月在持有 {years} 年后{cpi ? "两项购买力都下降" : "两项都亏损"}。
          {dual.length
            ? "其中最多有 " + distinct(dual) + " 段互不重叠。"
            : "这段历史没有检验两项一起长期走弱的后果。"}
        </p>
        <button
          className="cy-link"
          onClick={() =>
            download(title + "同跌_" + years + "年_" + dates[0] + "_" + dates.at(-1), [
              columnsForFile,
              ...cuts.map((e) => [e.start, e.end, groups[e.group], ...e.values]),
            ])
          }
        >
          <Download aria-hidden />
          导出起投明细
        </button>
      </div>
      <Table label="同期盈亏分组" head={["持有到期", "起投月数", "最多不重叠", ...header]}>
        {data.map((rows, k) => (
          <tr key={k} data-accent={open && Number(filter) === k ? "a" : undefined}>
            <th scope="row">{groups[k]}</th>
            <td>{rows.length}</td>
            <td>{distinct(rows)}</td>
            {columns.map((_, i) => {
              if (!rows.length) return <td key={i}>—</td>
              const value = rows.reduce((sum, r) => sum + r.values[i], 0) / rows.length
              return (
                <Heat key={i} n={value} scale={25}>
                  {rate(value)}
                </Heat>
              )
            })}
          </tr>
        ))}
      </Table>
      <div className="cy-split">
        <Note>
          {cpi ? "两项均按中国 CPI 扣除通胀。" : "两项均按人民币计价。"}
          同一轮冲击可能覆盖很多起投月，不能据此推算发生概率。横线表示没有观测。
        </Note>
        <button
          className="cy-link"
          aria-expanded={open}
          onClick={() => {
            if (!open && !selected.length) show(String(data.findIndex((rows) => rows.length > 0)))
            detail(!open)
          }}
        >
          {open ? "收起逐期明细" : "查看逐期明细"}
        </button>
      </div>
      {open && (
        <>
          <div className="cy-split">
            <h3>
              {title}年化 · {selected.length} 段
            </h3>
            <Pick
              label="到期盈亏分组"
              active={filter}
              options={Object.fromEntries(groups.map((g, k) => [k, g + " · " + data[k].length]))}
              set={show}
            />
          </div>
          {selected.length > 0 ? (
            <div className="cy-overlap-list">
              <Table label="逐期盈亏明细" head={["起始月", "到期月", ...header]}>
                {selected.map((e) => (
                  <tr key={e.start}>
                    <th scope="row">{e.start}</th>
                    <td>{e.end}</td>
                    {e.values.map((n, i) => (
                      <Heat key={i} n={n} scale={25}>
                        {rate(n)}
                      </Heat>
                    ))}
                  </tr>
                ))}
              </Table>
            </div>
          ) : (
            <p>这个分组里没有符合条件的起投月。</p>
          )}
        </>
      )}
    </Panel>
  )
}
