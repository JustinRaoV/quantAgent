import { useState } from "react"
import { Plus, X } from "lucide-react"
import { type Decimal } from "../data"
import { fmt } from "../core/format"
import { Button, IconButton } from "../ui"
import { Execution } from "../equity/RuleSettings"
import { Picker } from "../equity/Inputs"
import { PolicyControls, even } from "../equity/PolicyControls"
import {
  equal,
  fit,
  fixedSum,
  frequencies,
  left,
  openingDate,
  type Catalog,
  type Study,
} from "../equity/model"
import { rebudget, type Basket } from "../equity/basket"
import { ink, title, weight, yuan, type AllocationData } from "./model"

export function BlendWeights({ s, update }: { s: Basket; update: (study: Basket) => void }) {
  const pair = s.sleeves.length === 2
  const set = (i: number, weight: Decimal) =>
    update({
      ...s,
      sleeves: s.sleeves.map((v, j) =>
        i === j
          ? { ...v, weight }
          : pair
            ? { ...v, weight: Math.max(0, +(100 - Number(weight)).toFixed(2)) }
            : v,
      ),
    })
  return (
    <>
      <div className="aa-heading">
        <h3>子策略本金</h3>
        <Button tone="link" onClick={() => update({ ...s, sleeves: rebudget(s.sleeves, true) })}>
          等分
        </Button>
      </div>
      {pair && (
        <div className="aa-edit-row">
          <input
            type="range"
            min={1}
            max={99}
            aria-label="联动调整首条策略比例"
            value={+s.sleeves[0].weight}
            onChange={(e) => set(0, +e.target.value)}
          />
        </div>
      )}
      {s.sleeves.map((x, i) => (
        <div key={i} className="aa-row">
          <span>
            {x.study.name}
            <small>
              {yuan((+s.capital * +x.weight) / 100)} · {frequencies[x.study.frequency]}
            </small>
          </span>
          <label>
            <input
              aria-label={x.study.name + " 比例"}
              type="number"
              min={0.01}
              max={100}
              step=".01"
              value={x.weight}
              onChange={(e) => set(i, e.target.value)}
            />
            %
          </label>
        </div>
      ))}
      <div className="aa-heading">
        <small>仅期初分配。每个策略独立模拟，保留原有周期和费用，互不补充现金。</small>
        {!pair && (
          <Button tone="link" onClick={() => update({ ...s, sleeves: rebudget(s.sleeves) })}>
            归一至 100%
          </Button>
        )}
      </div>
    </>
  )
}
export function Weights({
  s,
  catalog,
  data,
  update,
}: {
  s: Study
  catalog: Catalog
  data: AllocationData
  update: (study: Study) => void
}) {
  const [modal, open] = useState<"add" | "fee">()
  const [editingStock, typeStock] = useState<string>()
  const fixed = s.fixed
  const symbols = fixed.map((x) => x.symbol)
  const remaining = left(s)
  const stock = s.selector ? Math.max(0, remaining) : 0
  const auto = even(s.rule)
  const available = Math.max(0, 100 - stock - Number(s.reserve_pct))
  const patch = (updates: Partial<Study>) => update({ ...s, ...updates })
  const ref = data.templates["stock25.monthly"] as Study
  const spread = (target: number, items = fixed) =>
    auto
      ? equal(
          items.map((x) => x.symbol),
          target,
        )
      : fit(items, target)
  const slide = (k: number, v: number) => {
    const rest = fit(
      fixed.filter((_, i) => i !== k),
      available - v,
    )
    patch({ fixed: fixed.map((x, i) => (k === i ? { ...x, weight: v } : rest[i > k ? i - 1 : i])) })
  }
  const allocation = fixedSum(s)
  return (
    <>
      <div className="aa-two">
        <label>
          调仓周期
          <select
            aria-label="调仓周期"
            value={s.frequency}
            onChange={(e) => patch({ frequency: e.target.value as Study["frequency"] })}
          >
            {Object.entries(frequencies).map(([k, name]) => (
              <option value={k} key={k}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          偏差门槛（百分点）
          <input
            type="number"
            step=".01"
            min="0"
            max="20"
            value={s.drift_pct}
            onChange={(e) => patch({ drift_pct: e.target.value })}
          />
        </label>
      </div>
      <PolicyControls s={s} patch={patch} />
      <div className="aa-heading">
        <h3>{s.rule?.method === "risk_budget" ? "相对风险预算" : auto ? "候选 ETF" : "ETF 权重"}</h3>
        <Button tone="link" onClick={() => open("add")} disabled={fixed.length >= 20}>
          <Plus />
          添加 ETF
        </Button>
      </div>
      <div className="aa-budget-track" aria-hidden="true">
        {fixed.map((x) => (
          <i key={x.symbol} style={{ width: x.weight + "%", background: ink[x.symbol] ?? "var(--muted)" }} />
        ))}
        {s.selector && <i style={{ width: stock + "%", background: ink.stock }} />}
      </div>
      {fixed.map((x, i) => {
        const ticker = x.symbol
        const display = title(data, ticker)
        return (
          <div className="aa-edit-row" key={ticker}>
            <div className="aa-row">
              <span>
                <i className="aa-key" style={{ background: ink[ticker] }} />
                {display === ticker
                  ? (catalog.assets.find((a) => a.symbol === ticker)?.name ?? ticker)
                  : display}
                <small>{ticker}</small>
              </span>
              {auto ? (
                <b>{weight(+x.weight)}</b>
              ) : (
                <label>
                  <input
                    type="number"
                    step=".01"
                    min=".01"
                    max="100"
                    aria-label={ticker + " 预算"}
                    value={x.weight}
                    onChange={(e) =>
                      patch({ fixed: fixed.map((a, k) => (i === k ? { ...a, weight: e.target.value } : a)) })
                    }
                  />
                  %
                </label>
              )}
              <IconButton
                title={"移除 " + ticker}
                disabled={fixed.length <= (s.rule ? 2 : 1)}
                onClick={() =>
                  patch({
                    fixed: spread(
                      available,
                      fixed.filter((_, k) => k !== i),
                    ),
                  })
                }
              >
                <X />
              </IconButton>
            </div>
            {!auto && fixed.length > 1 && available > fixed.length && (
              <input
                type="range"
                aria-label={"联动调整 " + ticker}
                min=".1"
                max={Math.floor((available - (fixed.length - 1) * 0.1) * 10) / 10}
                step=".1"
                value={Math.max(0.1, +x.weight)}
                onChange={(e) => slide(i, +e.target.value)}
              />
            )}
          </div>
        )
      })}
      <div className="aa-heading">
        <small>
          合计 {weight(allocation)}
          {!auto && fixed.length > 1 && " · 滑杆联动其余标的"}
        </small>
        <div>
          {!auto && (
            <Button tone="link" onClick={() => patch({ fixed: equal(symbols, available) })}>
              等分
            </Button>
          )}
          {!s.selector && (
            <Button tone="link" onClick={() => patch({ fixed: spread(available) })}>
              按比例补齐
            </Button>
          )}
        </div>
      </div>
      <div className="aa-row">
        <span>
          现金预留<small>不计利息</small>
        </span>
        <label>
          <input
            aria-label="现金预留比例"
            type="number"
            min={0}
            max={99}
            step=".01"
            value={s.reserve_pct}
            onChange={(e) => {
              const value = e.target.value
              patch({ reserve_pct: value, fixed: spread(Math.max(0, 100 - stock - Number(value))) })
            }}
          />
          %
        </label>
      </div>
      <div className="aa-row">
        <label className="check">
          <input
            type="checkbox"
            checked={!!s.selector}
            disabled={!s.selector && !data.market?.financial}
            onChange={() =>
              patch(
                s.selector
                  ? { selector: null, not_before: undefined, fixed: spread(100 - Number(s.reserve_pct)) }
                  : { selector: ref.selector, not_before: ref.not_before, fixed: spread(available * 0.8) },
              )
            }
          />
          股票增强
        </label>
        {s.selector && (
          <label>
            <input
              type="number"
              min=".01"
              max={100 - Number(s.reserve_pct)}
              step=".01"
              aria-label="股票增强预算"
              value={editingStock ?? remaining}
              onBlur={() => typeStock(undefined)}
              onChange={(e) => {
                typeStock(e.target.value)
                patch({ fixed: spread(Math.max(0, 100 - Number(s.reserve_pct) - Number(e.target.value))) })
              }}
            />
            %
          </label>
        )}
      </div>
      {s.selector && (
        <small>
          主板五因子 · 10 只股票 · 每只初始预算 {yuan((+s.capital * stock) / 1000)}
          。手工改单个权重时，剩余部分自动留给选股。可在策略工作台调整因子。
        </small>
      )}
      <div className="aa-heading">
        <span>
          佣金 {fmt(s.fee_bps, 2, 0)} bp · 最低 {yuan(+s.min_fee)}
        </span>
        <Button tone="link" onClick={() => open("fee")}>
          成交与费用
        </Button>
      </div>
      {modal === "fee" && (
        <Execution
          study={s}
          close={() => open(undefined)}
          change={(v) => {
            update(v)
            open(undefined)
          }}
        />
      )}
      {modal === "add" && (
        <Picker
          list={catalog.assets.filter((x) => x.kind === "etf")}
          etfOnly
          chosen={symbols}
          benchmark={false}
          date={catalog.summary ? openingDate(catalog.summary, s.start) : undefined}
          close={() => open(undefined)}
          pick={(values) => {
            patch({
              fixed: spread(available, [
                ...fixed,
                ...values.map((symbol) => ({ symbol, weight: available / Math.max(1, fixed.length) })),
              ]),
            })
            open(undefined)
          }}
        />
      )}
    </>
  )
}
