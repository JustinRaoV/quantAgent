import { useLayoutEffect, useRef, useState } from "react"
import { fmt, money, pct } from "../core/format"
import { gain, label, yuan, type FundedYear, type Recorded } from "./model"
import "./first-year.css"

type Timeline = { name: string; rows: FundedYear[] }
const metrics = ["期末收益", "本金损失", "相对收益"] as const

function Calendar({ primary, peer }: { primary: Timeline; peer: Timeline }) {
  const years = [...new Set(primary.rows.map((x) => x.start.slice(0, 4)))]
  const [metric, show] = useState<(typeof metrics)[number]>("期末收益")
  const loss = metric === "本金损失"
  const values = primary.rows.map((v, i) =>
    loss ? -v.principal_loss : metric === "相对收益" ? v.return_pct - peer.rows[i].return_pct : v.return_pct,
  )
  const [month, choose] = useState<number | null>(null)
  const weak = values.indexOf(Math.min(...values))
  const index = month ?? weak
  const cap = Math.max(1, ...values.map(Math.abs))
  const cells = useRef<(HTMLButtonElement | null)[]>([])
  const digits = (x: number) => {
    if (!x) return "0"
    if (loss) return fmt(x, x > -0.5 ? 2 : 0)
    if (Math.abs(x) < 0.05) return (x > 0 ? "+" : "") + fmt(x, Math.abs(x) < 0.005 ? 4 : 2)
    return (x > 0 ? "+" : "") + fmt(x, 1)
  }
  const unit = loss ? "元" : metric === "相对收益" ? "个百分点" : "%"
  const active = primary.rows[index]
  const wrap = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = wrap.current,
      button = cells.current[index]
    if (!box || !button) return
    const x = button.getBoundingClientRect().left - box.getBoundingClientRect().left
    if (x < 60 || x + button.offsetWidth > box.clientWidth - 4)
      box.scrollLeft += x - box.clientWidth / 2 + button.offsetWidth / 2
  }, [index, metric])
  const first = primary.rows.map((v) => v.ending)
  const worst = first.indexOf(Math.min(...first))
  const low = primary.rows.reduce((a, b) => (a.lowest < b.lowest ? a : b))
  const negative = primary.rows.filter((x) => x.return_pct < 0).length
  const start = primary.rows[0].start.slice(0, 7)
  const last = primary.rows.at(-1)!.start.slice(0, 7)
  function move(pos: number) {
    if (!cells.current[pos]) return
    choose(pos)
    cells.current[pos]!.focus()
  }
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>10 万元投入后的第一年</h3>
          <small>
            {start} 至 {last}，每月从现金重新建仓，持有 12 个月。区间高度重叠。
          </small>
        </div>
        <div className="segments" role="group" aria-label="首年指标">
          {metrics.map((v) => (
            <button
              key={v}
              aria-pressed={metric === v}
              onClick={() => {
                show(v)
                choose(null)
              }}
            >
              {v}
            </button>
          ))}
        </div>
      </div>
      <div className="aa-origins">
        <div className="aa-origin-key">
          <span>{primary.name} · 期末亏损</span>
          <b>
            {negative} / {values.length}
          </b>
          <small>按起投月计数，不能视为概率</small>
        </div>
        <div className="aa-origin-key">
          <span>期末余额最低</span>
          <b>{money(first[worst])}</b>
          <small>
            {primary.rows[worst].start.slice(0, 7)} 起投 · {gain(primary.rows[worst].return_pct)}
          </small>
        </div>
        <div className="aa-origin-key">
          <span>年内收盘余额最低</span>
          <b>{money(low.lowest)}</b>
          <small>
            {low.start.slice(0, 7)} 起投 · {low.low_date} 触底
          </small>
        </div>
      </div>
      <div className="aa-heat-top">
        <span>选择起投月对比两种方案 · {unit}</span>
        <button onClick={() => choose(null)} disabled={index === weak}>
          查看最低值
        </button>
      </div>
      <div ref={wrap} className="aa-scroll aa-heat-wrap" role="region" aria-label="按起投月查看首年数据">
        <table className="aa-heat">
          <thead>
            <tr>
              <th scope="col">起投年</th>
              {Array.from({ length: 12 }, (_, i) => (
                <th key={i} scope="col">
                  {i + 1} 月
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {years.map((year, j) => (
              <tr key={year}>
                <th scope="row">{year}</th>
                {values.slice(j * 12, j * 12 + 12).map((v, c) => {
                  const i = j * 12 + c
                  return (
                    <td key={c}>
                      <button
                        ref={(e) => {
                          cells.current[i] = e
                        }}
                        type="button"
                        aria-pressed={i === index}
                        aria-label={year + " 年 " + (c + 1) + " 月投入，" + metric + " " + digits(v) + unit}
                        tabIndex={index === i ? 0 : -1}
                        style={{
                          background:
                            v === 0
                              ? "var(--soft)"
                              : "color-mix(in srgb, var(--" +
                                (v < 0 ? "gold" : "line") +
                                ") " +
                                (7 + (Math.abs(v) / cap) * 24) +
                                "%,var(--surface))",
                        }}
                        onKeyDown={(e) => {
                          const delta = (
                            {
                              ArrowLeft: -1,
                              ArrowRight: 1,
                              ArrowUp: -12,
                              ArrowDown: 12,
                              Home: -i,
                              End: values.length - 1 - i,
                            } as Record<string, number>
                          )[e.key]
                          if (delta !== undefined) {
                            e.preventDefault()
                            move(i + delta)
                          }
                        }}
                        onClick={() => choose(i)}
                      >
                        {digits(v)}
                      </button>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="aa-heat-top" aria-live="polite">
        <b>
          {active.start} 至 {active.end}
        </b>
        <span>
          {active.ending === peer.rows[index].ending
            ? "期末余额相同"
            : "主方案期末" +
              (active.ending > peer.rows[index].ending ? "多" : "少") +
              money(Math.abs(active.ending - peer.rows[index].ending))}
        </span>
      </div>
      <div className="aa-scroll" role="region" aria-label="同月建仓首年对比" tabIndex={0}>
        <table className="aa-table">
          <thead>
            <tr>
              <th>同日起投</th>
              <th>期末余额</th>
              <th>净收益</th>
              <th>最大回撤</th>
              <th>最低余额</th>
              <th>最低日期</th>
              <th>交易成本</th>
            </tr>
          </thead>
          <tbody>
            {[primary, peer].map(({ name, rows }) => {
              const x = rows[index]
              return (
                <tr key={name}>
                  <th scope="row">{name}</th>
                  <td>{money(x.ending)}</td>
                  <td>{gain(x.return_pct)}</td>
                  <td>{pct(x.max_drawdown)}</td>
                  <td>{money(x.lowest)}</td>
                  <td>{x.low_date}</td>
                  <td>{yuan(x.trade_cost)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="aa-note">
        本金损失按最低收盘余额相对 10
        万元的缺口显示为负值。最大回撤从路径高点计算，资产上涨后也可能回撤。相对收益是主方案减去对照。每个格子代表一条新的交易路径，不能相加或相乘。
      </p>
    </>
  )
}

export function FirstYear({ data, id, other }: { data: Recorded; id: string; other: string }) {
  const { rows, sensitivities } = data.report
  const primary = sensitivities?.rows[id].first_year,
    peer = sensitivities?.rows[other].first_year
  if (!primary?.length || !peer?.length || primary.length !== peer.length) return null
  return (
    <Calendar
      key={id + other}
      primary={{ name: label(rows[id]), rows: primary }}
      peer={{ name: label(rows[other]), rows: peer }}
    />
  )
}
