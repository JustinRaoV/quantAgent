import { Detach, backtestSnapshot } from "../DetachedChart"
import { useChartWindow } from "../ChartWindow"
import { useMemo, useState, type ReactNode } from "react"
import type { BasketSnapshot, BasketResult } from "./basket"
import { ArrowUpRight, Bot, ChevronDown, Download, GitCompareArrows, X } from "lucide-react"
import { fmt, money, pct } from "../core/format"
import { Button, IconButton } from "../ui"
import { Curve } from "../lab/Chart"
import { frequencies, name, percent, tone, type Assets, type Balance, type Snapshot } from "./model"

function Exposure({ series, select }: { series: Balance[]; select: (day: string) => void }) {
  const [hover, point] = useState<number>()
  const zones = useMemo(() => {
    const weights = (p: Balance) =>
      +p.value ? [+p.stock / +p.value, (+p.stock + +p.etf) / +p.value] : [0, 0]
    return [1, 0].map(
      (n) =>
        "0,240 " +
        series
          .map(
            (p, i) =>
              ((i / (series.length - 1)) * 1000).toFixed(1) + "," + (240 - weights(p)[n] * 240).toFixed(2),
          )
          .join(" ") +
        " 1000,240",
    )
  }, [series])
  const last = series.length - 1,
    focus = Math.min(hover ?? last, last)
  const p = series[focus]
  return (
    <div className="eq-exposure-wrap">
      <div
        className="eq-exposure"
        role="slider"
        aria-label="逐日仓位，左右键查看"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={focus}
        aria-valuetext={p.day + " 股票 " + money(p.stock) + " ETF " + money(p.etf)}
        onKeyDown={(e) => {
          if (e.key === "Enter") select(p.day)
          if (e.key === "Home" || e.key === "End") {
            e.preventDefault()
            point(e.key === "Home" ? 0 : last)
          }
          if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
            e.preventDefault()
            point(
              Math.min(last, Math.max(0, focus + (e.key === "ArrowLeft" ? -1 : 1) * (e.shiftKey ? 20 : 1))),
            )
          }
        }}
        onPointerMove={(e) =>
          point(
            Math.min(
              last,
              Math.max(
                0,
                Math.round(
                  ((e.clientX - e.currentTarget.getBoundingClientRect().left) / e.currentTarget.clientWidth) *
                    last,
                ),
              ),
            ),
          )
        }
        onPointerLeave={() => point(undefined)}
        onClick={() => select(p.day)}
      >
        <svg viewBox="0 0 1000 240" preserveAspectRatio="none" aria-hidden="true">
          {zones.map((a, i) => (
            <polygon points={a} fill={i === 1 ? "var(--solid)" : "var(--cyan)"} key={i} opacity=".85" />
          ))}
          {[60, 120, 180].map((y) => (
            <line
              key={y}
              x1="0"
              x2="1000"
              y1={y}
              y2={y}
              stroke="var(--surface)"
              strokeDasharray="4 4"
              opacity=".6"
            />
          ))}
          <line
            x1={(focus / last) * 1000}
            x2={(focus / last) * 1000}
            y1="0"
            y2="240"
            stroke="var(--ink)"
            strokeWidth="1"
          />
        </svg>
        <span
          className="eq-exposure-pop"
          style={{ left: focus / last < 0.55 ? "auto" : "8px", right: focus / last < 0.55 ? "8px" : "auto" }}
        >
          <b>{p.day}</b>
          {[
            ["股票", +p.stock],
            ["ETF", +p.etf],
            ["现金及应收", +p.cash + +p.receivable],
          ].map(([label, x]) => (
            <span key={label}>
              {label}
              <b>{pct(+p.value ? (+x / +p.value) * 100 : null)}</b>
            </span>
          ))}
        </span>
        {[100, 75, 50, 25, 0].map((x) => (
          <small key={x} style={{ bottom: x + "%" }}>
            {x}%
          </small>
        ))}
      </div>
      <div className="eq-between">
        <small>{series[0].day}</small>
        <small>{series[last].day}</small>
      </div>
    </div>
  )
}
export type AuditTab =
  "选股与调仓" | "因子检验" | "持仓贡献" | "月度收益" | "成交与成本" | "权益事件" | "期末试排"
