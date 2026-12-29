import { useEffect, useMemo, useRef, useState, type RefObject } from "react"
import {
  ArrowLeft,
  Bookmark,
  Check,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  Filter,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Star,
  Trash2,
  X,
} from "lucide-react"
import { readSaved, storeName } from "./catalog"
import { Button, ErrorLine, IconButton, Modal, useNarrow } from "../ui"
import {
  assets,
  groupOptions,
  initialFilters,
  limits,
  stockBoards,
  stockHints,
  themesFor,
  thresholds,
  type Filters,
} from "./criteria"
import { clientName, countText, matchesAll, norm, type Kind, type Security } from "./model"

function Saves({
  kind,
  value,
  apply,
  close,
}: {
  kind: Kind
  value: Filters
  apply: (f: Filters) => void
  close: () => void
}) {
  const [list, put] = useState(() => readSaved(kind))
  const [name, set] = useState(""),
    [error, fail] = useState("")
  function save(rows: typeof list) {
    try {
      localStorage.setItem(storeName(kind), JSON.stringify(rows))
      window.dispatchEvent(new Event("qa:screens"))
      put(rows)
      set("")
      fail("")
    } catch {
      fail("无法保存筛选条件，请检查本机存储权限。")
    }
  }
  return (
    <Modal
      title={(kind === "etf" ? "ETF" : "股票") + "筛选方案"}
      subtitle="保存后可在看盘侧栏直接打开。每次按本机最新快照重新筛选。"
      onDismiss={close}
    >
      <form
        className="sc-save"
        onSubmit={(e) => {
          e.preventDefault()
          if (!name.trim()) return
          if (list.some((x) => x.name === name.trim())) {
            fail("这个名称已使用，请换一个名称。")
            return
          }
          if (thresholds(kind, value).some((x) => !x.valid)) {
            fail("请先修正无效条件。")
            return
          }
          save([{ name: name.trim(), filters: value }, ...list])
        }}
      >
        <input
          maxLength={36}
          value={name}
          autoFocus
          aria-label="筛选方案名称"
          placeholder="为当前条件命名"
          onChange={(e) => set(e.target.value)}
        />
        <Button type="submit" tone="solid" disabled={!name.trim()}>
          保存当前
        </Button>
      </form>
      <ErrorLine error={error} />
      {list.map((x, i) => (
        <div className="sc-saved" key={x.name}>
          <button
            onClick={() => {
              apply(x.filters)
              close()
            }}
          >
            <span>{x.name}</span>套用
          </button>
          <IconButton title={"删除 " + x.name} onClick={() => save(list.filter((_, j) => i !== j))}>
            <Trash2 />
          </IconButton>
        </div>
      ))}
    </Modal>
  )
}

