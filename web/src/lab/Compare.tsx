import { useEffect, useState } from "react"
import { ArrowLeft, ChartSpline } from "lucide-react"
import { api, err } from "../core/http"
import { money, pct } from "../core/format"
import { Button, Hint } from "../ui"
import {
  distribute,
  frequencies,
  modes,
  ruleText,
  template,
  type Part,
  type Study,
  type Result,
  type Snapshot,
  type Mode,
} from "./model"

export function checkComparison(base: Result, other: Result) {
  if (
    other.sources.some((s) =>
      base.sources.some((b) => b.symbol === s.symbol && b.fingerprint !== s.fingerprint),
    )
  ) {
    throw new Error("本机行情有变动，请刷新页面并重新回测后再比较。")
  }
  if (other.sessions !== base.sessions || other.curve.some((p, i) => p.day !== base.curve[i].day)) {
    throw new Error("双方交易日不一致，请选择共同的回测区间或相同的标的池。")
  }
}
function held(p: Part): Part {
  return {
    ...p,
    mode: "hold",
    band_scope: undefined,
    targets: p.mode === "momentum" ? distribute(p.targets) : p.targets,
  }
}
export function passive(s: Study): Study {
  if (s.parts.length > 1) return { ...s, name: "子策略分别持有", parts: s.parts.map(held) }
  const name = s.parts[0].mode === "momentum" ? "同标的等权持有" : "同权重买入持有"
  return { ...s, name, parts: [{ ...held(s.parts[0]), name }] }
}
function controls({ study: s, result: r }: Snapshot) {
  const same = { ...s, start: r.start, end: r.end }
  if (s.parts.length > 1) {
    const variants: Study[] = s.parts.map((p) => ({ ...same, name: p.name, parts: [{ ...p, weight: 100 }] }))
    if (s.parts.some((p) => p.mode !== "hold")) variants.push(passive(same))
    return variants
  }
  const p = s.parts[0]
  return (Object.keys(modes) as Mode[])
    .filter((mode) => mode !== p.mode)
    .map((mode) => {
      const name = modes[mode]
      const targets = mode === "momentum" ? p.targets.map((t) => ({ ...t, weight: null })) : held(p).targets
      const part = { ...template(mode), name, targets, frequency: p.frequency }
      return { ...same, name, parts: [part] }
    })
}
function caption(study: Study, multi: boolean) {
  if (study.parts.length > 1) return study.parts.length + " 条策略 · 分别持仓"
  const p = study.parts[0]
  if (multi) return ruleText(p)
  switch (p.mode) {
    case "ma":
      return p.lookback + " 日均线"
    case "momentum":
      return "近 " + p.lookback + " 日 · 前 " + p.top + " 只"
    case "band":
      return (p.band_scope === "asset" ? "逐项偏离 " : "整组偏离 ") + p.band_pct + " 个百分点"
    case "hold":
      return "仅期初建仓"
    default:
      return frequencies[p.frequency]
  }
}
type Row = { study: Study; result?: Result; error?: string }
export const comparisonLabel = (multi: boolean) => (multi ? "比较子策略独立表现" : "对比六种规则")

export function Compare({
  snapshot,
  stale,
  select,
  back,
}: {
  snapshot: Snapshot
  stale: boolean
  select: (row: Snapshot) => void
  back: () => void
}) {
  const [options] = useState(() => controls(snapshot))
  const [rows, setRows] = useState<Row[]>([])
  const { study: s, result: r } = snapshot
  const multi = s.parts.length > 1
  useEffect(() => {
    let active = true
    const compare = async () => {
      // Run serially on existing public data only. No holdings, I/O to providers or saved edits.
      for (const study of options) {
        if (!active) return
        let next: Row
        try {
          if (study.parts[0].mode === "momentum" && study.parts[0].targets.length < 2)
            throw new Error("动量轮动至少需要两只 ETF")
          const result = await api<Result>("lab/backtest", study)
          checkComparison(r, result)
          next = { study, result }
        } catch (e) {
          next = { study, error: err(e) }
        }
        if (active) setRows((prev) => [...prev, next])
      }
    }
    void compare()
    return () => {
      active = false
    }
  }, [r, options])
  return (
    <div className="stack controls">
      <div className="row spread wrapline">
        <strong>
          {money(s.capital)} · {r.sessions} 个交易日
        </strong>
        <small>
          佣金 {s.fee_bps} bp · 最低 {money(s.min_fee)} · 滑点 {s.slippage_bps} bp
        </small>
      </div>
      {stale && <Hint kind="warn">本机行情已更新，请关闭并重新回测。</Hint>}
      <div className="comparison-grid" aria-busy={rows.length < options.length}>
        <div aria-hidden="true">
          <span>对照方案</span>
          <span>累计收益</span>
          <span>最大回撤</span>
          <span>成交笔数</span>
          <span>交易成本</span>
        </div>
        {[snapshot, ...options.map((study, i): Row => rows[i] ?? { study })].map(
          ({ study, result, error }: Row, i) => {
            const part = study.parts[0]
            const name = i === 0 ? (multi ? s.name : modes[part.mode]) : study.name
            const a = result?.stats
            return (
              <div key={i} className={i === 0 ? "base-control" : "test-control"}>
                <div>
                  <b>{name}</b>
                  <small>{caption(study, multi)}</small>
                </div>
                {a && result ? (
                  <>
                    <span data-label="累计收益" className={a.return_pct < 0 ? "negative" : "positive"}>
                      <i className="sr-only">累计收益</i>
                      {pct(a.return_pct)}
                    </span>
                    <span data-label="最大回撤">
                      <i className="sr-only">最大回撤</i>
                      {pct(a.max_drawdown)}
                    </span>
                    <span data-label="成交笔数">
                      <i className="sr-only">成交笔数</i>
                      {a.trade_count}
                    </span>
                    <span data-label="交易成本">
                      <i className="sr-only">交易成本</i>
                      {money(a.trade_cost)}
                    </span>
                    {i === 0 ? (
                      <b className="control-tag">当前</b>
                    ) : (
                      <Button
                        tone="link"
                        aria-label={"叠加" + name + "曲线"}
                        disabled={stale}
                        onClick={() => select({ study, result })}
                      >
                        <ChartSpline />
                        叠加
                      </Button>
                    )}
                  </>
                ) : (
                  <small className={error ? "warning-text" : ""}>{error || "计算中…"}</small>
                )}
              </div>
            )
          },
        )}
      </div>
      <p className="small">
        {multi
          ? "每条子策略分别独立使用全部本金，保留原有的标的、频率和规则。组合按原比例拆分本金，每条策略独立计费。子策略分别持有时，动量池改为等权买入并持有。"
          : "使用当前 " +
            s.parts[0].targets.length +
            " 只 ETF，除买入持有外均" +
            frequencies[s.parts[0].frequency] +
            "检查。" +
            (s.parts[0].mode === "momentum"
              ? "固定权重对照采用全部候选等权。"
              : "固定权重对照沿用当前配比。") +
            "动量轮动只买入涨幅为正的标的，每个名额等权，空缺留现金。"}
      </p>
      <div className="row spread wrapline">
        <Button tone="quiet" onClick={back}>
          <ArrowLeft />
          其他对比方案
        </Button>
        <small>叠加只改变图表与绩效对比，保留当前参数。</small>
      </div>
    </div>
  )
}
