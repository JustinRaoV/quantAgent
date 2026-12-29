import {
  ArrowDownToLine,
  ChartNoAxesCombined,
  Check,
  ChevronRight,
  Database,
  Gauge,
  Layers,
  LineChart,
  RotateCcw,
  Wallet,
  Waypoints,
} from "lucide-react"
import { useState } from "react"
import { money } from "../core/format"
import { Button, useDesk } from "../ui"
import type { HistoryProgress } from "./history"
import { describe, singleChoice } from "./draft"
import {
  descriptions,
  distribute,
  initial,
  label,
  modes,
  required,
  ruleText,
  template,
  type Mode,
  type Part,
  type Saved,
  type Source,
  type Study,
  unique,
} from "./model"

const icons = {
  hold: Wallet,
  rebalance: RotateCcw,
  ma: LineChart,
  momentum: Waypoints,
  band: Gauge,
  buy_only: ArrowDownToLine,
}

const options = (Object.keys(modes) as Mode[]).map(template)

export function Choices({
  saved,
  choose,
  allowCombo = false,
  templates = true,
  current,
}: {
  saved: Saved[]
  choose: (study: Study, saved?: Saved) => void
  allowCombo?: boolean
  templates?: boolean
  current?: string
}) {
  const { data } = useDesk()
  return (
    <div className="stack tight">
      {saved.length > 0 && (
        <>
          <h3>本机保存</h3>
          <div className="picker-list">
            {saved.map((item) => (
              <button type="button" key={item.id} onClick={() => choose(item.study, item)}>
                <span>
                  <b>{item.study.name}</b>
                  <small>{describe(item.study)}</small>
                </span>
                {current === item.id ? <Check /> : <ChevronRight />}
              </button>
            ))}
          </div>
        </>
      )}
      {templates && (
        <>
          <h3 className="choice-subtitle">内置示例</h3>
          <div className="template-list">
            {allowCombo && (
              <button type="button" onClick={() => choose(initial(data.today, true))}>
                <Layers />
                <span>
                  <b>核心与轮动</b>
                  <small>70% 四资产等权，30% 动量轮动，独立管理现金。</small>
                </span>
                <ChevronRight />
              </button>
            )}
            {options.map((p) => {
              const Icon = icons[p.mode]
              return (
                <button type="button" key={p.mode} onClick={() => choose(initial(data.today, false, p.mode))}>
                  <Icon />
                  <span>
                    <b>{modes[p.mode]}</b>
                    <small>{descriptions[p.mode]}</small>
                  </span>
                  <ChevronRight />
                </button>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}

export function ComboPicker({ saved, create }: { saved: Saved[]; create: (parts: Part[]) => void }) {
  const parts = [...saved.map((x) => singleChoice(x.study)), ...options]
  const [selected, setSelected] = useState<number[]>([])
  const [filter, setFilter] = useState("")
  const make = () => {
    const items: Part[] = []
    for (const i of selected) {
      const p = parts[i]
      items.push({
        ...p,
        name: unique(
          p.name,
          items.map((x) => x.name),
        ),
      })
    }
    create(distribute(items))
  }
  return (
    <>
      {saved.length > 2 && (
        <input
          type="search"
          placeholder="查找已保存策略、规则或代码"
          aria-label="筛选子策略"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      )}
      <div className="combo-picker">
        {parts.map((p, i) => {
          const checked = selected.includes(i)
          const desc = [p.name, ruleText(p), ...p.targets.map((t) => t.symbol)]
          if (!desc.join("").toLowerCase().includes(filter.toLowerCase().trim())) return null
          return (
            <label key={i} className={checked ? "chosen" : ""}>
              <input
                type="checkbox"
                checked={checked}
                disabled={!checked && selected.length >= 8}
                onChange={(e) =>
                  setSelected(e.target.checked ? [...selected, i] : selected.filter((j) => i !== j))
                }
              />
              <span>
                <b>{p.name}</b>
                <small>
                  {ruleText(p)} · {p.targets.length} 只 ETF
                </small>
              </span>
              <small>{i < saved.length ? "已保存" : "内置"}</small>
            </label>
          )
        })}
      </div>
      <div className="modal-footer">
        <span className="small">已选 {selected.length} / 8</span>
        <Button tone="solid" disabled={selected.length < 2} onClick={make}>
          创建等权组合
        </Button>
      </div>
    </>
  )
}

export function Starter({
  progress,
  downloads,
  study,
  sources,
  run,
  missing,
  busy,
  disabled,
}: {
  study: Study
  sources: Source[]
  run: () => void
  missing: string[]
  progress: string
  downloads: HistoryProgress
  busy: boolean
  disabled: boolean
}) {
  const symbols = required(study)
  const retry = missing.some((symbol) => downloads[symbol] === "未成功")
  return (
    <section className="card starter">
      <div className="starter-art">
        <ChartNoAxesCombined />
      </div>
      <h2>{missing.length ? "准备历史行情" : "开始历史回测"}</h2>
      <p>
        {study.start} — {study.end} · {money(study.capital, "CNY", 0)}
      </p>
      <div className="starter-pool">
        {symbols.map((s) => (
          <div key={s}>
            <span>{label(s, sources)}</span>
            <small>{s}</small>
            {missing.includes(s) ? (
              <small data-state={downloads[s]}>{downloads[s] ?? "待获取"}</small>
            ) : (
              <Check aria-label="已缓存" />
            )}
          </div>
        ))}
      </div>
      <Button tone="solid" busy={busy} disabled={disabled} onClick={run}>
        {busy ? (
          progress || "计算中"
        ) : missing.length ? (
          <>
            <Database />
            {retry ? "重试 " + missing.length + " 只并回测" : "获取公开行情并回测"}
          </>
        ) : (
          "运行回测"
        )}
      </Button>
      <small role="status">
        {busy
          ? "已获取的行情会保存在本机，部分失败后可只补缺失项。"
          : retry
            ? "仅重新获取未成功的标的。已缓存的行情保留在本机。"
            : missing.length
              ? "联网查询基金目录、公开日线和分红。只发送证券代码。"
              : "使用本机已缓存行情，无需连接账户。"}
      </small>
    </section>
  )
}
