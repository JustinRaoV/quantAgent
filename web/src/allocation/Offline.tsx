/* Standalone reader for the public study. Uses the same views as the desk, without a session. */
import { useState } from "react"
import { createRoot } from "react-dom/client"
import { ArrowRight, ArrowRightLeft, BookOpen, Download, Moon, Sun } from "lucide-react"
import "../theme.css"
import "../style.css"
import "../chartWindow.css"
import "../shell.css"
import "./allocation.css"
import "./offline.css"
import { Button, IconButton } from "../ui"
import { fmt, money, pct } from "../core/format"
import { Brief, hasBrief } from "./Brief"
import { Selector } from "./Selector"
import { Topics } from "../Topics"
import { Performance } from "./Chart"
import { Exposure } from "./Exposure"
import { Table, Matrix, Stocks, Accounting, MonthGrid } from "./Compare"
import { Evidence, Method } from "./Evidence"
import { Sensitivity } from "./Sensitivity"
import { Tradeoff } from "./Tradeoff"
import { Export } from "./Actions"
import {
  anchor,
  describe,
  diff,
  gain,
  type groups,
  label,
  periods,
  spans,
  weight,
  yuan,
  reportControl,
  splitCash,
  type SplitRow,
  type Freq,
  type Recorded,
  type Span,
} from "./model"
import mark from "../mark.svg"

type Public = Recorded & {
  grids: Record<string, SplitRow[]>
  source: {
    days: number
    etfs: number
    stocks: number
    delisted: number
    retired_etfs: number
    finance: { reports: number; versions: number }
  }
}
const data = JSON.parse(document.getElementById("study")!.textContent!) as Public
const { report, grids, source } = data
const { rows, tests } = report
const menu = [
  "研究结论",
  "方案对比",
  "风险收益",
  "调仓周期",
  "选股检验",
  "组合比例",
  "持仓归因",
  "样本外验证",
  "起投与成交",
] as const
type Tab = (typeof menu)[number]
type Select = (key: string) => void

