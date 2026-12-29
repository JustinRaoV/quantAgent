import { useMemo, useRef, useState } from "react"
import { Download, ArrowRight } from "lucide-react"
import { fmt, money, pct } from "../core/format"
import { Button } from "../ui"
import { anchor, fileCSV, gain, label, type StudyReport } from "./model"
import { criteria, rules, selectionTable, walk, type Criterion } from "./selection"
import "./walk.css"

function span(start: string, end: string) {
  return start.slice(0, 7) + " 至 " + end.slice(0, 7)
}
export function WalkForward({ report }: { report: StudyReport }) {
  const results = useMemo(() => walk(report, anchor), [report])
  const [rule, change] = useState<Criterion>("gain")
  const [month, select] = useState("")
  const focus = useRef<HTMLDivElement>(null)
  const series = results.filter((x) => x.rule === rule)
  const periods = series.filter((x) => x.annual)
  const active = series.find((x) => x.base.start === month) ?? series.at(-1)
  if (!active || !periods.length) return null
  const { best, next, training, base } = active
  const wins = periods.filter((x) => x.gap > 0).length
  const lower = periods.filter((x) => (x.next?.max_drawdown ?? 0) > x.base.max_drawdown).length
  const count = Object.keys(report.rows).length
  const leaders = results.filter((r) => r.rule === "gain")
  const equal = series.every((x, i) => x.best === leaders[i].best)
  const breach = series.filter((x) => (x.next?.max_drawdown ?? 0) < -10).length
  const describe = (key: string) => {
    const plan = report.rows[key]
    const rule = plan.rule
    return rule && "lookback" in rule
      ? label(plan).replace(" · 长窗", "") + " · " + rule.lookback + " 日"
      : label(plan)
  }
  const open = (date: string) => {
    select(date)
    if (focus.current && focus.current.getBoundingClientRect().top < 0) {
      focus.current.scrollIntoView({
        block: "start",
        behavior: window.matchMedia("(prefers-reduced-motion:reduce)").matches ? "instant" : "smooth",
      })
    }
  }
  return (
    <section className="aa-walk" aria-label="滚动选取复核">
      <div className="aa-filters">
        <div>
          <h3>只看过去一年选方案，下一年会怎样？</h3>
          <small>
            追加分析 · 从 {count} 套预设选一套，间隔一个月，再用 10 万元独立建仓。固定对照为四等份月调。
          </small>
        </div>
        <Button tone="link" onClick={() => fileCSV(selectionTable(results), "配置研究-滚动选取")}>
          <Download /> 导出 {results.length} 次选择
        </Button>
      </div>
      <div className="walk-choices" ref={focus}>
        <label>
          选择依据
          <select
            aria-label="滚动选择依据"
            value={rule}
            onChange={(e) => change(e.target.value as Criterion)}
          >
            {rules.map((r) => (
              <option key={r} value={r}>
                {criteria[r]}
              </option>
            ))}
          </select>
        </label>
        <label>
          验证期
          <select aria-label="滚动验证期" value={active.base.start} onChange={(e) => select(e.target.value)}>
            {series
              .slice()
              .reverse()
              .map((r) => (
                <option key={r.base.start} value={r.base.start}>
                  {span(r.base.start, r.base.end)}
                </option>
              ))}
          </select>
        </label>
      </div>
      <div className="walk-trip" aria-live="polite">
        <article>
          <span>{span(active.from, active.until)} · 选取</span>
          <h4>{best ? describe(best) : "未选中，保留现金"}</h4>
          <p>
            前期收益<b>{gain(training?.return_pct ?? null)}</b>
          </p>
          <p>
            前期最大回撤<b>{training ? pct(training.max_drawdown) : "—"}</b>
          </p>
          <small>
            符合条件 {active.eligible} 套
            {active.tied.length > 1 ? " · " + active.tied.length + " 套并列首位" : ""}
          </small>
        </article>
        <div className="walk-gap">
          <ArrowRight aria-hidden />
          间隔 1 个月
        </div>
        <article>
          <span>{span(base.start, base.end)} · 验证</span>
          <h4>期末 {money(next?.ending ?? 100000)}</h4>
          <p>
            验证期净收益<b>{gain(next?.return_pct ?? 0)}</b>
          </p>
          <p>
            验证期最大回撤<b>{pct(next?.max_drawdown ?? 0)}</b>
          </p>
          <small>{active.rank ? "同期净收益排名 " + active.rank + " / " + count : "现金不计息"}</small>
        </article>
        <article>
          <span>与四等份月调比较</span>
          <h4>
            所选方案
            {active.gap === 0 ? "持平" : (active.gap > 0 ? "领先 " : "落后 ") + money(Math.abs(active.gap))}
          </h4>
          <p>
            对照收益<b>{gain(base.return_pct)}</b>
          </p>
          <p>
            对照最大回撤<b>{pct(base.max_drawdown)}</b>
          </p>
          <small>对照期末 {money(base.ending)}</small>
        </article>
      </div>
      {active.tied.length > 1 && (
        <p className="aa-note">
          按方案编号顺序取首位。同分方案在验证期末的金额范围为 {money(active.range[0])} 至{" "}
          {money(active.range[1])}。
        </p>
      )}
      <div className="aa-filters">
        <div>
          <h3>{periods.length} 个互不重叠的验证年度</h3>
          <small>
            点击起投月查看当时的选择。对比四等份，收益领先 {wins} 次，回撤较小 {lower} 次。
          </small>
        </div>
      </div>
      <div className="aa-scroll" tabIndex={0} role="region" aria-label="四个验证年度">
        <table className="aa-table aa-list">
          <thead>
            <tr>
              <th>起投月</th>
              <th>选中方案</th>
              <th>前期收益</th>
              <th>验证收益</th>
              <th>同期四等份</th>
              <th>期末差额（元）</th>
              <th>验证回撤</th>
              <th>收益名次</th>
            </tr>
          </thead>
          <tbody>
            {periods.map((v) => (
              <tr
                key={v.base.start}
                className={v === active ? "selected" : ""}
                onClick={() => open(v.base.start)}
              >
                <th scope="row">
                  <button
                    aria-pressed={v === active}
                    onClick={(e) => {
                      e.stopPropagation()
                      open(v.base.start)
                    }}
                  >
                    {v.base.start.slice(0, 7)}
                  </button>
                </th>
                <td>{v.best ? describe(v.best) : "现金"}</td>
                <td>{gain(v.training?.return_pct ?? null)}</td>
                <td>
                  <b>{gain(v.next?.return_pct ?? 0)}</b>
                </td>
                <td>{gain(v.base.return_pct)}</td>
                <td>
                  {v.gap > 0 ? "+" : ""}
                  {fmt(v.gap)}
                </td>
                <td>{pct(v.next?.max_drawdown ?? 0)}</td>
                <td>{v.rank ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="aa-note">
        {rule === "capped" && (equal ? "加上 10% 门槛后，全部起点的选择均未改变。" : "")}
        {rule === "capped" && "验证期间仍有 " + breach + " 次最大跌幅超过 10%。"}
        逐月移动起点，共 {series.length} 次，其中 {series.filter((x) => x.gap > 0).length}{" "}
        次收益领先四等份，包含上表。相邻窗口重叠 11
        个月，不能视为独立试验。各期从空仓开始，不可连乘。这段历史在此前研究中用过，本项不计入预设检验。
      </p>
    </section>
  )
}
