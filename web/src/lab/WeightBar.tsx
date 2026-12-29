import { fmt } from "../core/format"
import { type Decimal } from "../data"

// The track doubles as a one-step allocator for two independent rules.
// Manual inputs below it retain hundredth-of-a-percent precision.
export function WeightBar({
  items,
  allocate,
}: {
  items: { name: string; weight: Decimal; tint: string }[]
  allocate: (first: number) => void
}) {
  const valid =
    items.every((r) => +r.weight > 0 && +r.weight <= 100) &&
    items.reduce((sum, r) => sum + Math.round(+r.weight * 100), 0) === 10000
  const caption = items.map((r) => r.name + " " + fmt(r.weight, 2, 0) + "%").join("，")
  if (items.length === 2 && valid)
    return (
      <input
        className="weight-control"
        type="range"
        style={{
          backgroundImage:
            "linear-gradient(to right," +
            items[0].tint +
            " " +
            items[0].weight +
            "%," +
            items[1].tint +
            " " +
            items[0].weight +
            "%)",
        }}
        min="1"
        max="99"
        value={Math.min(99, Math.max(1, Math.round(+items[0].weight)))}
        aria-label="联动分配"
        aria-valuetext={caption}
        title={"拖动调整两条策略的资金比例 · " + caption}
        onChange={(e) => allocate(Number(e.currentTarget.value))}
      />
    )
  return (
    <div className="allocation-bar" aria-hidden="true">
      {valid &&
        items.map((item, i) => <div key={i} style={{ width: +item.weight + "%", background: item.tint }} />)}
    </div>
  )
}
