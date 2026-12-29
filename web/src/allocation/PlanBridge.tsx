import { CalendarDays, ArrowRight } from "lucide-react"
import { type Assets } from "../equity/model"
import { fixedDraft } from "../lab/model"
import { Button, useDesk } from "../ui"
import { isBasket, type Recipe } from "./model"

const names: Record<string, string> = {
  "511010.SH": "中国 5 年国债 ETF",
  "511260.SH": "中国 10 年国债 ETF",
  "511090.SH": "中国 30 年国债 ETF",
  "518880.SH": "场内黄金 ETF",
}

/** No conversion of cash sleeves, security selection, timing, rotation or mixed schedules. */
export function PlanBridge({ study: s, assets }: { study: Recipe; assets: Assets }) {
  const { data, open } = useDesk()
  if (
    isBasket(s) ||
    s.selector ||
    s.rule ||
    +s.reserve_pct !== 0 ||
    s.frequency !== "monthly" ||
    s.fixed.length < 1 ||
    s.fixed.length > 12
  )
    return null
  for (const line of s.fixed) {
    const asset = assets.get(line.symbol)
    if (!asset || asset.kind !== "etf" || asset.exit || !/^(5\d{5}\.SH|15\d{4}\.SZ)$/.test(line.symbol))
      return null
  }
  const perAsset = +s.drift_pct > 0
  function draft() {
    if (isBasket(s)) return
    const next = fixedDraft(
      {
        name: s.name,
        capital: s.capital,
        fee_bps: s.etf_fee_bps ?? s.fee_bps,
        min_fee: s.etf_min_fee ?? s.min_fee,
      },
      data,
      {
        mode: perAsset ? "band" : "rebalance",
        band_scope: perAsset ? "asset" : undefined,
        band_pct: perAsset ? s.drift_pct : 5,
        targets: s.fixed.map((t) => ({
          ...t,
          name:
            names[t.symbol] ??
            ((assets.get(t.symbol)?.name ?? "ETF") + " " + t.symbol.slice(0, 6)).slice(0, 60),
        })),
      },
    )
    open({ name: "plan", draft: next })
  }
  return (
    <div className="aa-detail aa-bridge">
      <div>
        <h3>
          <CalendarDays />
          每月检查{perAsset ? " · 逐项偏离 " + Number(s.drift_pct) + " 个百分点" : " · 按目标权重"}
        </h3>
        <p>
          复制代码、比例、本金和佣金。新计划默认暂停，需另选账户并核对报价。滑点、开盘限价和成交量限制仅用于模拟。
        </p>
      </div>
      <Button tone="soft" onClick={draft}>
        生成调仓草稿
        <ArrowRight />
      </Button>
    </div>
  )
}
