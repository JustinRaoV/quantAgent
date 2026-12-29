import type { ReactNode } from "react"
import { number } from "../core/format"
import type { Decimal } from "../data"

export type Highlight = { focus: string | null; setFocus: (key: string | null) => void }

type Slice = { key: string; label: string; target_pct: Decimal; tint: string }

export function AllocationRing({
  items,
  focus,
  setFocus,
  choose,
  children,
}: Highlight & { items: Slice[]; choose: (key: string) => void; children: ReactNode }) {
  const start = (i: number) => items.slice(0, i).reduce((sum, x) => sum + Number(x.target_pct), 0)
  const gap = (item: Slice) => (items.length === 1 ? 0 : Math.min(Number(item.target_pct) * 0.12, 1))
  return (
    <div className="ring">
      <svg
        viewBox="0 0 160 160"
        aria-label={"目标配置 " + items.map((i) => i.label + " " + number(i.target_pct) + "%").join("，")}
        role="img"
      >
        {items.map((item, i) => (
          <circle
            key={item.key}
            pathLength="100"
            fill="none"
            cx="80"
            cy="80"
            r="67"
            stroke={item.tint}
            strokeWidth={focus === item.key ? 23 : 19}
            opacity={!focus || focus === item.key ? 1 : 0.27}
            strokeDasharray={String(Number(item.target_pct) - gap(item)) + " 100"}
            transform={"rotate(" + (-90 + (start(i) + gap(item) / 2) * 3.6) + " 80 80)"}
            onClick={() => choose(item.key)}
            onMouseEnter={() => setFocus(item.key)}
            onMouseLeave={() => setFocus(null)}
          />
        ))}
      </svg>
      <div className="ring-label">{children}</div>
    </div>
  )
}
