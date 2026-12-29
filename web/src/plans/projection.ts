import { money, pct } from "../core/format"
import { listedTicker, type Bucket, type Plan } from "../data"

// Display only. Use the server's signed, CNY-valued changes (including the
// gold bid/ask spread) and each account's post-fee balance. Never size orders here.
export function projection(plan: Plan) {
  if (plan.total == null || !plan.funds.length || plan.funds.some((f) => f.rate == null)) return null
  const sum = (key: "sales" | "buys" | "fees" | "remaining") =>
    plan.funds.reduce((n, f) => n + Math.round(Number(f[key]) * Number(f.rate) * 100), 0) / 100
  const cash = sum("remaining")
  const values = plan.buckets.map((b) => Number(b.value) + Number(b.planned))
  const total = values.reduce((n, value) => n + value, cash)
  if (!(total > 0) || !Number.isFinite(total)) return null
  return {
    sales: sum("sales"),
    buys: sum("buys"),
    fees: sum("fees"),
    cash,
    weights: values.map((value) => (value * 100) / total),
  }
}

export function lotGap(bucket: Bucket) {
  const [asset] = bucket.instruments
  if (
    bucket.instruments.length !== 1 ||
    asset.currency !== "CNY" ||
    !listedTicker(asset.symbol) ||
    !asset.bid ||
    !asset.rule.lot
  )
    return null
  const unit = Number(asset.bid) * Number(asset.rule.lot)
  const residual = Number(bucket.residual)
  return residual > 0 && residual < unit ? unit : null
}

export function largestGap(plan: Plan) {
  const after = projection(plan)
  if (!after || !plan.orders.length) return ""
  const i = plan.buckets.reduce(
    (idx, b, j) => (Math.abs(Number(b.residual)) > Math.abs(Number(plan.buckets[idx].residual)) ? j : idx),
    0,
  )
  const item = plan.buckets[i]
  const unit = lotGap(item)
  if (!unit) return ""
  return (
    item.label +
    " 预计占 " +
    pct(after.weights[i]) +
    "，与目标还差 " +
    money(item.residual) +
    "，不足一手（" +
    money(unit) +
    "）。"
  )
}
