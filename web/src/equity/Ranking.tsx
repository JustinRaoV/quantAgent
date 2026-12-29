import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  FileSearch,
  Layers,
  ListFilter,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { useState } from "react"
import { pct } from "../core/format"
import { Button, ErrorLine, IconButton } from "../ui"
import { Numeric } from "./Editor"
import { count, family, Neutral } from "./FactorControls"
import {
  features,
  frequencies,
  fundamental,
  labelBound,
  left,
  listedOn,
  name,
  type Assets,
  type Bound,
  type Feature,
  type Selector,
  type Study,
} from "./model"
import { color, figure, label, number, summary, type Profile } from "./profile"

export function Ranking({
  data,
  assets,
  inspect,
  focus,
  tab,
  change,
  model,
}: {
  data: Profile
  assets: Assets
  inspect: (s: string, f: Feature) => void
  focus: Feature
  tab: boolean
  change: (t: boolean) => void
  model: Selector
}) {
  const [query, search] = useState("")
  const q = query.trim().toUpperCase()
  const list = q
    ? [...assets]
        .filter(
          ([k, a]) =>
            a.kind === "stock" &&
            listedOn(a, data.signal) &&
            (!a.previous || data.signal < a.previous.until === (k === a.previous.symbol)) &&
            (k.includes(q) || a.name.toUpperCase().includes(q)),
        )
        .slice(0, 8)
    : []
  const financial = fundamental(focus)
  function stock(symbol: string) {
    const content = (
      <>
        {name(assets, symbol)} <small>{symbol}</small>
      </>
    )
    return financial ? (
      <button
        className="fl-stock"
        onClick={() => inspect(symbol, focus)}
        title={"核对 " + symbol + " " + label(focus)}
      >
        {content}
      </button>
    ) : (
      <span>{content}</span>
    )
  }
  return (
    <section className="card fl-ranking">
      <div className="fl-flex">
        <div className="fl-tabs">
          <button aria-pressed={!tab} onClick={() => change(false)}>
            单项排名
          </button>
          <button aria-pressed={tab} onClick={() => change(true)}>
            组合预览
          </button>
        </div>
        {financial && (
          <div className="fl-search">
            <Search />
            <input
              aria-label="按股票查财报"
              placeholder="股票代码或名称"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            {query && (
              <IconButton title="清空股票" onClick={() => search("")}>
                <X />
              </IconButton>
            )}
          </div>
        )}
      </div>
      {q && financial ? (
        <div className="fl-matches">
          {list.map(([k, a]) => (
            <button key={k} onClick={() => inspect(k, focus)}>
              {a.name}
              <small>{k}</small>
              <FileSearch />
            </button>
          ))}
          {!list.length && <p className="eq-empty">所选日没有匹配的在市股票</p>}
          <small>按所选日在市名单匹配，包含未通过条件的股票。</small>
        </div>
      ) : (
        <>
          <p className="fl-subnote">
            {tab
              ? "按当期综合分模拟首次建仓，未应用原仓缓冲、成交与费用约束。"
              : "基础池中原值可算的前十名。其余条件可能将高排名股票排除。"}
            {financial ? " 点击名称查财报。" : ""}
          </p>
          <div className="fl-scroll">
            {tab ? (
              <table className="fl-table">
                <thead>
                  <tr>
                    <th>排名</th>
                    <th>股票</th>
                    <th>综合分</th>
                    {model.factors.map((f) => (
                      <th key={f.field} title={features[f.field][5]}>
                        {label(f.field)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.leaders
                    .filter((a) => a.selected)
                    .map((a) => (
                      <tr key={a.symbol}>
                        <td>{a.rank}</td>
                        <td>{stock(a.symbol)}</td>
                        <td>
                          <b>{number(a.score)}</b>
                        </td>
                        {model.factors.map((f) => (
                          <td key={f.field}>
                            {fundamental(f.field) ? (
                              <button onClick={() => inspect(a.symbol, f.field)}>
                                {figure(f.field, a.values[f.field])}
                              </button>
                            ) : (
                              figure(f.field, a.values[f.field])
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                </tbody>
              </table>
            ) : (
              <table className="fl-table">
                <thead>
                  <tr>
                    <th>排名</th>
                    <th>股票</th>
                    <th>{label(focus)}</th>
                    <th>综合筛选</th>
                  </tr>
                </thead>
                <tbody>
                  {data.candidates.map((a, i) => (
                    <tr key={a.symbol}>
                      <td>{i + 1}</td>
                      <td>{stock(a.symbol)}</td>
                      <td>{figure(focus, a.value)}</td>
                      <td>
                        <span className={a.selected ? "fl-pick" : a.qualified ? "" : "fl-muted"}>
                          {a.selected ? "入选" : a.qualified ? "合格" : "未通过"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {!(tab ? data.leaders : data.candidates).length && (
              <p className="eq-empty">没有符合要求的候选股。</p>
            )}
          </div>
        </>
      )}
    </section>
  )
}

export function Draft({
  study: s,
  profile: p,
  edit,
  choose,
  bound,
  templates,
  pool,
  invalid,
  run,
  busy,
  dirty,
  reset,
  ready,
}: {
  study: Study
  profile?: Profile
  edit: (v: Partial<Selector>) => void
  choose: (k: Feature) => void
  bound: (k: Feature) => void
  templates: () => void
  pool: () => void
  invalid: string
  run: () => void
  busy: boolean
  dirty: boolean
  reset: () => void
  ready: boolean
}) {
  const sel = s.selector!,
    weights = sel.factors.reduce((sum, f) => sum + (+f.weight || 0), 0)
  const after =
    p &&
    p.screen.base -
      (p.screen.excluded.unpublished ?? 0) -
      (p.screen.excluded.stale ?? 0) -
      (p.screen.excluded.incomplete ?? 0) -
      (p.screen.excluded.invalid ?? 0)
  const remove = (b: Bound) => edit({ bounds: sel.bounds?.filter((x) => x.field !== b.field) })
  return (
    <section className="card fl-draft" id="fl-rules">
      <div className="fl-title">
        <h2>筛选与评分</h2>
        <Button tone="link" onClick={templates} disabled={!ready}>
          <Layers />
          套用因子
        </Button>
      </div>
      <div className="fl-rules">
        <div className="fl-plan">
          <b title={s.name}>{s.name}</b>
          <small>
            {frequencies[s.frequency]} · 选股 {pct(left(s), 0)} · {s.fixed.length} 项固定持仓
          </small>
        </div>
        <button className="fl-pool" onClick={pool}>
          <ListFilter />
          <span>{summary(sel)}</span>
          <b>{p ? count(p.screen.base) + " 只" : "—"}</b>
          <ChevronRight />
        </button>
        <div className="fl-flex">
          <h3>筛选条件</h3>
          <small>同时满足</small>
        </div>
        {!sel.bounds?.length ? (
          <p className="fl-note">从因子详情设置门槛，仅筛选的指标不计分。</p>
        ) : (
          sel.bounds.map((b) => (
            <div key={b.field} className="fl-bound">
              <button onClick={() => bound(b.field)}>
                <span>{label(b.field)}</span>
                <b>{labelBound(b)}</b>
              </button>
              <IconButton title={"移除" + label(b.field) + "条件"} onClick={() => remove(b)}>
                <X />
              </IconButton>
            </div>
          ))
        )}
        <div className="fl-flex">
          <h3>因子评分</h3>
          <small>按权重归一</small>
          <Button
            tone="link"
            onClick={() => edit({ factors: sel.factors.map((f) => ({ ...f, weight: 1 })) })}
          >
            等权
          </Button>
        </div>
        <div className="fl-stack">
          {sel.factors.map((f) => (
            <span
              key={f.field}
              title={label(f.field) + " · " + pct((+f.weight / weights) * 100, 1)}
              style={{
                background: color(family(f.field)),
                width: (weights > 0 ? (+f.weight / weights) * 100 : 0) + "%",
              }}
            />
          ))}
        </div>
        <div className="fl-factors">
          {sel.factors.map((f, i) => {
            const update = (v: Partial<typeof f>) =>
              edit({ factors: sel.factors.map((t, j) => (j === i ? { ...t, ...v } : t)) })
            const k = f.field,
              high = f.direction === "high"
            return (
              <div className="fl-weight" key={k}>
                <button onClick={() => choose(k)} title={label(k)}>
                  <i style={{ background: color(family(k)) }} />
                  {label(k)}
                </button>
                <button
                  aria-label={label(k) + (high ? " 高值优先" : " 低值优先")}
                  className="eq-dir"
                  onClick={() => update({ direction: high ? "low" : "high" })}
                >
                  {high ? <ArrowUp /> : <ArrowDown />}
                  {high ? "高" : "低"}
                </button>
                <Numeric
                  min={0.01}
                  max={100}
                  label={label(k) + " 权重"}
                  value={f.weight}
                  change={(weight) => update({ weight })}
                />
                <IconButton
                  title={"删除" + label(k)}
                  disabled={sel.factors.length === 1}
                  onClick={() => edit({ factors: sel.factors.filter((t) => t.field !== k) })}
                >
                  <X />
                </IconButton>
              </div>
            )
          })}
        </div>
        {p && (
          <details className="fl-funnel" open>
            <summary>
              筛选过程 <b>{count(p.screen.eligible)} 只合格</b>
            </summary>
            {(
              [
                ["在市", p.screen.pool],
                ["基础池", p.screen.base],
                ["数据完整", after!],
                ...(p.screen.constraints ?? []).map((c) => [label(c.field), c.remaining]),
              ] as [string, number][]
            ).map(([key, n]) => (
              <div key={key}>
                <span title={key}>{key}</span>
                <i>
                  <i style={{ width: Math.min(100, (n / Math.max(1, p.screen.pool)) * 100) + "%" }} />
                </i>
                <b>{count(n)}</b>
              </div>
            ))}
            <small>
              建仓预览 {p.screen.selected} / {sel.count} 只 · 空位保留现金
            </small>
          </details>
        )}
        <Neutral s={sel} change={edit} info={p?.screen.industry} />
        <details className="fl-more">
          <summary>
            <SlidersHorizontal />
            持股与报告期限
          </summary>
          <label>
            持股只数
            <Numeric
              label="策略持股只数"
              value={sel.count}
              min={1}
              max={30}
              integer
              change={(v) => edit({ count: v ? Number(v) : NaN })}
            />
          </label>
          <label>
            报告期末距信号日
            <select
              aria-label="报告期限"
              value={sel.max_report_days ?? 240}
              onChange={(e) => edit({ max_report_days: +e.target.value })}
            >
              {[...new Set([90, 120, 180, 240, 365, sel.max_report_days ?? 240])]
                .sort((a, b) => a - b)
                .map((v) => (
                  <option key={v} value={v}>
                    ≤ {v} 天
                  </option>
                ))}
            </select>
          </label>
          <label>
            仅用日历可核对的财报
            <input
              type="checkbox"
              checked={!!sel.require_calendar}
              onChange={(e) => edit({ require_calendar: e.target.checked })}
            />
          </label>
          <small>
            {sel.require_calendar
              ? "所有参与计算的报告期都须能查到实际披露日，覆盖率可能下降。"
              : "披露日历未覆盖时采用上游公告日。"}{" "}
            报告过期或所需字段缺失时不计分。
          </small>
        </details>
      </div>
      <div className="fl-run">
        {invalid && <ErrorLine error={invalid} />}
        <div>
          <IconButton title="恢复方案" disabled={!dirty || busy} onClick={reset}>
            <RotateCcw />
          </IconButton>
          <Button tone="solid" onClick={run} disabled={busy || !!invalid}>
            {busy ? "正在计算" : "运行组合回测"}
            <ArrowRight />
          </Button>
        </div>
      </div>
    </section>
  )
}