export function FilterBar({
  kind,
  items,
  filters,
  change,
  apply,
  reset,
  back,
  search,
  watchCount,
  matched,
}: {
  matched: number
  kind: Kind
  items: Security[]
  filters: Filters
  change: (part: Partial<Filters>) => void
  apply: (f: Filters) => void
  reset: () => void
  back?: () => void
  search: RefObject<HTMLInputElement | null>
  watchCount: number
}) {
  const f = filters,
    etf = kind === "etf",
    topics = themesFor(kind)
  const [more, expand] = useState(false),
    [picker, pick] = useState(false),
    [saves, save] = useState(false),
    [indexText, type] = useState("")
  const { groups, managers, areas, periods, counts, featured } = useMemo(() => {
    const values = (key: "manager" | "area" | "period") =>
      [...new Set(items.map((x) => x[key]).filter((x): x is string => !!x))].sort((a, b) =>
        a.localeCompare(b, "zh-CN"),
      )
    const counts: Record<string, number> = {}
    for (const item of items) {
      const key = etf ? item.asset! : item.board
      counts[key] = (counts[key] || 0) + 1
    }
    return {
      groups: groupOptions(items),
      managers: values("manager"),
      areas: values("area"),
      periods: values("period").reverse(),
      counts,
      featured: topics.map((t) => items.filter(t[2]).length),
    }
  }, [items, etf, topics])
  const small = useNarrow(860)
  const [expanded, reveal] = useState(false)
  const keyFold = "qa-criteria-" + kind
  const [folded, fold] = useState(() => localStorage.getItem(keyFold) !== "visible")
  const collapsed = small ? !expanded : folded
  const [allTopics, showAll] = useState(false)
  const [capacity, fit] = useState(Infinity)
  const strip = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (small || !strip.current) return
    const el = strip.current
    const buttons = Array.from(el.children) as HTMLElement[]
    const observer = new ResizeObserver(() => {
      if (!el.clientWidth) return
      const right = el.getBoundingClientRect().right
      const ends = buttons.map((btn) => btn.getBoundingClientRect().right)
      const first = ends.findIndex((end) => end > right - 40)
      fit((ends.at(-1) ?? 0) <= right || first < 0 ? Infinity : first)
    })
    observer.observe(el)
    buttons.forEach((b) => observer.observe(b))
    return () => observer.disconnect()
  }, [small, featured])
  const checks = thresholds(kind, f)
  const selected = groups.find((g) => g.key === f.peer)
  const additional = checks.length + Number(f.liquid) + Number(f.withHistory) + Number(!!f.basis)
  const tags = (["asset", "market", "style", "manager", "area", "period", "noST"] as const).filter(
    (key) => f[key],
  )
  const hidden = tags.length + additional + Number(!!f.peer)
  const clearGroup = () => {
    if (back) back()
    else change({ peer: "" })
  }
  const key = etf ? "asset" : "market"
  const label = etf ? "跟踪指数" : "所属行业"
  const selectors = (etf ? assets : stockBoards).filter((x) => counts[x])
  const filtered = picker ? groups.filter((g) => matchesAll(norm(g.key + " " + g.keywords), indexText)) : []
  function chooser(name: string, val: string, options: string[], attr: keyof Filters) {
    return (
      <select aria-label={name} value={val} onChange={(e) => change({ [attr]: e.target.value })}>
        <option value="">{name}</option>
        {options.map((t) => (
          <option key={t} value={t}>
            {attr === "manager" ? clientName(t) : t}
          </option>
        ))}
      </select>
    )
  }
  return (
    <section className="card sc-filter" aria-label={(etf ? "ETF" : "股票") + "筛选条件"}>
      <div className="sc-first">
        <label className="sc-search">
          <Search />
          <input
            ref={search}
            value={f.q}
            maxLength={90}
            aria-label={etf ? "搜索全市场 ETF" : "搜索全市场股票"}
            placeholder={
              small
                ? etf
                  ? "搜索 ETF 或指数"
                  : "搜索股票或行业"
                : etf
                  ? "代码、名称、指数或基金公司"
                  : "代码、名称、行业或公司全称"
            }
            onChange={(e) => change({ q: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Escape") change({ q: "" })
            }}
          />
          {f.q ? (
            <IconButton
              title="清除关键词"
              onClick={() => {
                change({ q: "" })
                search.current?.focus()
              }}
            >
              <X />
            </IconButton>
          ) : (
            <kbd>{/mac|ipad|iphone/i.test(navigator.platform) ? "⌘ K" : "Ctrl K"}</kbd>
          )}
        </label>
        <div className="sc-focus-group">
          <button
            type="button"
            className="sc-watch"
            aria-pressed={f.watch}
            onClick={() => change({ watch: !f.watch })}
          >
            <Star fill={f.watch ? "currentColor" : "none"} />
            自选 {watchCount > 0 ? watchCount : ""}
          </button>
          <div className="sc-quick">
            <div className="sc-scroll" ref={strip}>
              {topics.map(
                ([t, label], i) =>
                  featured[i] > 0 && (
                    <button
                      key={t}
                      style={
                        !small && featured.slice(0, i).filter((n) => n > 0).length >= capacity
                          ? { visibility: "hidden" }
                          : undefined
                      }
                      onClick={() => apply({ ...initialFilters(), theme: f.theme === t ? "" : t })}
                      aria-pressed={f.theme === t}
                      title={
                        (stockHints[t] ? stockHints[t] + " · " : "") +
                        featured[i] +
                        " 只 · 快捷切换并重置其他条件"
                      }
                    >
                      {label}
                    </button>
                  ),
              )}
            </div>
            {!small && capacity !== Infinity && (
              <IconButton
                className="sc-all-topics"
                title="所有快捷筛选"
                aria-haspopup="dialog"
                onClick={() => showAll(true)}
              >
                <Ellipsis />
              </IconButton>
            )}
          </div>
        </div>
        {!small && (
          <Button
            tone={collapsed ? "soft" : "quiet"}
            aria-expanded={!collapsed}
            aria-controls={"criteria-" + kind}
            aria-label={collapsed ? "展开筛选条件" : "收起筛选条件"}
            className="sc-fold"
            onClick={() => {
              localStorage.setItem(keyFold, folded ? "visible" : "hidden")
              fold(!folded)
            }}
          >
            筛选{collapsed && hidden ? " " + hidden : ""}
            {collapsed ? <ChevronDown /> : <ChevronUp />}
          </Button>
        )}
        {small && (
          <Button
            className="sc-show"
            tone={hidden ? "soft" : "quiet"}
            aria-expanded={!collapsed}
            aria-controls={"criteria-" + kind}
            onClick={() => reveal(!expanded)}
          >
            <SlidersHorizontal />
            筛选{hidden ? " " + hidden : ""}
          </Button>
        )}
        <Button
          className="sc-saves"
          tone="quiet"
          aria-label="筛选方案"
          title="筛选方案"
          onClick={() => save(true)}
        >
          <Bookmark />
          <span>筛选方案</span>
        </Button>
      </div>
      {allTopics && (
        <Modal title="快捷筛选" subtitle="选择一项将重置当前条件" onDismiss={() => showAll(false)}>
          <div className="sc-shortcuts">
            {topics.map(
              ([t, label], i) =>
                featured[i] > 0 && (
                  <button
                    key={t}
                    aria-pressed={f.theme === t}
                    onClick={() => {
                      showAll(false)
                      apply({ ...initialFilters(), theme: f.theme === t ? "" : t })
                    }}
                  >
                    <span>
                      <b>{label}</b>
                      {stockHints[t] && <small>{stockHints[t]}</small>}
                    </span>
                    <span>
                      {countText(featured[i])} 只{f.theme === t && <Check />}
                    </span>
                  </button>
                ),
            )}
          </div>
        </Modal>
      )}
      <div hidden={collapsed} id={"criteria-" + kind} className="sc-criteria">
        <div className="sc-categories">
          <span>{etf ? "资产类别" : "上市板块"}</span>
          <div className="sc-scroll">
            {["", ...selectors].map((a) => (
              <button
                key={a}
                aria-pressed={f[key] === a}
                onClick={() => change({ [key]: a, peer: "", theme: "" })}
              >
                {a || "全部"}
                <small>{countText(a ? counts[a] : items.length)}</small>
              </button>
            ))}
          </div>
        </div>
        <div className="sc-filters">
          <button
            type="button"
            className={"sc-group-btn" + (f.peer ? " chosen" : "")}
            onClick={() => {
              type("")
              pick(true)
            }}
            title={selected?.title || label}
            aria-label={label + (selected ? " " + selected.title : "")}
          >
            <span>{selected?.title || (f.peer ? "已选分组已失效" : label)}</span>
            <ChevronDown />
          </button>
          {etf ? (
            <>
              {chooser("全部交易所", f.market, ["沪市 ETF", "深市 ETF"], "market")}
              {chooser("管理方式", f.style, ["跟踪", "增强", "主动", "货币"], "style")}
              {chooser("基金公司", f.manager, managers, "manager")}
            </>
          ) : (
            <>
              {chooser("上市地区", f.area, areas, "area")}
              {chooser("最新报告期", f.period, periods, "period")}
              <label className="sc-checkbox">
                <input
                  type="checkbox"
                  checked={f.noST}
                  onChange={(e) => change({ noST: e.target.checked })}
                />
                排除 ST 与退市整理
              </label>
            </>
          )}
          <Button
            className="sc-advanced"
            aria-expanded={more}
            aria-controls={"advanced-" + kind}
            tone={additional ? "soft" : ""}
            onClick={() => expand(!more)}
          >
            <SlidersHorizontal />
            更多条件{additional ? " · " + additional : ""}
            <ChevronDown />
          </Button>
          <Button className="sc-reset" tone="quiet" onClick={reset}>
            <RotateCcw />
            重置
          </Button>
        </div>
        {more && (
          <div id={"advanced-" + kind} className="sc-extra">
            <div className="sc-checks">
              <label className="sc-checkbox">
                <input
                  type="checkbox"
                  checked={f.liquid}
                  onChange={(e) => change({ liquid: e.target.checked })}
                />
                仅最新日有成交且量额可核对
              </label>
              <label className="sc-checkbox">
                <input
                  type="checkbox"
                  checked={f.withHistory}
                  onChange={(e) => change({ withHistory: e.target.checked })}
                />
                近 250 日收益可用且日线已更新
              </label>
              {etf && chooser("全部估值口径", f.basis, ["中证 · 总股本", "国证 · 滚动", "蛋卷基金"], "basis")}
              <Button
                tone="link"
                onClick={() => change({ bounds: {}, liquid: false, withHistory: false, basis: "" })}
              >
                清空更多条件
              </Button>
            </div>
            <div className="sc-bounds">
              {limits[kind].map((l) => {
                const invalid = checks.some((c) => c.key === l.key && !c.valid)
                return (
                  <label key={l.key} className={invalid ? "sc-invalid" : ""}>
                    <span>{l.label}</span>
                    <span>
                      <b>{l.dir}</b>
                      <input
                        inputMode="decimal"
                        placeholder="不限"
                        maxLength={18}
                        aria-invalid={invalid}
                        value={f.bounds[l.key] || ""}
                        aria-label={l.label + l.dir}
                        onChange={(e) => change({ bounds: { ...f.bounds, [l.key]: e.target.value } })}
                      />
                      <small>{l.unit}</small>
                    </span>
                  </label>
                )
              })}
            </div>
            <small>
              缺失数据不命中数值条件。
              {etf
                ? "折溢价保留正负号，负数表示折价。"
                : "成交额与市值按各自交易币种，财务金额按人民币。"}{" "}
              仅用于研究筛选。
            </small>
          </div>
        )}
        {small && (
          <div className="sc-apply">
            <span>已匹配 {countText(matched)} 只</span>
            <Button tone="solid" onClick={() => reveal(false)}>
              查看结果
            </Button>
          </div>
        )}
      </div>
      {(hidden > 0 || f.theme || f.watch) && (
        <div className="sc-tags">
          {tags.map((tag) => (
            <button key={tag} onClick={() => change({ [tag]: tag === "noST" ? false : "" })}>
              {tag === "noST" ? "排除 ST 与退市整理" : f[tag]}
              <X />
            </button>
          ))}
          {back && (
            <button className="sc-back" onClick={back}>
              <ArrowLeft />
              返回筛选
            </button>
          )}
          {f.peer && (
            <button onClick={clearGroup}>
              {selected?.title || f.peer}
              <X />
            </button>
          )}
          {f.theme && (
            <button onClick={() => change({ theme: "" })}>
              {stockHints[f.theme] || topics.find(([key]) => key === f.theme)?.[1]}
              <X />
            </button>
          )}
          {f.watch && (
            <button onClick={() => change({ watch: false })}>
              仅自选
              <X />
            </button>
          )}
          {f.withHistory && (
            <button onClick={() => change({ withHistory: false })}>
              完整 250 日<X />
            </button>
          )}
          {f.liquid && (
            <button onClick={() => change({ liquid: false })}>
              最新日有成交
              <X />
            </button>
          )}
          {f.basis && (
            <button onClick={() => change({ basis: "" })}>
              {f.basis}
              <X />
            </button>
          )}
          {checks.map((c) => (
            <button
              key={c.key}
              className={!c.valid ? "bad" : ""}
              onClick={() => change({ bounds: { ...f.bounds, [c.key]: "" } })}
            >
              {c.label} {c.dir} {c.raw}
              {c.unit}
              {!c.valid ? " · 无效" : ""}
              <X />
            </button>
          ))}
          {collapsed && hidden > 1 && (
            <button type="button" className="sc-back" onClick={reset}>
              重置
            </button>
          )}
        </div>
      )}
      {picker && (
        <Modal title={etf ? "选择跟踪指数或黄金基准" : "选择同行业股票"} onDismiss={() => pick(false)}>
          <label className="sc-search">
            <Search />
            <input
              autoFocus
              value={indexText}
              onChange={(e) => type(e.target.value)}
              aria-label={"搜索" + label}
              placeholder={etf ? "指数名称或代码，例如 H30269" : "行业名称"}
            />
          </label>
          <div className="sc-picker">
            <button
              onClick={() => {
                change({ peer: "" })
                pick(false)
              }}
            >
              不限{label}
              {!f.peer && <Check />}
            </button>
            {filtered.map((g) => (
              <button
                key={g.key}
                onClick={() => {
                  change({ peer: g.key, theme: "", asset: "", q: "", style: "" })
                  pick(false)
                }}
              >
                <span>{g.title}</span>
                <small>{g.n} 只</small>
                {g.key === f.peer && <Check />}
              </button>
            ))}

            {!filtered.length && <p>未找到这个分组。</p>}
          </div>
        </Modal>
      )}
      {saves && <Saves kind={kind} value={filters} apply={apply} close={() => save(false)} />}
    </section>
  )
}
export function EmptyList({ reset }: { reset: () => void }) {
  return (
    <div className="sc-empty">
      <Filter />
      <b>没有符合全部条件的标的</b>
      <span>试着移除筛选项，或先补齐所需数据。</span>
      <Button onClick={reset}>清除筛选</Button>
    </div>
  )
}
