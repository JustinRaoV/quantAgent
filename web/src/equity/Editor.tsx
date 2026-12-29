import { useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  CircleHelp,
  ListFilter,
  Plus,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { fmt } from "../core/format"
import { Button, IconButton } from "../ui"
import { even, PolicyControls } from "./PolicyControls"
import { FactorList, Limits, Neutral } from "./FactorControls"
import {
  appendFixed,
  boards,
  equal,
  factor,
  features,
  fit,
  fixedSum,
  frequencies,
  left,
  openingDate,
  name,
  presets,
  type Anchor,
  type Asset,
  type Assets,
  type Edition,
  type Feature,
  type Selector,
  type Study,
} from "./model"
import { Numeric, numberInput, Picker, Dates } from "./Inputs"
import { Pool, Execution } from "./RuleSettings"

type Popup = "pool" | "factors" | "add" | "benchmark" | "cost"

export function Editor({
  s,
  research,
  assets,
  edition,
  list,
  edit,
  reset,
  run,
  busy,
  invalid,
  dirty,
}: {
  s: Study
  research: (key?: Feature) => void
  assets: Assets
  edition: Edition
  list: Asset[]
  edit: (s: Study) => void
  reset: () => void
  run: () => void
  busy: boolean
  invalid: string
  dirty: boolean
}) {
  const [popup, open] = useState<Popup>()
  const [last, remember] = useState<{
    model: Selector
    notBefore?: string | null
    original: Anchor[]
    scaled: Anchor[]
    amount: number
  }>()
  const close = () => open(undefined)
  const sel = s.selector,
    remaining = left(s),
    total = fixedSum(s)
  const patch = (updates: Partial<Study>) => edit({ ...s, ...updates })
  const choose = (updates: Partial<Selector>) => sel && patch({ selector: { ...sel, ...updates } })
  const symbols = s.fixed.map((a) => a.symbol)
  const changeMode = () => {
    if (sel) {
      const scaled = fit(s.fixed, budget)
      remember({ model: sel, notBefore: s.not_before, original: s.fixed, scaled, amount: total })
      patch({ selector: null, not_before: undefined, fixed: scaled })
      if (!symbols.length) open("add")
    } else {
      const restore = last && last.scaled === s.fixed && last.amount < budget
      patch({
        selector: last?.model ?? presets(edition)[0].selector,
        not_before: last?.notBefore,
        fixed: restore
          ? last.original
          : fit(s.fixed, Math.min(last?.amount || budget / 2, Math.max(0, budget - 0.01))),
      })
    }
  }
  const add = (values: string[]) => {
    if (popup === "benchmark") patch({ benchmark: values[0] ?? null })
    else patch({ fixed: even(s.rule) ? equal([...symbols, ...values], total) : appendFixed(s, values) })
    close()
  }
  const sum = sel?.factors.reduce((v, f) => v + Number(f.weight), 0) || 0
  const budget = 100 - Number(s.reserve_pct)
  const boardText =
    sel?.boards.length === 4
      ? "沪深全板块"
      : sel?.boards.slice().sort().join() === boards.slice(0, 2).sort().join()
        ? "沪深主板"
        : sel?.boards.join("、")
  return (
    <div className="card eq-editor" id="eq-editor">
      <div className="eq-editor-heading eq-between">
        <h2>
          <SlidersHorizontal />
          策略参数
        </h2>
        <div className="eq-menu">
          {sel && (
            <Button
              tone="link"
              disabled={busy}
              onClick={() => document.getElementById("eq-rules")?.scrollIntoView({ block: "nearest" })}
            >
              编辑因子
            </Button>
          )}
          <Button tone="link" disabled={busy} onClick={() => open("cost")}>
            费用
          </Button>
          <Button tone="link" disabled={!dirty || busy} onClick={reset}>
            <RotateCcw />
            还原
          </Button>
        </div>
      </div>
      <div className="eq-form" tabIndex={0} role="region" aria-label="回测配置">
        <fieldset disabled={busy}>
          <section>
            <div className="eq-mode segments">
              <button aria-pressed={!!sel} onClick={() => !sel && changeMode()}>
                多因子选股
              </button>
              <button aria-pressed={!sel} onClick={() => sel && changeMode()}>
                固定配比
              </button>
            </div>
            <div className="eq-fields">
              <div className="eq-field">
                <b>初始本金</b>
                <Numeric
                  label="初始本金"
                  value={s.capital}
                  change={(v) => patch({ capital: v })}
                  min={0.01}
                  max={1e8}
                  unit="元"
                />
              </div>
              <label className="eq-field">
                <b>调仓频率</b>
                <select
                  aria-label="调仓频率"
                  value={s.frequency}
                  onChange={(e) => patch({ frequency: e.target.value as Study["frequency"] })}
                >
                  {Object.entries(frequencies).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <Dates s={s} rules={[s]} assets={assets} edition={edition} patch={patch} />
          </section>
          <section>
            <div className="eq-between">
              <h3>资金分配</h3>
              <Button tone="link" disabled={s.fixed.length >= 20} onClick={() => open("add")}>
                <Plus />
                {s.rule ? "候选 ETF" : "股票或 ETF"}
              </Button>
            </div>
            {(s.rule ||
              (s.fixed.length >= 2 && s.fixed.every((x) => assets.get(x.symbol)?.kind === "etf"))) && (
              <PolicyControls s={s} patch={patch} />
            )}
            <div className="eq-track" aria-hidden="true">
              <i style={{ width: (sel ? Math.max(0, remaining) : 0) + "%" }} />
              <i style={{ width: total + "%" }} />
            </div>
            <div className="eq-allocation">
              {sel && (
                <span>
                  选股 <b>{fmt(remaining, 2, 0)}%</b>
                </span>
              )}
              <span>
                {s.rule ? "动态池" : "固定"} <b>{fmt(total, 2, 0)}%</b>
              </span>
              <span>
                现金 <b>{fmt(s.reserve_pct, 2, 0)}%</b>
              </span>
            </div>
            {s.fixed.map((a, i) => (
              <div className="eq-anchor" key={a.symbol}>
                <div>
                  <b title={name(assets, a.symbol)}>{name(assets, a.symbol)}</b>
                  <small>{a.symbol}</small>
                </div>
                {even(s.rule) ? (
                  <b className="eq-even">{fmt(a.weight, 2, 0)}%</b>
                ) : (
                  <Numeric
                    label={a.symbol + (s.rule ? " 候选预算" : " 固定权重")}
                    value={a.weight}
                    change={(weight) =>
                      patch({ fixed: s.fixed.map((x, k) => (i === k ? { ...a, weight } : x)) })
                    }
                    unit="%"
                    max={100}
                  />
                )}
                <IconButton
                  disabled={!!s.rule && s.fixed.length <= 2}
                  title={"移除 " + a.symbol}
                  onClick={() => {
                    const rest = s.fixed.filter((x) => x.symbol !== a.symbol)
                    patch({
                      fixed: even(s.rule)
                        ? equal(
                            rest.map((x) => x.symbol),
                            total,
                          )
                        : sel
                          ? rest
                          : fit(rest, budget),
                    })
                  }}
                >
                  <X />
                </IconButton>
              </div>
            ))}
            {s.fixed.map((t) => {
              const a = assets.get(t.symbol)
              if (!a?.exit || a.exit > s.end || a.exit <= s.start) return null
              return (
                <p key={a.symbol} className="eq-note eq-termination">
                  {a.symbol} 于 {a.exit} 终止上市。
                  {a.conversion
                    ? "按公告转入 " + a.conversion.successor + "。"
                    : a.kind === "stock"
                      ? "持有至退市按零回收模拟。"
                      : a.payments
                        ? "已核清 " + a.payments + " 笔清算分配。"
                        : "未核清单位清算款或转换，若届时仍持有将中止回放。"}
                  {a.exit_source && (
                    <a href={a.exit_source} target="_blank" rel="noopener noreferrer">
                      终止公告 ↗
                    </a>
                  )}
                </p>
              )
            })}
            <div className="eq-anchor eq-reserve">
              <div>
                <b>预留现金</b>
              </div>
              <Numeric
                label="预留现金"
                value={s.reserve_pct}
                change={(reserve_pct) =>
                  patch(
                    even(s.rule)
                      ? {
                          reserve_pct,
                          fixed: equal(
                            symbols,
                            Math.max(0, 100 - Number(reserve_pct) - (sel ? remaining : 0)),
                          ),
                        }
                      : { reserve_pct },
                  )
                }
                unit="%"
                max={100}
              />
              <span title="未成交金额会继续留在现金中" className="eq-caption-icon">
                <CircleHelp />
              </span>
            </div>
            {sel && even(s.rule) && (
              <div className="eq-anchor">
                <b>ETF 总预算</b>
                <Numeric
                  label="ETF 总预算"
                  value={total}
                  change={(v) => patch({ fixed: equal(symbols, Number(v)) })}
                  max={budget}
                  unit="%"
                />
              </div>
            )}
            {!sel && (
              <div className="eq-between">
                <small>增删按原比例调整</small>
                <div className="eq-menu">
                  {remaining !== 0 && (
                    <Button
                      tone="link"
                      disabled={!symbols.length}
                      onClick={() => patch({ fixed: fit(s.fixed, budget) })}
                    >
                      按比例填满
                    </Button>
                  )}
                  <Button
                    tone="link"
                    disabled={!symbols.length}
                    onClick={() => patch({ fixed: equal(symbols, budget) })}
                  >
                    恢复等权
                  </Button>
                </div>
              </div>
            )}
          </section>
          {sel && (
            <section id="eq-rules">
              <div className="eq-between">
                <h3>选股规则</h3>
                <Button tone="link" onClick={() => open("pool")}>
                  <ListFilter />
                  股票池
                </Button>
              </div>
              <button className="eq-pool" onClick={() => open("pool")}>
                <span>
                  <b>
                    {boardText}
                    {sel.affordable ? " · 预算筛选" : ""}
                  </b>
                  <small>
                    {sel.exclude_st ? "剔除 ST · " : ""}上市 ≥ {sel.min_age} 日 · 日均 ≥{" "}
                    {fmt(sel.min_amount, 2, 0)} 万
                  </small>
                </span>
                <ChevronRight />
              </button>
              <div className="eq-fields">
                <div className="eq-field">
                  <b>持股只数</b>
                  <Numeric
                    label="持股只数"
                    value={sel.count}
                    change={(v) => choose({ count: numberInput(v) })}
                    unit="只"
                    min={1}
                    max={30}
                    integer
                  />
                </div>
                <label className="eq-field">
                  <b>分配方式</b>
                  <select
                    aria-label="选股分配方式"
                    value={sel.weighting}
                    onChange={(e) => choose({ weighting: e.target.value as Selector["weighting"] })}
                  >
                    <option value="equal">等权</option>
                    <option value="inverse_vol">波动率倒数</option>
                  </select>
                </label>
              </div>
              <Limits s={sel} change={choose} add={() => research()} />
              <Neutral s={sel} change={choose} />
              <div className="eq-between">
                <b>再评分 · 权重</b>
                <Button tone="link" onClick={() => open("factors")}>
                  <Plus />
                  选择因子
                </Button>
              </div>
              {sel.factors.map((f, i) => {
                const high = f.direction === "high",
                  label = features[f.field][0]
                const update = (changes: Partial<typeof f>) =>
                  choose({ factors: sel.factors.map((v, k) => (k === i ? { ...v, ...changes } : v)) })
                return (
                  <div key={f.field} className="eq-factor">
                    <button
                      className="eq-f-name"
                      onClick={() => research(f.field)}
                      title={features[f.field][2]}
                    >
                      {label}
                    </button>
                    <button
                      className="eq-dir"
                      title={high ? "偏好高值，点击切换" : "偏好低值，点击切换"}
                      aria-label={label + (high ? " 高值优先" : " 低值优先")}
                      onClick={() => update({ direction: high ? "low" : "high" })}
                    >
                      {high ? <ArrowUp /> : <ArrowDown />}
                      {high ? "高" : "低"}
                    </button>
                    <Numeric
                      label={label + " 权重"}
                      value={f.weight}
                      change={(weight) => update({ weight })}
                      max={100}
                      min={0.01}
                    />
                    <IconButton
                      title={"删除" + label}
                      disabled={sel.factors.length === 1}
                      onClick={() => choose({ factors: sel.factors.filter((x) => x !== f) })}
                    >
                      <X />
                    </IconButton>
                  </div>
                )
              })}
              <small>
                权重按比例折算
                {sum !== 100 && sum > 0
                  ? " · " + sel.factors.map((f) => fmt((+f.weight / sum) * 100, 1, 0) + "%").join(" / ")
                  : " · 同分取平均百分位"}
              </small>
            </section>
          )}
          <section>
            <button className="eq-between eq-setting" onClick={() => open("benchmark")}>
              <b>对照基准</b>
              <span>
                {s.benchmark ? name(assets, s.benchmark) : "无"}
                <ChevronRight />
              </span>
            </button>
            <button className="eq-between eq-setting" onClick={() => open("cost")}>
              <b>
                <Settings2 />
                成交与费用
              </b>
              <span>
                佣金 {s.fee_bps} · 滑点 {s.slippage_bps} bp
                <ChevronRight />
              </span>
            </button>
          </section>
        </fieldset>
      </div>
      <div className="eq-run">
        {invalid && (
          <p className="eq-warn" role="alert">
            {invalid}
          </p>
        )}
        <Button tone="solid" busy={busy} disabled={!!invalid} onClick={run}>
          {busy ? "正在计算" : "运行回测"}
        </Button>
      </div>
      {popup === "pool" && sel && (
        <Pool
          s={sel}
          budget={(+s.capital * remaining) / 100 / sel.count}
          close={close}
          change={(selector) => {
            patch({ selector })
            close()
          }}
        />
      )}
      {popup === "factors" && sel && (
        <FactorList
          s={sel}
          ready={!!edition.financial}
          research={(k) => {
            close()
            research(k)
          }}
          close={close}
          choose={(key) => {
            choose({ factors: [...sel.factors, factor(key)] })
            close()
          }}
        />
      )}
      {(popup === "add" || popup === "benchmark") && (
        <Picker
          list={s.rule && popup === "add" ? list.filter((x) => x.kind === "etf") : list}
          etfOnly={!!s.rule && popup === "add"}
          date={openingDate(edition, s.start, popup === "benchmark")}
          chosen={popup === "add" ? symbols : []}
          benchmark={popup === "benchmark"}
          close={close}
          pick={add}
        />
      )}
      {popup === "cost" && (
        <Execution
          study={s}
          close={close}
          change={(value) => {
            edit(value)
            close()
          }}
        />
      )}
    </div>
  )
}
