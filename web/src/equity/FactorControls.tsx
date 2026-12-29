import { useState } from "react"
import { ArrowDown, ArrowUp, Check, ChevronRight, Filter, Plus, Search, X } from "lucide-react"
import { Button, IconButton, Modal } from "../ui"
import { fmt } from "../core/format"
import {
  controls,
  type Control,
  featureKeys,
  features,
  fundamental,
  labelBound,
  type Bound,
  type Feature,
  type Selector,
} from "./model"

export const categories = ["估值", "盈利能力", "成长性", "财务质量", "价格动量", "风险与流动性"]
export const family = (k: Feature) => features[k][4]
export const match = (key: Feature, term: string) => {
  const q = term.trim().toLowerCase()
  const [label, , , , group, formula, basis, tags] = features[key]
  return !q || [label, key, group, formula, basis, tags].some((v) => v.toLowerCase().includes(q))
}
export function SearchBox({ query, change }: { query: string; change: (v: string) => void }) {
  return (
    <div className="fl-search">
      <Search />
      <input
        aria-label="搜索因子"
        placeholder="名称、PE、盈利…"
        value={query}
        onChange={(e) => change(e.target.value)}
      />
      {query && (
        <IconButton title="清空因子搜索" onClick={() => change("")}>
          <X />
        </IconButton>
      )}
    </div>
  )
}

export function FactorList({
  s,
  ready,
  close,
  choose,
  research,
}: {
  s: Selector
  ready: boolean
  close: () => void
  choose: (k: Feature) => void
  research: (k?: Feature) => void
}) {
  const [q, type] = useState(""),
    [group, select] = useState("全部")
  const matches = featureKeys.filter((k) => (group === "全部" || family(k) === group) && match(k, q))
  return (
    <Modal
      title="选股因子"
      subtitle="按当期百分位加权，最多 8 项。进入因子研究可看分布、检验和添加筛选条件。"
      onDismiss={close}
      wide
    >
      <div className="fl-quick-head">
        <SearchBox query={q} change={type} />
        <Button onClick={() => research()}>
          进入因子研究
          <ChevronRight />
        </Button>
      </div>
      <div className="fl-cat" aria-label="因子分类">
        {["全部", ...categories].map((x) => (
          <button key={x} aria-pressed={x === group} onClick={() => select(x)}>
            {x}
          </button>
        ))}
      </div>
      {!ready && (
        <p className="fl-note">基本面因子需要历史财报，可在因子研究中同步。价格与股息因子仍可用。</p>
      )}
      <div className="fl-quick-list">
        {matches.map((k) => {
          const [label, dir, , , type, formula, term] = features[k],
            used = s.factors.some((x) => x.field === k),
            locked = fundamental(k) && !ready
          return (
            <button
              key={k}
              className="fl-quick-item"
              disabled={used || s.factors.length >= 8 || locked}
              onClick={() => choose(k)}
            >
              <span className="fl-sub">
                <b>{label}</b>
                <small>
                  {type} · {term}
                </small>
                <span>{formula}</span>
              </span>
              {used ? (
                <Check />
              ) : locked ? (
                <small>待同步</small>
              ) : (
                <span>
                  {dir === "high" ? <ArrowUp /> : <ArrowDown />}
                  <Plus />
                </span>
              )}
            </button>
          )
        })}
      </div>
      {!matches.length && <p className="eq-empty">没有匹配项，试试名称或英文缩写。</p>}
    </Modal>
  )
}

export function Condition({
  field,
  prior,
  close,
  apply,
  remove,
}: {
  field: Feature
  prior?: Bound
  close: () => void
  apply: (b: Bound) => void
  remove?: () => void
}) {
  const [scale, set] = useState(prior?.scale ?? "value"),
    [min, lower] = useState(prior?.minimum == null ? "" : String(prior.minimum)),
    [max, upper] = useState(prior?.maximum == null ? "" : String(prior.maximum))
  const [label, dir, description, unit] = features[field],
    pct = scale === "percentile"
  const ok = (v: string) =>
    !v || (/^-?\d+(?:\.\d{1,6})?$/.test(v) && (pct ? +v >= 0 && +v <= 100 : Math.abs(+v) <= 1e9))
  const invalid =
    !ok(min) || !ok(max)
      ? "请检查数值与范围，最多 6 位小数"
      : min && max && +min > +max
        ? "下限不能大于上限"
        : ""
  const bound: Bound = { field, scale, minimum: min || null, maximum: max || null }
  function toggle(next: "value" | "percentile") {
    if (next !== scale) {
      set(next)
      lower("")
      upper("")
    }
  }
  return (
    <Modal title={"筛选条件 · " + label} subtitle={description} onDismiss={close}>
      <div className="fl-condition">
        <div className="segments">
          <button aria-pressed={!pct} onClick={() => toggle("value")}>
            原始数值
          </button>
          <button aria-pressed={pct} onClick={() => toggle("percentile")}>
            当期分位
          </button>
        </div>
        <div className="fl-between">
          {(["下限", "上限"] as const).map((x, i) => (
            <label key={x}>
              {x} · 含边界 {pct ? "（0–100）" : unit ? "（" + unit + "）" : ""}
              <input
                type="number"
                aria-label={label + x}
                step="any"
                value={i ? max : min}
                inputMode="decimal"
                onChange={(e) => (i ? upper : lower)(e.target.value)}
                placeholder="不限"
              />
            </label>
          ))}
        </div>
        <div className="fl-cat">
          {[
            [0, 25],
            [0, 50],
            [50, 100],
            [75, 100],
          ].map(([a, b]) => (
            <button
              key={a + "-" + b}
              onClick={() => {
                set("percentile")
                lower(a ? String(a) : "")
                upper(b < 100 ? String(b) : "")
              }}
            >
              {a === 0 ? "最低 " + b + "%" : "最高 " + (100 - a) + "%"}
            </button>
          ))}
        </div>
        <p className="fl-note">
          {pct
            ? "每期按基础股票池有效原值从小到大计算分位，并列取平均。先算分位再合并各条件，排序方向不影响门槛。"
            : "全区间沿用同一数值，单位与因子原值一致。使用今天的分布选阈值可能造成样本内偏差。"}
        </p>
        <p>
          {invalid ? (
            <span role="alert">{invalid}</span>
          ) : min || max ? (
            <b>
              {label} {labelBound(bound)}
            </b>
          ) : (
            <>可只填一侧，常用方向为{dir === "high" ? "高值" : "低值"}优先。</>
          )}
        </p>
      </div>
      <div className="modal-footer">
        {prior && remove && <Button onClick={remove}>移除条件</Button>}
        <Button onClick={close}>取消</Button>
        <Button tone="solid" disabled={(!min && !max) || !!invalid} onClick={() => apply(bound)}>
          应用条件
        </Button>
      </div>
    </Modal>
  )
}