function Blends({ current, go }: { current: string; go: Select }) {
  const [key, set] = useState(grids[current] ? current : "satellite")
  const item = rows[key]
  const combo = data.templates[key]
  if (!("sleeves" in combo)) return null
  const [a, b] = combo.sleeves
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>10 万元由两条策略分别管理</h3>
          <small>全程独立回放。两端是单条策略，标蓝为预设。其他比例属于事后检查。</small>
        </div>
        <select aria-label="选择双策略组合" value={key} onChange={(e) => set(e.target.value)}>
          {data.catalog
            .filter((x) => x.parts)
            .map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
        </select>
      </div>
      <div className="of-key">
        <b>{a.study.name}</b>
        <b>{b.study.name}</b>
        <Button tone="link" onClick={() => go(key)}>
          查看预设净值
          <ArrowRight />
        </Button>
      </div>
      <div className="aa-scroll" tabIndex={0} role="region" aria-label="比例对照">
        <table className="aa-table">
          <thead>
            <tr>
              <th>期初分配</th>
              <th>期末资产</th>
              <th>累计净收益</th>
              <th>最大回撤</th>
              <th>平均现金</th>
              <th>策略一 / 策略二现金</th>
              <th>模拟成交</th>
              <th>交易成本</th>
            </tr>
          </thead>
          <tbody>
            {grids[key].map((cell) => {
              const x = cell.weight
              return (
                <tr key={x} className={+a.weight === x ? "selected" : ""}>
                  <th>
                    {weight(x)} / {weight(100 - x)}
                    <div className="of-ratio">
                      <span style={{ width: x + "%" }} />
                    </div>
                  </th>
                  {cell.error ? (
                    <td colSpan={7}>{cell.error}</td>
                  ) : (
                    <>
                      <td>{yuan(cell.ending)}</td>
                      <td>{gain(cell.return_pct)}</td>
                      <td>{pct(cell.max_drawdown)}</td>
                      <td>{pct(cell.cash)}</td>
                      <td>{splitCash(cell.cash_by_strategy)}</td>
                      <td>
                        {cell.trades} 笔 {cell.inactive.length > 0 && "含未交易策略"}
                      </td>
                      <td>{money(cell.trade_cost)}</td>
                    </>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="aa-note">
        {describe(data, item)}
        各策略的平均现金含应收，按自身每日资产计算。每个账户按自己的可用现金向下取整，最低佣金分别计收。组合收益不能直接用满额回测的收益加权代替。
      </p>
    </>
  )
}

const thesis = hasBrief(report)
function Reader() {
  const [dark, toggle] = useState(false)
  const [tab, change] = useState<Tab>(thesis ? menu[0] : "方案对比")
  const [id, select] = useState(anchor)
  const [other, control] = useState("weather.monthly")
  const [span, time] = useState<Span>("full")
  const [freq, period] = useState<Freq>("monthly")
  const [filter, setFilter] = useState<keyof typeof groups | "focus">("focus")
  const [modal, show] = useState<"methods" | "export">()
  const { paths, calendar } = report
  const row = rows[id],
    ref = rows[other]
  const a = row[span],
    b = ref[span]
  const focus = (el: string) => requestAnimationFrame(() => document.getElementById(el)?.scrollIntoView())
  function choose(key: string) {
    if (key === other) control(id)
    select(key)
    const fr = rows[key].frequency
    if (fr && fr !== "once") period(fr)
    focus("top")
  }
  function compare(key: string) {
    if (id === key) {
      choose(other)
      return
    }
    control(key)
    focus("top")
  }
  function frequency(f: Freq) {
    period(f)
    const k = row.family + "." + f
    if (rows[k] && (tab !== "选股检验" || row.group === "stock")) {
      if (other === k) control(id)
      select(k)
    }
  }
  function go(key: string) {
    time("full")
    control(reportControl(key))
    select(key)
    const v = rows[key].frequency
    if (v && v !== "once") period(v)
    focus("top")
  }
  function visit(t: Tab) {
    change(t)
    focus("explore")
  }
  const props = { data, id, other, span, freq, choose, compare, frequency }
  return (
    <div className="of-reader aa">
      <header id="top" className="of-top">
        <div>
          <img src={mark} alt="" width="28" height="28" />
          <b>QuantAgent</b>
          <span>个人投研</span>
        </div>
        <div>
          <Button tone="quiet" onClick={() => show("methods")}>
            <BookOpen />
            方法与来源
          </Button>
          <IconButton title="导出模拟数据" onClick={() => show("export")}>
            <Download />
          </IconButton>
          <IconButton
            title={dark ? "浅色模式" : "深色模式"}
            onClick={() => {
              document.documentElement.dataset.theme = dark ? "light" : "dark"
              toggle(!dark)
            }}
          >
            {dark ? <Sun /> : <Moon />}
          </IconButton>
        </div>
      </header>
      <div className="of-heading">
        <div>
          <h1>10 万元资产配置研究</h1>
          <p>
            {a.start} 至 {a.end}　·　每日估值　·　已扣模拟成本
          </p>
        </div>
        <button onClick={() => visit("样本外验证")}>
          {data.catalog.length} 个方案　·　{tests.contrasts} 组收益检验，{tests.passed} 组通过
          <ArrowRight />
        </button>
      </div>
      <section className="aa-hero" aria-label="历史业绩">
        <Performance
          candidate={{
            name: row.name === ref.name ? label(row) : row.name,
            result: a,
            path: paths[id][span],
          }}
          baseline={{
            name: row.name === ref.name ? label(ref) : ref.name,
            result: b,
            path: paths[other][span],
          }}
          dates={calendar[span]}
          controls={
            <div className="aa-top">
              <div className="aa-selectors">
                <Selector data={data} value={id} select={choose} caption="主方案" span={span} />
                <button title="交换主方案和对照" aria-label="交换主方案和对照" onClick={() => choose(other)}>
                  <ArrowRightLeft />
                </button>
                <Selector data={data} value={other} select={compare} caption="对照方案" span={span} />
              </div>
              <div className="segments aa-windows" role="group" aria-label="展示区间">
                {periods.map((k) => (
                  <button key={k} aria-pressed={k === span} onClick={() => time(k)}>
                    {spans[k]}
                  </button>
                ))}
              </div>
            </div>
          }
        />
        <Exposure data={data} result={a} inspect={() => visit("持仓归因")} />
      </section>
      <div className="aa-caption of-caption">
        <span>{describe(data, row)}</span>
        <b>
          相较对照，年化收益 {diff((a.cagr ?? 0) - (b.cagr ?? 0))} 点，最大跌幅{" "}
          {diff(b.max_drawdown - a.max_drawdown)} 点
        </b>
      </div>
      <section id="explore" className="aa-detail">
        <div className="aa-detail-head">
          <Topics
            label="研究内容"
            className="aa-nav"
            items={menu.filter((v) => v !== "研究结论" || thesis)}
            value={tab}
            select={change}
          />
        </div>
        {tab === "研究结论" && (
          <Brief
            data={data}
            go={go}
            detail={(v) => {
              period("monthly")
              time("full")
              if (v === "起投与成交") {
                select(anchor)
                control("weather.monthly")
              }
              visit(v)
            }}
          />
        )}
        {tab === "方案对比" && <Table props={props} filter={filter} setFilter={setFilter} />}
        {tab === "风险收益" && <Tradeoff {...props} />}
        {tab === "调仓周期" && <Matrix {...props} />}
        {tab === "选股检验" && <Stocks {...props} />}
        {tab === "组合比例" && <Blends current={id} go={go} />}
        {tab === "持仓归因" && (
          <>
            <Accounting data={data} result={a} />
            <div className="aa-filters">
              <h3>月度净收益（%）</h3>
            </div>
            <MonthGrid s={a} />
          </>
        )}
        {tab === "样本外验证" && (
          <Evidence data={data} id={id} other={other} span={span} explain={() => show("methods")} />
        )}
        {tab === "起投与成交" && <Sensitivity data={data} id={id} other={other} />}
      </section>
      <footer>
        <p>曾查看过历史样本。分期重放、成本压力和多重比较校正都不能替代未见过的未来行情。</p>
        <p>
          本机历史库含 {fmt(source.stocks, 0)} 只股票、{fmt(source.etfs, 0)} 只 ETF，其中已退市股票{" "}
          {source.delisted} 只、已退出 ETF {source.retired_etfs} 只。财报 {fmt(source.finance.reports, 0)}{" "}
          份。配置研究仅使用指定标的和符合规则的沪深主板股票。
        </p>
        <p>本页可离线阅读，点击来源链接时才会访问外部网站。研究编号 {report.id.slice(0, 16)}。</p>
      </footer>
      {modal === "methods" && <Method data={data} close={() => show(undefined)} />}
      {modal === "export" && (
        <Export data={data} id={id} other={other} span={span} close={() => show(undefined)} />
      )}
    </div>
  )
}

createRoot(document.getElementById("reader")!).render(<Reader />)
