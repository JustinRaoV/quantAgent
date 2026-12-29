import { useEffect, useRef, useState } from "react"
import { Check, ChevronDown, Search } from "lucide-react"
import { Modal } from "../ui"
import { pct } from "../core/format"
import { cadence, cycles, gain, groups, label, spans, type Recorded, type Span } from "./model"

export const simpleChoices = [
  "equal.monthly",
  "weather.monthly",
  "permanent.monthly",
  "erc.monthly",
  "dual.monthly",
  "stock25.monthly",
  "band3",
]
type Props = {
  data: Recorded
  value: string
  select: (id: string) => void
  caption: string
  quick?: string[]
  span: Span
}
export function Selector({ data, value, select, caption, quick, span }: Props) {
  const [opened, show] = useState(false)
  const current = data.report.rows[value]
  if (quick) {
    const [name, ...details] = label(current).split(" · ")
    return (
      <label className="aa-menu">
        <span>
          {name}
          {!!details.length && <span className="aa-detail-label">{details.join(" · ")}</span>}
        </span>
        <ChevronDown />
        <select aria-label={caption} value={value} onChange={(e) => select(e.target.value)}>
          {quick.map((k) => (
            <option key={k} value={k}>
              {label(data.report.rows[k])}
            </option>
          ))}
        </select>
      </label>
    )
  }
  return (
    <div className="aa-menu">
      <button
        aria-haspopup="dialog"
        aria-expanded={opened}
        aria-label={caption + " " + label(current)}
        onClick={() => show(true)}
      >
        <span>{label(current)}</span>
        <ChevronDown />
      </button>
      {opened && (
        <Finder
          data={data}
          span={span}
          caption={caption}
          value={value}
          close={() => show(false)}
          select={(key) => {
            show(false)
            select(key)
          }}
        />
      )}
    </div>
  )
}
function Finder({ data, value, select, caption, span, close }: Props & { close: () => void }) {
  const [query, search] = useState("")
  const [category, filter] = useState("")
  const [cycle, change] = useState("")
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const id = requestAnimationFrame(() => input.current?.focus())
    return () => cancelAnimationFrame(id)
  }, [])
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [query, category, cycle])
  const terms = query.toLowerCase().trim().split(/\s+/)
  const choices = data.catalog.filter((item) => {
    if ((category && item.group !== category) || (cycle && item.frequency !== cycle)) return false
    const parts = Object.keys(item.parts ?? {}).map((k) => data.report.rows[k])
    const mix = [...new Set([item, ...parts].flatMap((p) => Object.keys(p.mix ?? {})))]
      .map((k) => data.names[k] + " " + (data.symbols[k] ?? ""))
      .join(" ")
    const text = [
      item.id,
      label(item),
      ...parts.map(label),
      item.rule?.method,
      groups[item.group],
      item.frequency && item.frequency !== "once" ? cadence[item.frequency] : "",
      mix,
    ]
      .join(" ")
      .toLowerCase()
    return terms.every((v) => text.includes(v))
  })
  const move = (index: number) =>
    list.current?.querySelectorAll("button")[Math.max(0, Math.min(index, choices.length - 1))]?.focus()
  return (
    <Modal title={"选择" + caption} onDismiss={close} subtitle={spans[span] + " · 收益与回撤已扣模拟成本"}>
      <div className="aa-finder">
        <label>
          <Search />
          <input
            ref={input}
            type="search"
            value={query}
            aria-label="搜索配置方案"
            placeholder="搜索方案、资产或 ETF 代码"
            onChange={(e) => search(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return
              if (e.key === "ArrowDown") {
                e.preventDefault()
                move(0)
              }
              if (e.key === "Enter" && choices.length) select(choices[0].id)
            }}
          />
        </label>
        <div className="aa-two">
          <select aria-label="方案类型" value={category} onChange={(e) => filter(e.target.value)}>
            <option value="">所有类型</option>
            {Object.entries(groups).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          <select aria-label="调仓频率" value={cycle} onChange={(e) => change(e.target.value)}>
            <option value="">所有周期</option>
            {cycles.map((v) => (
              <option value={v} key={v}>
                {cadence[v]}
              </option>
            ))}
            <option value="once">只建仓</option>
          </select>
        </div>
        <div className="aa-finder-table">
          <div>
            <span aria-live="polite">{choices.length} 个方案</span>
            <span>累计收益</span>
            <span>最大回撤</span>
          </div>
          <div ref={list} className="aa-finder-list">
            {choices.map((item, i) => {
              const stats = data.report.rows[item.id][span]
              return (
                <button
                  key={item.id}
                  aria-pressed={item.id === value}
                  onClick={() => select(item.id)}
                  onKeyDown={(e) => {
                    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                      e.preventDefault()
                      if (i === 0 && e.key === "ArrowUp") input.current?.focus()
                      else move(i + (e.key === "ArrowUp" ? -1 : 1))
                    }
                  }}
                >
                  <span>
                    {label(item)}
                    {item.id === value && <Check />}
                  </span>
                  <span>{gain(stats.return_pct)}</span>
                  <span>{pct(stats.max_drawdown)}</span>
                </button>
              )
            })}
            {!choices.length && (
              <p>
                未找到匹配的方案。
                <button
                  onClick={() => {
                    search("")
                    filter("")
                    change("")
                    input.current?.focus()
                  }}
                >
                  清除筛选
                </button>
              </p>
            )}
          </div>
        </div>
      </div>
    </Modal>
  )
}