export const replaceBound = (s: Selector, b: Bound) =>
  s.bounds?.some((t) => t.field === b.field)
    ? s.bounds.map((t) => (t.field === b.field ? b : t))
    : [...(s.bounds ?? []), b]
export function Limits({
  s,
  change,
  add,
}: {
  s: Selector
  change: (p: Partial<Selector>) => void
  add: () => void
}) {
  const [editing, edit] = useState<Bound>()
  const remove = (f: Feature) => change({ bounds: s.bounds?.filter((b) => b.field !== f) })
  return (
    <>
      <div className="eq-between fl-bounds-head">
        <b>先筛选 {s.bounds?.length ? "· " + s.bounds.length : ""}</b>
        <Button tone="link" onClick={add} disabled={(s.bounds?.length ?? 0) >= 8}>
          <Filter />
          {(s.bounds?.length ?? 0) >= 8 ? "条件已满" : "添加条件"}
        </Button>
      </div>
      {s.bounds?.map((b) => (
        <div className="fl-bound" key={b.field}>
          <button onClick={() => edit(b)}>
            <span>{features[b.field][0]}</span>
            <b>{labelBound(b)}</b>
          </button>
          <IconButton title={"移除" + features[b.field][0] + "条件"} onClick={() => remove(b.field)}>
            <X />
          </IconButton>
        </div>
      ))}
      {!s.bounds?.length && <small>暂无限制，可按原值或各期分位筛选。</small>}
      {[...s.factors, ...(s.bounds ?? [])].some((f) => fundamental(f.field)) && (
        <small>
          报告期限 ≤ {s.max_report_days ?? 240} 天 ·{" "}
          {s.require_calendar ? "仅限日历核对" : "公告后下一交易日起可用"}
        </small>
      )}
      {editing && (
        <Condition
          field={editing.field}
          prior={editing}
          close={() => edit(undefined)}
          apply={(b) => {
            change({ bounds: replaceBound(s, b) })
            edit(undefined)
          }}
          remove={() => {
            remove(editing.field)
            edit(undefined)
          }}
        />
      )}
    </>
  )
}
export const count = (n: number) => fmt(n, 0)

export function Neutral({
  s,
  change,
  info,
}: {
  s: Selector
  change: (v: Partial<Selector>) => void
  info?: { issued: string; age: number; quarter: string; page: string }
}) {
  const mode = s.neutralize ?? "none"
  return (
    <div className="fl-neutral">
      <div>
        <label>
          评分处理
          <select value={mode} onChange={(e) => change({ neutralize: e.target.value as Control })}>
            {(Object.keys(controls) as Control[]).map((k) => (
              <option key={k} value={k}>
                {controls[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          同行业最多
          <select
            value={s.max_per_industry ?? 0}
            onChange={(e) => change({ max_per_industry: +e.target.value })}
          >
            {Array.from({ length: 31 }, (_, n) => (
              <option key={n} value={n}>
                {n ? n + " 只" : "不限制"}
              </option>
            ))}
          </select>
        </label>
      </div>
      {mode !== "none" && <small>去极值后按残差排名。筛选门槛和原值分布不变。</small>}
      {!!s.max_per_industry && <small>按目标持股只数限制，未成交的旧仓可能短时超限。</small>}
      {info && (
        <small className={info.age > 365 ? "fl-old" : ""}>
          <a target="_blank" rel="noreferrer" href={info.page}>
            行业分类 {info.quarter}
          </a>{" "}
          · 公告距信号 {info.age} 天
        </small>
      )}
    </div>
  )
}