export function Dashboard({
  snapshot,
  other,
  assets,
  stale,
  select,
  tab,
  library,
  join,
  compare,
  clear,
  exportRun,
  review,
  busy,
  marked,
  example,
  footer,
}: {
  snapshot: Snapshot | BasketSnapshot
  other?: Snapshot | { study: { name: string }; result: BasketResult["members"][number] }
  assets: Assets
  stale: boolean
  example: boolean
  select: (d: string) => void
  tab?: (v: AuditTab) => void
  library: () => void
  join?: () => void
  footer?: ReactNode
  compare: () => void
  clear: () => void
  exportRun: () => void
  review: () => void
  busy: boolean
  marked?: string
}) {
  const stage = useChartWindow()
  const inspect = (day: string) => {
    if (stage.wide) stage.close()
    select(day)
  }
  const [view, set] = useState("收益")
  const { result: r, study: s } = snapshot
  const a = r.stats,
    reference = r.benchmark,
    dd = view === "回撤",
    weights = view === "仓位"
  const hasFixed = "sleeves" in s ? s.sleeves.some((part) => part.study.fixed.length > 0) : s.fixed.length > 0
  const base = s.benchmark ? name(assets, s.benchmark) : ""
  const gap = reference ? a.return_pct - reference.return_pct : null
  const key = dd ? "max_drawdown" : "return_pct"
  const m = [
    [
      "累计收益",
      percent(a.return_pct),
      gap == null ? "含分红与成本" : "较基准 " + (gap > 0 ? "+" : "") + fmt(gap) + " 个百分点",
      tone(a.return_pct),
    ],
    ["年化收益", percent(a.cagr), "按自然日复合年化", ""],
    [
      "最大回撤",
      pct(a.max_drawdown),
      a.trough_day ? "低点 " + a.trough_day : "自初始本金计算",
      tone(a.max_drawdown),
    ],
    ["夏普比率", fmt(a.sharpe), "波动率 " + pct(a.volatility), ""],
    ["期末资产", money(a.ending, "CNY", 0), "本金 " + money(a.initial, "CNY", 0), ""],
  ]
  return (
    <section className="card eq-dash" aria-label="历史回测概览" id={footer ? "basket-dash" : "eq-dash"}>
      <div className="eq-dash-head eq-between">
        <div>
          <button
            className="eq-current"
            title={footer ? "切换或管理组合" : "切换或管理方案"}
            aria-haspopup="dialog"
            onClick={library}
            disabled={busy}
          >
            <span>{s.name}</span>
            <ChevronDown />
          </button>
          <div className="eq-sub">
            <span className="eq-badge">{example ? "示例回测" : "模拟"}</span>
            {r.start} – {r.end}
            <i /> <span className="eq-days">{fmt(r.sessions, 0)} 日</span>
            <i /> {"sleeves" in s ? s.sleeves.length + " 条独立策略" : frequencies[s.frequency]}
            {hasFixed && <span className="eq-hindsight">手选标的有事后偏差</span>}
          </div>
        </div>
        <div className="eq-tools">
          {join && (
            <Button tone="link" disabled={busy || stale} onClick={join}>
              加入组合
            </Button>
          )}
          <Button disabled={busy || stale} onClick={compare}>
            <GitCompareArrows />
            {footer ? "对比子策略" : "对照实验"}
          </Button>
          <Button disabled={busy || stale} onClick={review}>
            <Bot />
            助理复核
          </Button>
          <IconButton disabled={stale} title="导出回测" onClick={exportRun}>
            <Download />
          </IconButton>
        </div>
      </div>
      {stale && (
        <p className="eq-banner" role="status">
          当前结果对应上次运行。参数或行情已改变，请重新回测。
        </p>
      )}
      <dl className="eq-metrics">
        {m.map(([label, value, note, css]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className={css}>
              {value}
              <small>{note}</small>
            </dd>
          </div>
        ))}
      </dl>
      <div className="eq-plot" {...stage.frame}>
        {stage.present(
          <>
            <div className="eq-between eq-plot-head">
              <div className="plot-key">
                {weights ? (
                  <>
                    <span>
                      <i />
                      股票
                    </span>
                    <span>
                      <i className="eq-etf" />
                      ETF
                    </span>
                    <span>
                      <i className="eq-cash" />
                      现金及应收
                    </span>
                  </>
                ) : (
                  <>
                    <span>
                      <i />
                      组合 <b>{percent(a[key])}</b>
                    </span>
                    {reference && (
                      <span title="首日开盘起算，现金分红按除息日收盘再投资，不计交易成本">
                        <i className="key-bench" />
                        {base} <b>{percent(reference[key])}</b>
                      </span>
                    )}
                    {other && (
                      <span>
                        <i className="key-compare" />
                        {other.study.name}
                        <b>{percent(other.result.stats[key])}</b>
                        <IconButton title="移除对照" onClick={clear}>
                          <X />
                        </IconButton>
                      </span>
                    )}
                  </>
                )}
              </div>
              <div className="chart-tools">
                <div className="segments">
                  {["收益", "回撤", "仓位"].map((v) => (
                    <button key={v} aria-pressed={view === v} onClick={() => set(v)}>
                      {v}
                    </button>
                  ))}
                </div>
                {!stage.wide && !weights && (
                  <Detach
                    disabled={stale || busy}
                    snapshot={() => backtestSnapshot(s.name, r, dd, base, other)}
                  />
                )}
                {stage.button}
              </div>
            </div>
            {weights ? (
              <Exposure key={r.run_id} series={r.curve} select={inspect} />
            ) : (
              <Curve
                result={r}
                drawdown={dd}
                other={other}
                base={base}
                selectDay={inspect}
                marked={marked}
                height={stage.height}
              />
            )}
          </>,
          s.name,
          "历史模拟 · " + r.start + " 至 " + r.end,
        )}
      </div>
      {footer ??
        (tab && (
          <div className="eq-dash-foot">
            <button onClick={() => tab("选股与调仓")}>
              调仓检查 <b>{fmt(a.reviews, 0)} 次</b>
            </button>
            <button onClick={() => tab("成交与成本")}>
              成交 <b>{fmt(a.trade_count, 0)} 笔</b>
            </button>
            <button onClick={() => tab("成交与成本")}>
              未执行 <b>{fmt(a.blocked, 0)} 项</b>
            </button>
            <button onClick={() => tab("成交与成本")}>
              总成本 <b>{money(a.trade_cost)}</b>
              <ArrowUpRight />
            </button>
          </div>
        ))}
    </section>
  )
}
