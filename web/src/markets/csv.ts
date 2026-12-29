import { encode } from "../csv"
import type { ChartMode, Detail, SeriesType } from "./model"
import { comparisons, type Plot } from "./plot"

export function chartCsv(items: Detail[], data: Plot, mode: ChartMode, comparison: SeriesType) {
  const d = items[0]
  if (mode === "valuation") {
    return [
      encode([
        "日期",
        "证券代码",
        "跟踪标的",
        "指数代码",
        data.lines[0].name + " (倍)",
        "估值来源",
        "读取时间",
      ]),
      ...data.days.map((day, i) =>
        encode([
          day,
          d.item.symbol,
          d.item.profile?.tracker,
          d.item.index,
          data.lines[0].values[i],
          d.sources.ref,
          d.multiples?.fetched,
        ]),
      ),
    ]
  }
  const extra =
    mode === "compare"
      ? [comparisons[comparison] + " (%)"]
      : mode === "candles"
        ? ["MA5 (元)", "MA20 (元)"]
        : []
  const rows = [
    encode([
      "日期",
      "证券代码",
      "名称",
      "开盘 (元)",
      "最高 (元)",
      "最低 (元)",
      "收盘 (元)",
      "成交量 (份)",
      "成交量口径",
      "单位净值 (元)",
      "同日折溢价 (%)",
      "除息 (元/份)",
      "份额折算倍数",
      "折算日剔除净值",
      ...extra,
      "日线来源",
      "净值来源",
      "日线读取时间",
      "净值读取时间",
      "回测数据指纹",
    ]),
  ]
  const prices = items.map((d) => new Map(d.bars.map((b) => [b.day, b])))
  for (const [i, day] of data.days.entries()) {
    items.forEach(({ item: q, sources: s, meta }, j) => {
      const b = prices[j].get(day)!
      const metrics =
        mode === "compare"
          ? [data.lines[j].values[i]]
          : mode === "candles"
            ? data.lines.slice(1).map((l) => l.values[i])
            : []
      rows.push(
        encode([
          day,
          q.symbol,
          q.name,
          b.open,
          b.high,
          b.low,
          b.close,
          b.volume,
          b.volume == null ? null : b.approx_volume ? "按手折算" : "份",
          b.nav,
          b.premium,
          b.cash,
          b.split,
          b.conversion ? "是" : "否",
          ...metrics,
          meta.quotes_url,
          b.nav ? s.nav : null,
          q.fetched.history,
          q.fetched.nav,
          q.fingerprint,
        ]),
      )
    })
  }
  return rows
}
