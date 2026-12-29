import { useDeferredValue, useState } from "react"
import { Check, Plus, Search, X } from "lucide-react"
import { fmt } from "../core/format"
import { type Decimal } from "../data"
import { Button, Modal } from "../ui"
import { listedOn, startAdvice, yearsAgo, type Asset, type Assets, type Edition, type Study } from "./model"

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

export const numberInput = (s: string) => (s === "" ? NaN : Number(s))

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
