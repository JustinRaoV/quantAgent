import { CloudDownload } from "lucide-react"
import { Button } from "../ui"
import { age, iso, type Security, type Sync } from "./model"

type Batch = { mode: "profiles" | "history" | "valuation"; label: string; note: string; rows: Security[] }

// Keep opt-in requests small. A new screen of rows never starts another batch.
function batchFor(tab: string, rows: Security[], day: string): Batch | undefined {
  if (tab === "指数估值") {
    const indices = new Map<string, Security>()
    for (const r of rows) {
      if (
        r.indexCode &&
        ["A 股", "跨市场股票", "港股", "海外股票"].includes(r.asset ?? "") &&
        (!r.valueDay || age(day, r.valueDay) > 7)
      )
        indices.set(r.indexCode, r)
    }
    return {
      mode: "valuation",
      label: "估值",
      rows: [...indices.values()],
      note: "同指数共享估值。中证两列分别按总股本和计算用股本统计。",
    }
  }
  if (tab === "成本与流动性" || tab === "规模与分红") {
    const missing = rows.filter((r) => !r.profileRead || age(day, iso(r.profileRead)) > 28)
    if (missing.length)
      return {
        mode: "profiles",
        label: "基金资料",
        rows: missing,
        note: "补充管理费、托管费和最近披露的规模。",
      }
  }
  if (["成本与流动性", "规模与分红", "折溢价", "收益风险"].includes(tab)) {
    return {
      mode: "history",
      label: "历史",
      rows: rows.filter((r) => !r.end || (r.traded && r.end < (iso(r.at) ?? ""))),
      note:
        tab === "折溢价"
          ? "同日折溢价需要同一天的收盘价和单位净值。"
          : "历史行情按标的获取，交易日不足的指标将留空。",
    }
  }
  return undefined
}

export function MetricUpdate({
  page,
  selected,
  tab,
  day,
  sync,
  hasReports,
}: {
  page: Security[]
  selected: string[]
  tab: string
  day: string
  sync?: Sync
  hasReports: boolean
}) {
  if (!page.length) return null
  if (!hasReports && ["盈利能力", "营收与成长", "估值与规模"].includes(tab))
    return (
      <div className="sc-metric-update">
        <span>股票报价不含行业和财报。同步后可按盈利、成长和行业筛选。</span>
        <Button disabled={!sync} tone="link" onClick={() => void sync?.("financials")}>
          <CloudDownload />
          联网获取最新股票财报
        </Button>
      </div>
    )
  const checked = page.filter((r) => selected.includes(r.symbol))
  const batch = batchFor(tab, checked.length ? checked : page, day)
  if (!batch || (!batch.rows.length && tab !== "指数估值")) return null
  const { mode, label, note, rows } = batch
  const symbols = rows.slice(0, 12).map((r) => r.symbol)
  const scope = checked.length ? "已选" : "本页"
  const description = mode === "valuation" ? "个指数" : "只"
  return (
    <div className="sc-metric-update">
      <span>
        {note}
        {mode === "valuation" && "非股票类基金可能不适用。"}
        {rows.length > 12 && "可勾选指定标的。"}
      </span>
      {!!symbols.length && (
        <Button
          tone="link"
          disabled={!sync}
          title={symbols.join("、")}
          onClick={() => void sync?.(mode, symbols)}
        >
          <CloudDownload />
          补齐{scope}
          {rows.length > 12 ? "前" : ""} {symbols.length} {description}
          {label}
        </Button>
      )}
    </div>
  )
}
