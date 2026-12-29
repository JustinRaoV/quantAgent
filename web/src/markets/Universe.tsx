import { useId, useMemo, useRef, useState, type ReactNode } from "react"
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  SlidersHorizontal,
  ChevronDown,
  Download,
  GitCompareArrows,
  ListFilter,
  Search,
  Star,
  X,
} from "lucide-react"
import { encode, saveCsv } from "../csv"
import { fmt, pct } from "../core/format"
import { metrics, screen, type Thresholds } from "./screen"
import { Button } from "../ui"
import {
  amountLabel,
  indexName,
  limit,
  matches,
  peerKey,
  referenceText,
  short,
  sign,
  stamp,
  tone,
  totalFee,
  wideNumber,
  type FieldKey,
  type Item,
  type Scope,
} from "./model"

export function Favorite({
  q,
  watch,
  busy,
  toggle,
}: {
  q: Item
  watch: string[]
  busy: boolean
  toggle: (q: Item) => void
}) {
  const checked = watch.includes(q.symbol)
  const label = (checked ? "从自选移除 " : "加入自选 ") + q.symbol
  return (
    <button
      type="button"
      className="m-favorite"
      aria-pressed={checked}
      title={label}
      aria-label={label}
      disabled={busy}
      onClick={(e) => {
        e.stopPropagation()
        toggle(q)
      }}
    >
      <Star fill={checked ? "currentColor" : "none"} />
    </button>
  )
}
export function Percentile({ rank }: { rank: string | number | null | undefined }) {
  if (rank == null) return <>—</>
  return (
    <span className="m-percentile">
      <i>
        <span style={{ width: pct(rank) }} />
      </i>
      {pct(rank, 1)}
    </span>
  )
}
function Spark({ q }: { q: Item }) {
  const id = useId()
  const min = Math.min(...q.spark),
    diff = Math.max(...q.spark) - min
  const d = q.spark
    .map(
      (p, i) =>
        (i ? "L" : "M") +
        ((i * 84) / Math.max(q.spark.length - 1, 1)).toFixed(1) +
        " " +
        (diff ? 24 - (22 * (p - min)) / diff : 13).toFixed(1),
    )
    .join("")
  return (
    <svg className={"m-spark " + tone(q.spark.at(-1)! - q.spark[0])} viewBox="0 0 84 26" aria-hidden="true">
      <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
        <stop stopColor="currentColor" stopOpacity=".16" />
        <stop offset="1" stopColor="currentColor" stopOpacity="0" />
      </linearGradient>
      <path d={d + "V26H0Z"} fill={"url(#" + id + ")"} />
      <path
        d={d}
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
    </svg>
  )
}
type Value = number | string | null | undefined
type Col = {
  label: string
  get: (q: Item) => Value
  show?: (q: Item) => ReactNode
  help?: string
  isText?: boolean
}
const price: Col = { label: "最新价", get: (q) => q.price, show: (q) => <b>{fmt(q.price, 3)}</b> }
const change: Col = {
  label: "涨跌幅",
  get: (q) => q.pct,
  show: (q) => <b className={tone(q.pct)}>{sign(q.pct)}</b>,
}
const turnover: Col = {
  label: "成交额",
  get: (q) => q.amount,
  show: (q) => wideNumber(q.amount),
  help: "人民币元，来自行情快照",
}
const nav: Col = {
  label: "单位净值",
  get: (q) => q.nav?.value,
  show: (q) => (
    <>
      {fmt(q.nav?.value, 4)}
      <small>{short(q.nav?.day)}</small>
    </>
  ),
}
const current: Col = {
  label: "参考折溢价",
  get: (q) => q.indicative,
  show: (q) => <span className={tone(q.indicative)}>{sign(q.indicative)}</span>,
  help: "同一行情快照中，市价相对参考净值的偏离",
}
const actual: Col = {
  label: "同日折溢价",
  get: (q) => q.premium?.pct,
  show: (q) => (
    <>
      <span className={tone(q.premium?.pct)}>{sign(q.premium?.pct)}</span>
      <small>{short(q.premium?.day)}</small>
    </>
  ),
  help: "最近同日收盘价与单位净值配对",
}
const spark: Col = {
  label: "近 30 日",
  get: (q) => q.r30,
  show: (q) => (
    <span title={q.r30 == null ? "不足 30 个交易日，显示已有走势" : "近 30 日总收益 " + sign(q.r30)}>
      <Spark q={q} />
      <span className="sr-only">{sign(q.r30)}</span>
    </span>
  ),
  help: "最近 30 个交易日总收益，历史较短时仅显示已有走势",
}
const navRank: Col = {
  label: "溢价分位",
  get: (q) => q.premium?.rank,
  show: (q) => <Percentile rank={q.premium?.rank} />,
  help: "最多近 250 个配对日，数值越大代表当前折溢价相对历史越高",
}
const pe: Col = { label: "PE (TTM)", get: (q) => q.ref?.pe, show: (q) => fmt(q.ref?.pe) }
const peRank: Col = {
  label: "PE 分位",
  get: (q) => q.ref?.pe_rank,
  show: (q) => <Percentile rank={q.ref?.pe_rank} />,
}
const pb: Col = { label: "PB (MRQ)", get: (q) => q.ref?.pb, show: (q) => fmt(q.ref?.pb) }
const payout: Col = {
  label: "基金分红率",
  get: (q) => q.distribution.ratio,
  show: (q) => (
    <>
      {pct(q.distribution.ratio)}
      <small>
        {q.distribution.ratio == null
          ? q.distribution.converted
            ? "含折算"
            : "不足一年"
          : q.distribution.count + " 次"}
      </small>
    </>
  ),
  help: "截至最近日线，近 12 个月按除息日统计的每份现金分红 ÷ 期末收盘价",
}
const income: Col = { label: "指数股息率", get: (q) => q.ref?.dividend, show: (q) => pct(q.ref?.dividend) }
const fee: Col = {
  label: "管理+托管",
  get: totalFee,
  show: (q) => pct(totalFee(q)),
  help: "年化管理费率与托管费率之和，未含其他费用",
}
const tracker: Col = {
  label: "跟踪标的",
  get: (q) => q.profile?.tracker,
  show: (q) => indexName(q),
  isText: true,
}
const priceDay: Col = {
  label: "行情日期",
  get: (q) => q.day,
  isText: true,
  show: (q) => (q.at ? stamp(q.at).slice(5) : q.day),
}
const navDay: Col = { label: "日线截至", get: (q) => q.end, isText: true }
const ret = (label: string, key: "r5" | "r20" | "r60" | "r120" | "r250" | "ytd" | "drawdown"): Col => ({
  label,
  get: (q) => q[key],
  show: (q) => <span className={tone(q[key])}>{sign(q[key])}</span>,
})
const share: Col = {
  label: "规模 (亿)",
  get: (q) => q.profile?.size,
  show: (q) => (
    <>
      {fmt(q.profile?.size)}
      <small>{q.profile?.size_day ?? ""}</small>
    </>
  ),
}
const fields: Record<FieldKey, { label: string; cols: Col[]; note: string }> = {
  price: {
    label: "行情",
    cols: [price, change, spark, turnover, nav, current, actual, pe, peRank, ret("年内", "ytd"), priceDay],
    note: "收盘价或最近行情快照，可能延迟。年内收益与走势按日线计算，计入分红与折算。",
  },
  premium: {
    label: "折溢价",
    cols: [
      price,
      { label: "参考净值", get: (q) => q.iopv, show: (q) => fmt(q.iopv, 4) },
      current,
      nav,
      actual,
      navRank,
      { label: "中位数", get: (q) => q.premium?.median, show: (q) => sign(q.premium?.median) },
      { label: "最低", get: (q) => q.premium?.min, show: (q) => sign(q.premium?.min) },
      { label: "最高", get: (q) => q.premium?.max, show: (q) => sign(q.premium?.max) },
      { label: "样本数", get: (q) => q.premium?.count },
      priceDay,
    ],
    note: "参考折溢价以行情快照为准。同日折溢价按实际收盘价与当日单位净值计算。分位、中位数和极值取最近最多 250 个配对日。",
  },
  valuation: {
    label: "指数估值",
    cols: [
      tracker,
      pe,
      peRank,
      pb,
      { label: "PB 分位", get: (q) => q.ref?.pb_rank, show: (q) => <Percentile rank={q.ref?.pb_rank} /> },
      income,
      payout,
      {
        label: "其他参考",
        get: (q) => q.ref?.gold || q.ref?.five,
        show: (q) => (q.ref?.gold || q.ref?.five ? referenceText(q) : "—"),
        isText: true,
      },
      { label: "估值数据日", get: (q) => q.ref?.day, isText: true },
    ],
    note: "PE、PB、指数股息率取跟踪指数。基金分红率取截至最近日线的 12 个月每份现金分红除以收盘价。历史分位来自雪球基金，最长近十年。黄金用上金所收盘价，人民币国债用中债收益率曲线。",
  },
  returns: {
    label: "收益风险",
    cols: [
      spark,
      ret("5 日", "r5"),
      ret("20 日", "r20"),
      ret("60 日", "r60"),
      ret("120 日", "r120"),
      ret("250 日", "r250"),
      ret("年内", "ytd"),
      ret("最大回撤", "drawdown"),
      { label: "年化波动", get: (q) => q.volatility, show: (q) => pct(q.volatility) },
      navDay,
    ],
    note: "总收益按交易日计算，除息日计入分红，不含交易成本。回撤和年化波动取最近 250 个交易日的收益，历史不足时留空。",
  },
  profile: {
    label: "费率规模",
    cols: [
      tracker,
      { label: "管理人", get: (q) => q.profile?.manager, isText: true },
      share,
      { label: "管理费", get: (q) => q.profile?.fee, show: (q) => pct(q.profile?.fee) },
      { label: "托管费", get: (q) => q.profile?.custody, show: (q) => pct(q.profile?.custody) },
      fee,
      payout,
      {
        label: "每份分红",
        get: (q) => q.distribution.cash,
        show: (q) => fmt(q.distribution.cash, 4),
        help: "同口径，人民币元/份",
      },
      { label: "成交量", get: (q) => q.volume, show: amountLabel },
      turnover,
      { label: "成立日期", get: (q) => q.profile?.established, isText: true },
    ],
    note: "规模为基金披露的净资产（亿元），费率为年费率。费用已在净值中计提。分红统计截至最近日线的 12 个月，按除息日计算。",
  },
}
type Sort = { col: Col; ascending: boolean }
function order(a: Item, b: Item, { col, ascending }: Sort) {
  const x = col.get(a),
    y = col.get(b)
  if (x == null || x === "") return y == null || y === "" ? 0 : 1
  if (y == null || y === "") return -1
  return (
    (ascending ? 1 : -1) * (col.isText ? String(x).localeCompare(String(y), "zh-CN") : Number(x) - Number(y))
  )
}
function csv(items: Item[], key: FieldKey) {
  const cols = fields[key].cols.filter((c) => c !== priceDay && c !== navDay && c.label !== "估值数据日")
  const rows = [
    encode([
      "标的",
      "证券代码",
      ...cols.map((c) => (c === spark ? "近30日总收益 (%)" : c.label)),
      "价格日",
      "行情时间 (北京)",
      "净值日",
      "同日配对日",
      "配对收盘价",
      "配对净值",
      "近12月分红次数",
      "分红率分母收盘价",
      "估值数据日",
      "日线日期",
      "规模日期",
      "成交额单位",
      "其他参考单位",
      "百分比单位",
    ]),
  ]
  for (const q of items)
    rows.push(
      encode([
        q.name,
        q.symbol,
        ...cols.map((c) => c.get(q)),
        q.day,
        q.at ? stamp(q.at) : null,
        q.nav?.day,
        q.premium?.day,
        q.premium?.close,
        q.premium?.nav,
        q.distribution.count,
        q.distribution.close,
        q.ref?.day,
        q.end,
        q.profile?.size_day,
        "元",
        q.ref?.gold ? "元/克" : q.ref?.five ? "5年国债收益率 (%)" : "",
        "百分点",
      ]),
    )
  saveCsv(rows, "ETF-" + fields[key].label + ".csv")
}
const scopes: Scope[] = ["全部", "自选", "计划", "持仓", "同标的", "已选"]
const nameColumn: Col = { label: "标的名称", get: (q) => q.name, isText: true }
export function Universe({
  items,
  watch,
  owned,
  planned,
  focus,
  checking,
  onStar,
  selected,
  select,
  open,
  peers,
  scope,
  setScope,
  group,
  setGroup,
  compare,
  backtest,
  clear,
  query,
  setQuery,
}: {
  items: Item[]
  watch: string[]
  owned: string[]
  planned: string[]
  focus: Item
  checking: boolean
  onStar: (q: Item) => void
  selected: string[]
  select: (q: Item) => void
  open: (q: Item) => void
  peers: Item[]
  scope: Scope
  setScope: (s: Scope) => void
  group: FieldKey
  setGroup: (s: FieldKey) => void
  compare: () => void
  backtest: () => void
  clear: () => void
  query: string
  setQuery: (q: string) => void
}) {
  const [sort, sortBy] = useState<Sort | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const [thresholds, apply] = useState<Thresholds>({})
  const [expanded, expand] = useState(false)
  const panelId = useId()
  const filter = useMemo(() => screen(thresholds), [thresholds])
  const count = filter.active.length
  const clearAll = () => {
    apply({})
    setQuery("")
    setScope("全部")
    ref.current?.scrollTo(0, 0)
  }
  const view = fields[group]
  const active = sort && (view.cols.includes(sort.col) || sort.col === nameColumn) ? sort : null
  const rows = useMemo(() => {
    const pool = scope === "同标的" ? peers : items
    const filtered = pool.filter(
      (q) =>
        (scope === "自选"
          ? watch.includes(q.symbol)
          : scope === "计划"
            ? planned.includes(q.symbol)
            : scope === "持仓"
              ? owned.includes(q.symbol)
              : scope === "已选"
                ? selected.includes(q.symbol)
                : true) &&
        matches(q, query) &&
        filter.allows(q),
    )
    return active ? filtered.sort((a, b) => order(a, b, active)) : filtered
  }, [scope, peers, items, watch, owned, planned, selected, query, active, filter])
  function switchGroup(k: FieldKey) {
    sortBy(null)
    setGroup(k)
    ref.current?.scrollTo(0, 0)
  }
  function th(col: Col) {
    const chosen = active?.col === col
    const Arrow = chosen ? (active.ascending ? ArrowUp : ArrowDown) : ArrowUpDown
    return (
      <th
        key={col.label}
        scope="col"
        aria-sort={chosen ? (active.ascending ? "ascending" : "descending") : "none"}
      >
        <button
          type="button"
          onClick={() => {
            sortBy(chosen ? (active.ascending ? null : { col, ascending: true }) : { col, ascending: false })
            ref.current?.scrollTo({ top: 0 })
          }}
          aria-label={"按" + col.label + "排序"}
          title={col.help ?? "点击切换降序、升序、默认顺序"}
        >
          {col.label}
          <Arrow />
        </button>
      </th>
    )
  }
  return (
    <section className="card m-board">
      <div className="m-table-tools">
        <h2>
          标的列表<span>{rows.length}</span>
        </h2>
        <div className="m-nav" role="group" aria-label="表格指标">
          {(Object.keys(fields) as FieldKey[]).map((k) => (
            <button type="button" key={k} aria-pressed={group === k} onClick={() => switchGroup(k)}>
              {fields[k].label}
            </button>
          ))}
        </div>
        <div className="m-table-options">
          <label className="m-filter">
            <Search />
            <input
              type="search"
              aria-label="筛选本地标的"
              placeholder="名称 / 代码"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value)
                ref.current?.scrollTo(0, 0)
              }}
            />
          </label>
          <label className="m-scope">
            <ListFilter />
            <select
              aria-label="列表范围"
              value={scope}
              onChange={(e) => {
                setScope(e.target.value as Scope)
                ref.current?.scrollTo(0, 0)
              }}
            >
              {scopes.map((s) => (
                <option disabled={s === "同标的" && !peerKey(focus)} key={s}>
                  {s}
                </option>
              ))}
            </select>
            <ChevronDown />
          </label>
          <button
            className="icon-button m-filter-toggle"
            type="button"
            title="条件筛选"
            aria-label={count ? "条件筛选 · 已设 " + count + " 项" : "条件筛选"}
            aria-controls={expanded ? panelId : undefined}
            aria-expanded={expanded}
            data-active={!!count}
            onClick={() => expand((v) => !v)}
          >
            <SlidersHorizontal />
            {!!count && <b>{count}</b>}
          </button>
          <button
            className="icon-button"
            type="button"
            title="导出当前表格 CSV"
            disabled={!rows.length}
            aria-label="导出当前表格 CSV"
            onClick={() => csv(rows, group)}
          >
            <Download />
          </button>
        </div>
      </div>
      {(expanded || count > 0) && (
        <div id={panelId} className="m-thresholds">
          {expanded && (
            <div className="m-fields">
              {metrics.map((rule) => {
                const invalid = filter.invalid.some((f) => f.key === rule.key)
                return (
                  <label key={rule.key}>
                    <span>
                      {rule.label} {rule.sign}
                    </span>
                    <span className="m-criterion">
                      <input
                        type="text"
                        inputMode="decimal"
                        placeholder="不限"
                        autoComplete="off"
                        maxLength={16}
                        aria-label={
                          rule.label + (rule.sign === "≤" ? "上限" : "下限") + " (" + rule.unit + ")"
                        }
                        aria-invalid={invalid}
                        value={thresholds[rule.key] ?? ""}
                        onChange={(e) => {
                          apply({ ...thresholds, [rule.key]: e.target.value })
                          ref.current?.scrollTo(0, 0)
                        }}
                      />
                      <span>{rule.unit}</span>
                    </span>
                  </label>
                )
              })}
            </div>
          )}
          <div className="m-filter-stats">
            <span role="status">
              {filter.invalid.length
                ? filter.invalid
                    .map(
                      (r) =>
                        r.label +
                        "请输入" +
                        (r.max != null ? r.min + " 到 " + r.max + " 的数字" : "不低于 " + r.min + " 的数字"),
                    )
                    .join("，")
                : expanded
                  ? "匹配 " +
                    rows.length +
                    " 只 · 缺少所筛数据的标的会被排除。仅影响列表和导出，折价填负值，各项日期见表格。"
                  : filter.active.map((r) => r.label + " " + r.sign + " " + r.limit + r.unit).join(" · ")}
            </span>
            <button type="button" disabled={!count} onClick={() => apply({})}>
              清除条件
            </button>
            {expanded && (
              <button type="button" onClick={() => expand(false)}>
                收起
              </button>
            )}
          </div>
        </div>
      )}
      {selected.length > 0 && (
        <div className="m-selection">
          <div className="m-chips">
            <b>
              已选 {selected.length}/{limit}
            </b>
            {selected.map((s) => (
              <button
                type="button"
                key={s}
                onClick={() => select(items.find((q) => q.symbol === s)!)}
                aria-label={"移除对比 " + s}
              >
                {s.slice(0, 6)}
                <X />
              </button>
            ))}
          </div>
          <div className="m-sel-actions">
            <Button tone="quiet" onClick={clear}>
              清空
            </Button>
            <Button onClick={backtest}>用所选回测</Button>
            <Button tone="solid" disabled={selected.length < 2} onClick={compare}>
              <GitCompareArrows />
              对比走势
            </Button>
          </div>
        </div>
      )}
      {rows.length ? (
        <div
          role="region"
          tabIndex={0}
          ref={ref}
          className="m-table-wrap"
          aria-label={view.label + "表，左右滚动查看更多"}
        >
          <table className="m-table" aria-label={"ETF " + view.label}>
            <thead>
              <tr>
                {th(nameColumn)}
                {view.cols.map(th)}
              </tr>
            </thead>
            <tbody>
              {rows.map((q) => {
                const selectedRow = selected.includes(q.symbol)
                return (
                  <tr key={q.symbol} data-active={q.symbol === focus.symbol} onClick={() => open(q)}>
                    <td>
                      <div className="m-namecell">
                        <label onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            aria-label={"选择对比 " + q.symbol}
                            checked={selectedRow}
                            disabled={!selectedRow && selected.length >= limit}
                            onChange={() => select(q)}
                          />
                        </label>
                        <Favorite q={q} watch={watch} busy={checking} toggle={onStar} />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            open(q)
                          }}
                          title={q.profile?.full || q.name}
                        >
                          <span className="sr-only">查看 </span>
                          <b>{q.name}</b>{" "}
                          <small>
                            {q.symbol}
                            {owned.includes(q.symbol) && <span>持仓</span>}
                            {q.issues.length > 0 && <span title={q.issues.join("。")}>待核对</span>}
                          </small>
                        </button>
                      </div>
                    </td>
                    {view.cols.map((c) => (
                      <td key={c.label}>{c.show ? c.show(q) : (c.get(q) ?? "—")}</td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="m-blank">
          {count
            ? "没有符合筛选条件的标的"
            : query
              ? "没有匹配的本地标的"
              : scope === "自选"
                ? "点击标的旁的星标，加入自选。"
                : scope === "计划"
                  ? "暂无已下载且绑定到本计划的沪深 ETF。"
                  : scope === "持仓"
                    ? "已下载的 ETF 与持仓暂无交集。"
                    : scope === "已选"
                      ? "请先勾选要比较的标的。"
                      : "没有匹配标的"}
          <Button tone="link" onClick={clearAll}>
            显示全部
          </Button>
        </div>
      )}
      <div className="m-table-note">{view.note}</div>
    </section>
  )
}
