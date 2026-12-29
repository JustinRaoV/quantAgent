import { useDeferredValue, useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  CircleHelp,
  ListFilter,
  Plus,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { fmt, money } from "../core/format"
import { type Decimal } from "../data"
import { Button, IconButton, Modal } from "../ui"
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
  listedOn,
  openingDate,
  startAdvice,
  name,
  presets,
  yearsAgo,
  type Anchor,
  type Asset,
  type Assets,
  type Edition,
  type Feature,
  type Selector,
  type Study,
} from "./model"

export function Numeric({
  label,
  value,
  change,
  unit,
  min = 0,
  max,
  integer = false,
}: {
  label: string
  value: Decimal
  change: (v: string) => void
  unit?: string
  min?: number
  max: number
  integer?: boolean
}) {
  return (
    <div className="eq-num">
      <input
        type="number"
        aria-label={label}
        value={typeof value === "number" && Number.isNaN(value) ? "" : value}
        min={min}
        max={max}
        step={integer ? 1 : 0.01}
        inputMode={integer ? "numeric" : "decimal"}
        onChange={(e) => change(e.currentTarget.value)}
      />
      {unit && <span>{unit}</span>}
    </div>
  )
}
const integer = (s: string) => (s === "" ? NaN : Number(s))
export function Picker({
  list,
  chosen,
  benchmark,
  etfOnly,
  date,
  close,
  pick,
}: {
  list: Asset[]
  chosen: string[]
  benchmark: boolean
  etfOnly?: boolean
  date?: string
  close: () => void
  pick: (symbols: string[]) => void
}) {
  const [q, set] = useState("")
  const deferred = useDeferredValue(q).trim().toUpperCase()
  const [scope, filter] = useState(benchmark ? "ETF" : "全部")
  const [pending, save] = useState<string[]>([])
  const [size, show] = useState(50)
  const [history, asOf] = useState(!!date)
  const matches = list.filter(
    (a) =>
      (scope === "全部" ||
        (scope === "ETF" && a.kind === "etf") ||
        (scope === "股票" && a.kind === "stock") ||
        (scope === "已退市" && a.exit)) &&
      (a.symbol + " " + a.name + " " + a.board + " " + (a.previous?.symbol ?? ""))
        .toUpperCase()
        .includes(deferred),
  )
  const found = date && history ? matches.filter((a) => listedOn(a, date)) : matches
  const limit = 20 - chosen.length
  return (
    <Modal
      title={benchmark ? "选择对照 ETF" : etfOnly ? "添加候选 ETF" : "添加固定持仓"}
      subtitle={
        benchmark
          ? "按首日开盘至期末计算含分红总回报，不扣交易费用。"
          : "按代码或简称查找，支持多选。手选名单可能引入事后选择偏差。"
      }
      onDismiss={close}
    >
      <div className="eq-picker">
        <div className="eq-search">
          <Search />
          <input
            type="search"
            autoFocus
            aria-label="搜索回测标的"
            placeholder="证券代码、简称或板块"
            value={q}
            onChange={(e) => {
              set(e.currentTarget.value)
              show(50)
            }}
          />
        </div>
        <div className="eq-between">
          {!benchmark ? (
            <div className="segments">
              {(etfOnly ? ["全部", "已退市"] : ["全部", "股票", "ETF", "已退市"]).map((t) => (
                <button
                  key={t}
                  aria-pressed={scope === t}
                  onClick={() => {
                    filter(t)
                    show(50)
                    if (t === "已退市") asOf(false)
                  }}
                >
                  {t}
                </button>
              ))}
            </div>
          ) : (
            <Button tone="link" onClick={() => pick([])}>
              不使用基准
            </Button>
          )}
          <small aria-live="polite">{fmt(found.length, 0)} 只</small>
        </div>
        {date && (
          <label className="check eq-time-check">
            <input
              type="checkbox"
              checked={history}
              onChange={(e) => {
                asOf(e.target.checked)
                show(50)
              }}
            />
            仅看{benchmark ? "首个交易日" : "首期信号日"} {date} 在市标的
          </label>
        )}
        <div className="eq-search-results" key={deferred + scope + history}>
          {found.slice(0, size).map((a) => {
            const on = pending.includes(a.symbol),
              included = chosen.includes(a.symbol)
            return (
              <button
                key={a.symbol}
                aria-pressed={on}
                disabled={included || (!on && pending.length >= limit)}
                onClick={() =>
                  benchmark
                    ? pick([a.symbol])
                    : save(on ? pending.filter((x) => x !== a.symbol) : [...pending, a.symbol])
                }
              >
                <span>
                  <b>{a.name}</b>
                  <small>
                    {history && date && a.previous && date < a.previous.until ? a.previous.symbol : a.symbol}{" "}
                    · {a.board}
                  </small>
                </span>
                <small>{!history && a.exit ? a.exit + " 退市" : a.listed + " 上市"}</small>
                {on || included ? <Check /> : <Plus />}
              </button>
            )
          })}
          {size < found.length && (
            <Button tone="link" onClick={() => show(size + 50)}>
              再显示 50 项
            </Button>
          )}
          {!found.length &&
            (matches.length ? (
              <p className="eq-note">
                找到 {matches.length} 只，但在所选日期未上市或已退市。
                <Button tone="link" onClick={() => asOf(false)}>
                  查看全部时期
                </Button>
              </p>
            ) : (
              <p className="eq-note">本版没有匹配标的。请查看上市日与市场范围。</p>
            ))}
        </div>
        {!!pending.length && (
          <div className="eq-picked">
            {pending.map((code) => (
              <button
                key={code}
                aria-label={"取消选择 " + code}
                onClick={() => save(pending.filter((t) => t !== code))}
              >
                {code}
                <X />
              </button>
            ))}
          </div>
        )}
        {!benchmark && (
          <div className="eq-between">
            <small>{pending.length ? "已选 " + pending.length + " 只" : "还可添加 " + limit + " 只"}</small>
            <Button tone="solid" disabled={!pending.length} onClick={() => pick(pending)}>
              {etfOnly ? "加入候选池" : "加入固定持仓"}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  )
}

export function Pool({
  s,
  budget,
  close,
  change,
}: {
  s: Selector
  budget: number
  close: () => void
  change: (s: Selector) => void
}) {
  const [p, edit] = useState(s)
  const valid =
    p.boards.length > 0 &&
    Number.isInteger(p.min_age) &&
    p.min_age >= 20 &&
    p.min_age <= 750 &&
    p.min_amount !== "" &&
    +p.min_amount >= 0 &&
    +p.min_amount <= 10000000 &&
    Number.isInteger(p.liquid_top) &&
    (p.liquid_top === 0 || (p.liquid_top >= p.count && p.liquid_top <= 6000)) &&
    Number.isInteger(p.buffer) &&
    p.buffer >= 0 &&
    p.buffer <= 100
  return (
    <Modal
      title="历史股票池"
      subtitle="每期从信号日仍在市的股票开始筛选。板块权限请按自己的证券账户选择。"
      onDismiss={close}
    >
      <div className="eq-fields">
        <div className="eq-field wide">
          <b>纳入板块</b>
          <div className="eq-board-choices">
            {boards.map((b) => (
              <label key={b}>
                <input
                  type="checkbox"
                  checked={p.boards.includes(b)}
                  onChange={() =>
                    edit({
                      ...p,
                      boards: p.boards.includes(b) ? p.boards.filter((x) => x !== b) : [...p.boards, b],
                    })
                  }
                />
                {b}
              </label>
            ))}
          </div>
        </div>
        <div className="eq-field">
          <b>至少上市</b>
          <Numeric
            label="至少上市交易日"
            value={p.min_age}
            change={(v) => edit({ ...p, min_age: integer(v) })}
            integer
            min={20}
            max={750}
            unit="交易日"
          />
        </div>
        <div className="eq-field">
          <b>20 日均成交额下限</b>
          <Numeric
            label="20 日均成交额下限"
            value={p.min_amount}
            change={(v) => edit({ ...p, min_amount: v })}
            max={10000000}
            unit="万元"
          />
        </div>
        <div className="eq-field">
          <b>按成交额取前</b>
          <Numeric
            label="按成交额取前"
            value={p.liquid_top}
            change={(v) => edit({ ...p, liquid_top: integer(v) })}
            max={6000}
            integer
            unit="只"
          />
          <small>0 为不限，其余须 ≥ 持股只数</small>
        </div>
        <div className="eq-field">
          <b>留仓排名缓冲</b>
          <Numeric
            label="留仓排名缓冲"
            value={p.buffer}
            change={(v) => edit({ ...p, buffer: integer(v) })}
            max={100}
            integer
            unit="名"
          />
          <small>持仓在前 {s.count + (p.buffer || 0)} 名可优先保留</small>
        </div>
        <label className="check wide">
          <input
            type="checkbox"
            checked={p.exclude_st}
            onChange={() => edit({ ...p, exclude_st: !p.exclude_st })}
          />
          按信号日状态剔除 ST 与 *ST
        </label>
        <div className="eq-field wide">
          <label className="check">
            <input
              type="checkbox"
              checked={p.affordable ?? false}
              onChange={() => edit({ ...p, affordable: !p.affordable })}
            />
            每只初始预算至少可买一笔
          </label>
          <small>
            选股本金按名额均分，每只 {Number.isFinite(budget) && budget > 0 ? money(budget) : "待定"}
            。按信号日限价与费用核算，科创板按 200 股，其余按 100
            股。门槛不随净值变化，实际成交还受权重和现金限制。
          </small>
        </div>
        <p className="eq-note wide">
          仅保留信号日有成交、近 20 日至少成交 18
          日、回看期完整且权益可核对的股票。固定持仓不参与排名。未来退市不会影响今天的资格。
        </p>
      </div>
      <div className="modal-footer">
        {!valid && <small role="alert">请选择板块并检查阈值</small>}
        <Button onClick={close}>取消</Button>
        <Button tone="solid" disabled={!valid} onClick={() => change(p)}>
          应用筛选
        </Button>
      </div>
    </Modal>
  )
}

export function Execution({
  study,
  close,
  change,
}: {
  study: Study
  close: () => void
  change: (s: Study) => void
}) {
  const [s, set] = useState(study)
  const valid =
    [s.fee_bps, s.slippage_bps, s.etf_fee_bps ?? 0].every((v) => v !== "" && +v >= 0 && +v <= 100) &&
    [s.min_fee, s.etf_min_fee ?? 0].every((v) => v !== "" && +v >= 0 && +v <= 1000) &&
    +s.participation_pct > 0 &&
    +s.participation_pct <= 5 &&
    [s.buy_gap_pct, s.drift_pct].every((v) => v !== "" && +v >= 0 && +v <= 20)
  const fields = [
    ["fee_bps", "佣金", "bp", 100],
    ["min_fee", "每笔最低", "元", 1000],
    ["slippage_bps", "单边滑点", "bp", 100],
    ["buy_gap_pct", "买入限价高于前收", "%", 20],
    ["drift_pct", "调仓偏差下限", "百分点", 20],
    ["participation_pct", "单笔占 20 日均量上限", "%", 5],
  ] as const
  return (
    <Modal
      title="成交与费用"
      subtitle="1 bp = 0.01%。佣金和最低费用为模拟参数，可按自己的交割单修改。"
      onDismiss={close}
    >
      <div className="eq-fields">
        {fields.map(([k, label, unit, max]) => (
          <div key={k} className="eq-field">
            <b>{label}</b>
            <Numeric value={s[k]} label={label} max={max} change={(v) => set({ ...s, [k]: v })} unit={unit} />
          </div>
        ))}
        <label className="check wide">
          <input
            type="checkbox"
            checked={s.etf_fee_bps != null}
            onChange={(e) =>
              set({
                ...s,
                etf_fee_bps: e.target.checked ? s.fee_bps : null,
                etf_min_fee: e.target.checked ? s.min_fee : null,
              })
            }
          />
          为 ETF 单独设置佣金
        </label>
        {s.etf_fee_bps != null && (
          <>
            <div className="eq-field">
              <b>ETF 佣金</b>
              <Numeric
                label="ETF 佣金"
                value={s.etf_fee_bps}
                change={(v) => set({ ...s, etf_fee_bps: v })}
                max={100}
                unit="bp"
              />
            </div>
            <div className="eq-field">
              <b>ETF 每笔最低</b>
              <Numeric
                label="ETF 每笔最低"
                value={s.etf_min_fee ?? s.min_fee}
                change={(v) => set({ ...s, etf_min_fee: v })}
                max={1000}
                unit="元"
              />
            </div>
          </>
        )}
        <p className="eq-note wide">
          下单前按限价预留现金，开盘价超限就放弃。滑点按成交额单独扣除。偏差下限仅用于仍需保留的仓位，清仓和首次买入不受影响。股票另计卖出印花税、双边过户费与估算红利税。
        </p>
      </div>
      <div className="modal-footer">
        <Button onClick={close}>取消</Button>
        <Button tone="solid" disabled={!valid} onClick={() => change(s)}>
          应用设置
        </Button>
      </div>
    </Modal>
  )
}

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
                    change={(v) => choose({ count: integer(v) })}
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

export function Dates({
  s,
  rules,
  assets,
  edition,
  patch,
}: {
  s: Pick<Study, "start" | "end" | "benchmark">
  rules: Study[]
  assets: Assets
  edition: Edition
  patch: (v: Partial<Pick<Study, "start" | "end">>) => void
}) {
  const timing = startAdvice(edition, assets, s, rules)
  return (
    <>
      <div className="eq-between">
        <b>回测区间</b>
        <div className="eq-quick">
          {[1, 3, 5, 10].map((n) => (
            <button
              key={n}
              aria-pressed={s.start === yearsAgo(edition.last, n, edition.first) && s.end === edition.last}
              onClick={() => patch({ start: yearsAgo(edition.last, n, edition.first), end: edition.last })}
            >
              近{n}年
            </button>
          ))}
        </div>
      </div>
      <div className="eq-dates">
        <input
          type="date"
          aria-label="回测开始日"
          min={edition.first}
          max={edition.last}
          value={s.start}
          onChange={(e) => patch({ start: e.target.value })}
        />
        <span>–</span>
        <input
          type="date"
          aria-label="回测结束日"
          min={edition.first}
          max={edition.last}
          value={s.end}
          onChange={(e) => patch({ end: e.target.value })}
        />
      </div>
      {timing?.hint && (
        <div className="eq-start-hint">
          <small>{timing.hint}</small>
          {timing.next && (
            <Button tone="link" onClick={() => patch({ start: timing.next })}>
              从 {timing.next} 开始
            </Button>
          )}
        </div>
      )}
    </>
  )
}
