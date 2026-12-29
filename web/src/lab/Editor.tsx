import { WeightBar } from "./WeightBar"
import { allocateWeight, fit } from "../weights"
import { useState } from "react"
import {
  Check,
  ChevronRight,
  CirclePlus,
  ChartNoAxesCombined,
  Database,
  Equal,
  Play,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { api } from "../core/http"
import { color, fmt, money } from "../core/format"
import { type Decimal } from "../data"
import { Button, ErrorLine, Field, IconButton, Modal, useAction, useDesk } from "../ui"
import {
  descriptions,
  distribute,
  frequencies,
  label,
  modes,
  required,
  ruleText,
  sum,
  tickers,
  validatePart,
  yearsAgo,
  type Frequency,
  type Fund,
  type Mode,
  type Part,
  type Source,
  type Study,
  type Target,
} from "./model"

export function FundPicker({
  market = false,
  initial = "",
  sources,
  exclude,
  select,
  close,
}: {
  market?: boolean
  initial?: string
  sources: Fund[]
  exclude: string[]
  select: (item: Fund) => void
  close: () => void
}) {
  const [query, setQuery] = useState(initial)
  const [hits, setHits] = useState<Fund[] | null>(null)
  const { busy, error, run, setError } = useAction()
  const local = new Map(Object.entries(tickers).map(([symbol, name]) => [symbol, { symbol, name }]))
  sources.forEach((x) => local.set(x.symbol, x))
  const items =
    hits ??
    [...local.values()].filter((x) =>
      [x.name, x.symbol, label(x.symbol)]
        .join("")
        .toUpperCase()
        .replaceAll(" ", "")
        .includes(query.toUpperCase().replaceAll(" ", "")),
    )
  return (
    <Modal
      title="选择场内 ETF"
      subtitle={
        market
          ? "按名称或代码搜索。选择已缓存标的可直接打开，选择新标的将联网获取公开资料。"
          : "输入六位代码或简称。查目录只下载公开基金列表，搜索词留在本机。"
      }
      onDismiss={close}
    >
      <div className="stack tight">
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault()
            void run(async () => {
              const res = await api<{ items: Fund[] }>("funds/search", { query: query.trim() })
              setHits(res.items)
            })
          }}
        >
          <input
            autoFocus
            aria-label="ETF 代码或简称"
            placeholder="例如 510300 或 沪深300"
            maxLength={60}
            value={query}
            disabled={busy}
            onChange={(e) => {
              setQuery(e.target.value)
              setHits(null)
              setError("")
            }}
          />
          <Button type="submit" disabled={!query.trim()} busy={busy}>
            <Search />
            查公开目录
          </Button>
        </form>
        <ErrorLine error={error} />
        <small>{hits ? "公开目录匹配结果" : "常用与本机行情"}</small>
        <div className="picker-list">
          {!items.length && (
            <p className="small">
              {hits ? "未找到匹配的沪深 ETF，请核对简称和代码。" : "本机没有匹配项，可查公开目录。"}
            </p>
          )}
          {items.map((item) => {
            const chosen = exclude.includes(item.symbol)
            return (
              <button
                key={item.symbol}
                disabled={chosen || busy}
                onClick={() => {
                  select(item)
                  close()
                }}
              >
                <span>
                  <b>{item.name}</b>
                  <small>
                    {item.symbol}
                    {sources.some((t) => t.symbol === item.symbol) ? " · 已缓存" : ""}
                  </small>
                </span>
                {chosen ? (
                  <Check />
                ) : market ? (
                  <small>{sources.some((t) => t.symbol === item.symbol) ? "查看" : "下载资料"}</small>
                ) : (
                  <CirclePlus />
                )}
              </button>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}
function Weight({ name, value, change }: { name: string; value: Decimal; change: (v: string) => void }) {
  return (
    <label className="weight-box">
      <input
        type="number"
        aria-label={name + " 权重"}
        min="0.01"
        max="100"
        step="0.01"
        inputMode="decimal"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <span>%</span>
    </label>
  )
}
function Total({ n }: { n: number }) {
  return <small className={n === 100 ? "valid" : "warning-text"}>合计 {fmt(n, 2, 0)}%</small>
}
function PartFields({
  nested = false,
  part: p,
  update,
  sources,
}: {
  part: Part
  nested?: boolean
  update: (p: Part) => void
  sources: Source[]
}) {
  const [picker, setPicker] = useState<number | null>(null)
  const [names, setNames] = useState<Fund[]>([])
  const { market } = useDesk()
  const rotation = p.mode === "momentum"
  const change = (v: Partial<Part>) => update({ ...p, ...v })
  const setPool = (targets: Target[]) =>
    change({ targets, top: Math.max(1, Math.min(p.top, targets.length)) })
  const addition = picker === p.targets.length
  return (
    <>
      <div className="lab-form">
        <Field label="交易规则">
          <select
            value={p.mode}
            onChange={(e) => {
              const mode = e.target.value as Mode
              change({
                mode,
                lookback:
                  p.lookback >= 2 && p.lookback <= 500 && Number.isInteger(p.lookback)
                    ? p.lookback
                    : mode === "ma"
                      ? 120
                      : 60,
                top: Number.isInteger(p.top) && p.top > 0 && p.top <= p.targets.length ? p.top : 1,
                band_pct: +p.band_pct > 0 && +p.band_pct <= 100 ? p.band_pct : 5,
                band_scope: mode === "band" ? p.band_scope : undefined,
                targets:
                  mode === "momentum"
                    ? p.targets.map((t) => ({ ...t, weight: null }))
                    : rotation
                      ? distribute(p.targets)
                      : p.targets,
              })
            }}
          >
            {Object.entries(modes).map(([key, text]) => (
              <option key={key} value={key}>
                {text}
              </option>
            ))}
          </select>
        </Field>
        {p.mode !== "hold" && (
          <Field label="检查频率">
            <select value={p.frequency} onChange={(e) => change({ frequency: e.target.value as Frequency })}>
              {Object.entries(frequencies).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
        )}
        {(p.mode === "ma" || rotation) && (
          <Field label="观察期（交易日）">
            <input
              type="number"
              min="2"
              max="500"
              value={p.lookback || ""}
              onChange={(e) => change({ lookback: Number(e.target.value) })}
            />
          </Field>
        )}
        {rotation && (
          <Field label="最多持有（只）">
            <input
              type="number"
              min="1"
              max={p.targets.length}
              value={p.top || ""}
              onChange={(e) => change({ top: Number(e.target.value) })}
            />
          </Field>
        )}
        {p.mode === "band" && (
          <Field label="偏离阈值（百分点）">
            <input
              type="number"
              min=".01"
              step=".01"
              max="100"
              value={p.band_pct}
              onChange={(e) => change({ band_pct: e.target.value })}
            />
          </Field>
        )}
      </div>
      {p.mode === "band" && (
        <Field label="调整范围">
          <select
            value={p.band_scope ?? "all"}
            onChange={(e) => change({ band_scope: e.target.value === "asset" ? "asset" : undefined })}
          >
            <option value="all">一项触发，调整整组</option>
            <option value="asset">逐项检查，只调整越线项</option>
          </select>
        </Field>
      )}
      {p.mode !== "rebalance" && (
        <p className="small rule-caption">
          {p.mode === "band" && p.band_scope === "asset"
            ? "仅调整偏离达到阈值的项目，未持有的标的允许建仓。"
            : descriptions[p.mode]}
        </p>
      )}
      <div className="pool-head">
        <b>{rotation ? "候选标的" : "标的与权重"}</b>
        {!rotation && p.targets.length > 1 && (
          <Button tone="link" onClick={() => setPool(distribute(p.targets))}>
            <Equal />
            等权分配
          </Button>
        )}
      </div>
      <div className="pool">
        {p.targets.map((t, i) => (
          <div className="pool-row" key={t.symbol}>
            <button
              className="pool-name"
              type="button"
              aria-description="点击替换这只 ETF"
              title="点击更换标的"
              onClick={() => setPicker(i)}
            >
              <i style={{ backgroundColor: color(i) }} />
              <span>
                {label(t.symbol, [...sources, ...names])}
                <small>{t.symbol}</small>
              </span>
            </button>
            {!rotation && (
              <Weight
                name={t.symbol}
                value={t.weight ?? ""}
                change={(v) => setPool(p.targets.map((a, j) => (i === j ? { ...a, weight: v } : a)))}
              />
            )}
            {!nested && (
              <IconButton
                title={"查看行情 " + t.symbol}
                className="market-link"
                onClick={() => market(t.symbol)}
              >
                <ChartNoAxesCombined />
              </IconButton>
            )}
            <IconButton
              title={"移除 " + t.symbol}
              disabled={p.targets.length <= 1}
              onClick={() => setPool(p.targets.filter((_, j) => j !== i))}
            >
              <X />
            </IconButton>
          </div>
        ))}
      </div>
      <div className="row spread pool-foot">
        <Button tone="link" disabled={p.targets.length >= 12} onClick={() => setPicker(p.targets.length)}>
          <CirclePlus />
          添加标的
        </Button>
        {rotation ? <small>入选后等权分配</small> : <Total n={sum(p.targets)} />}
      </div>
      {picker != null && (
        <FundPicker
          sources={sources}
          exclude={p.targets.map((t) => t.symbol)}
          close={() => setPicker(null)}
          select={(item) => {
            setNames((prev) => [...prev, item])
            if (addition) {
              const target = { symbol: item.symbol, weight: rotation ? null : "" }
              const pool = [...p.targets, target]
              const wasEqual = p.targets.every(
                (t) => Math.abs(Number(t.weight) - 100 / p.targets.length) < 0.011,
              )
              setPool(!rotation && wasEqual ? distribute(pool) : pool)
            } else setPool(p.targets.map((t, i) => (i === picker ? { ...t, symbol: item.symbol } : t)))
          }}
        />
      )}
    </>
  )
}
function Components({
  capital,
  parts,
  update,
  sources,
  add,
}: {
  capital: Decimal
  parts: Part[]
  update: (parts: Part[]) => void
  sources: Source[]
  add: () => void
}) {
  const [edit, setEdit] = useState<{ i: number; part: Part } | null>(null)
  const change = (p: Part, i: number) => update(parts.map((a, j) => (j === i ? p : a)))
  const allocate = (index: number, value: number | string) => update(allocateWeight(parts, index, value))
  return (
    <div>
      <div className="row spread pool-head">
        <b>资金分配</b>
        <Button tone="link" onClick={() => update(distribute(parts))}>
          <Equal />
          等权分配
        </Button>
      </div>
      <WeightBar items={parts.map((p, i) => ({ ...p, tint: color(i) }))} allocate={(w) => allocate(0, w)} />
      <div className="pool">
        {parts.map((p, i) => (
          <div className="pool-row" key={i}>
            <button
              className="pool-name"
              type="button"
              aria-description="编辑子策略"
              title="编辑子策略"
              onClick={() => setEdit({ part: p, i })}
            >
              <i style={{ backgroundColor: color(i) }} />
              <span>
                {p.name}
                <small>
                  {Number(capital) > 0 &&
                    Number(p.weight) > 0 &&
                    money((Number(capital) * Number(p.weight)) / 100, "CNY", 0) + " · "}
                  {ruleText(p)}
                </small>
              </span>
              <ChevronRight />
            </button>
            <Weight name={p.name} value={p.weight} change={(v) => allocate(i, v)} />
            {parts.length > 2 && (
              <IconButton
                title={"移除子策略 " + p.name}
                onClick={() =>
                  update(
                    fit(
                      parts.filter((_, j) => j !== i),
                      100,
                    ),
                  )
                }
              >
                <X />
              </IconButton>
            )}
          </div>
        ))}
      </div>
      <div className="row spread pool-foot">
        <Button tone="link" disabled={parts.length >= 8} onClick={add}>
          <CirclePlus />
          添加策略
        </Button>
        <Total n={sum(parts)} />
      </div>
      <small>
        {parts.length === 2 ? "两项比例联动，" : ""}
        点名称可编辑规则。初始资金只分配一次，之后各自交易和留存现金。
      </small>
      {edit && (
        <Modal
          title="编辑子策略"
          subtitle="更改只作用于当前组合，不影响原策略。"
          onDismiss={() => setEdit(null)}
        >
          <div className="stack">
            <Field label="子策略名称">
              <input
                value={edit.part.name}
                maxLength={60}
                onChange={(e) => setEdit({ ...edit, part: { ...edit.part, name: e.target.value } })}
              />
            </Field>
            <div>
              <PartFields
                nested
                sources={sources}
                part={edit.part}
                update={(part) => setEdit({ ...edit, part })}
              />
            </div>
            <ErrorLine error={validatePart(edit.part)} />
            <div className="modal-footer">
              <Button onClick={() => setEdit(null)}>取消</Button>
              <Button
                tone="solid"
                disabled={!!validatePart(edit.part)}
                onClick={() => {
                  change({ ...edit.part, name: edit.part.name.trim() }, edit.i)
                  setEdit(null)
                }}
              >
                应用修改
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  )
}

function Options({
  study: s,
  update,
  sources,
}: {
  study: Study
  update: (s: Study) => void
  sources: Source[]
}) {
  const { data } = useDesk()
  const [more, setMore] = useState(false)
  const [picker, setPicker] = useState(false)
  const set = (v: Partial<Study>) => update({ ...s, ...v })
  const current = s.benchmark
  const choices = [...new Set([...Object.keys(tickers), ...sources.map((t) => t.symbol), ...required(s)])]
  return (
    <div className="lab-options">
      <div className="pool-head">
        <b>回测区间</b>
        <div className="ranges">
          {[1, 3, 5].map((n) => (
            <button
              type="button"
              key={n}
              aria-pressed={yearsAgo(s.end, n) === s.start}
              onClick={() => set({ start: yearsAgo(data.today, n), end: data.today })}
            >
              近{n}年
            </button>
          ))}
        </div>
      </div>
      <div className="date-pair">
        <input
          type="date"
          aria-label="回测开始日"
          value={s.start}
          max={s.end}
          onChange={(e) => set({ start: e.target.value })}
        />
        <span>至</span>
        <input
          type="date"
          aria-label="回测结束日"
          value={s.end}
          max={data.today}
          min={s.start}
          onChange={(e) => set({ end: e.target.value })}
        />
      </div>
      <div className="lab-form">
        <Field label="初始资金（元）">
          <input
            aria-label="初始资金（元）"
            type="number"
            min=".01"
            step=".01"
            max="10000000000"
            value={s.capital}
            onChange={(e) => set({ capital: e.target.value })}
          />
        </Field>
        <Field label="对比基准">
          <select
            aria-label="对比基准"
            value={current ?? ""}
            onChange={(e) =>
              e.target.value === "more" ? setPicker(true) : set({ benchmark: e.target.value || null })
            }
          >
            {choices.map((t) => (
              <option key={t} value={t}>
                {label(t, sources)}
              </option>
            ))}
            <option value="more">查找其他 ETF…</option>
            <option value="">不设基准</option>
          </select>
        </Field>
      </div>
      <button type="button" className="cost-toggle" aria-expanded={more} onClick={() => setMore(!more)}>
        <Settings2 />
        <span>交易成本</span>
        <small>
          佣金 {s.fee_bps} bp · 最低 {money(s.min_fee, "CNY", 2)} · 滑点 {s.slippage_bps} bp
        </small>
        <ChevronRight />
      </button>
      {more && (
        <div className="cost-form">
          <div className="lab-form">
            <Field label="佣金 (bp)">
              <input
                type="number"
                value={s.fee_bps}
                min="0"
                step=".01"
                max="100"
                onChange={(e) => set({ fee_bps: e.target.value })}
              />
            </Field>
            <Field label="最低 (元)">
              <input
                type="number"
                value={s.min_fee}
                min="0"
                step=".01"
                max="1000"
                onChange={(e) => set({ min_fee: e.target.value })}
              />
            </Field>
            <Field label="滑点 (bp)">
              <input
                type="number"
                value={s.slippage_bps}
                min="0"
                step=".01"
                max="100"
                onChange={(e) => set({ slippage_bps: e.target.value })}
              />
            </Field>
            <Field label="买入限价上浮 (%)">
              <input
                type="number"
                value={s.buy_gap_pct ?? 2}
                min="0"
                max="20"
                step=".01"
                onChange={(e) => set({ buy_gap_pct: e.currentTarget.value })}
              />
            </Field>
          </div>
          <small>双边计佣金及滑点。1 bp = 0.01%。按前收加上浮比例预留买入资金，开盘超限不成交。</small>
        </div>
      )}
      {picker && (
        <FundPicker
          sources={sources}
          exclude={[]}
          close={() => setPicker(false)}
          select={(f) => set({ benchmark: f.symbol })}
        />
      )}
    </div>
  )
}
export function Editor({
  study: s,
  sources,
  update,
  busy,
  progress,
  error,
  run,
  add,
  missing,
  notice,
}: {
  study: Study
  sources: Source[]
  update: (s: Study) => void
  busy: boolean
  progress: string
  error: string
  run: (refresh: boolean) => void
  add: () => void
  missing: string[]
  notice?: string
}) {
  const { market } = useDesk()
  const multi = s.parts.length > 1
  const symbols = required(s)
  const components = [...new Set(s.parts.flatMap((p) => p.targets.map((t) => t.symbol)))]
  const dates = sources
    .filter((t) => symbols.includes(t.symbol))
    .map((t) => t.end)
    .sort()
  return (
    <section className="card lab-editor" id="lab-editor">
      <div className="row spread editor-title">
        <h2>
          <SlidersHorizontal />
          {multi ? "组合参数" : "策略参数"}
        </h2>
      </div>
      <fieldset disabled={busy}>
        {multi ? (
          <Components
            capital={s.capital}
            parts={s.parts}
            sources={sources}
            update={(parts) => update({ ...s, parts })}
            add={add}
          />
        ) : (
          <PartFields part={s.parts[0]} sources={sources} update={(p) => update({ ...s, parts: [p] })} />
        )}
        {components.length >= 2 &&
          components.length <= 6 &&
          components.every((code) => sources.some((x) => x.symbol === code)) && (
            <Button
              tone="link"
              className="lab-compare-markets"
              onClick={() => market(components[0], components)}
            >
              <ChartNoAxesCombined />
              比较 {components.length} 只标的行情
            </Button>
          )}
        <Options study={s} update={update} sources={sources} />
        {notice && <p className="sample-caption">{notice}</p>}
      </fieldset>
      <div className="lab-submit">
        <ErrorLine error={error} />
        <Button tone="solid" onClick={() => run(false)} busy={busy} disabled={!!error}>
          {!busy && <Play fill="currentColor" />}
          {busy ? progress || "正在回测" : missing.length ? "获取行情并回测" : "运行回测"}
        </Button>
        <div className="lab-cache">
          <Database />
          <span>
            {missing.length ? "需下载 " + missing.length + " 只 ETF 的公开行情" : "行情截至 " + dates[0]}
          </span>
          {!missing.length && (
            <Button tone="link" disabled={busy} onClick={() => run(true)}>
              <RefreshCw />
              刷新行情
            </Button>
          )}
        </div>
      </div>
    </section>
  )
}
