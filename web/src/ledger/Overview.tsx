import { ChartPie, ChevronRight } from "lucide-react"
import { color, money, pct } from "../core/format"
import { categories } from "../data"
import { Button, useDesk } from "../ui"

export function Allocation({ category, filter }: { category: string; filter: (s: string) => void }) {
  const { data, open } = useDesk()
  const p = data.portfolio
  const total = Number(p.value)
  if (!(total > 0) || p.cash == null || p.positions.some((x) => x.value == null)) return null
  const groups = new Map<string, number>()
  p.positions.forEach((x) => groups.set(x.category, (groups.get(x.category) ?? 0) + Number(x.value)))
  const rows = [...groups.entries()].sort((a, b) => b[1] - a[1])
  rows.push(["cash", Number(p.cash)])
  return (
    <section className="card mix-card">
      <div className="row spread">
        <h2 className="row">
          <ChartPie />
          资产分布
        </h2>
        <Button tone="link" onClick={() => open({ name: "scenario" })}>
          压力测试
          <ChevronRight />
        </Button>
      </div>
      <div className="mix-stack" aria-hidden="true">
        {rows.map(([key, v], i) => (
          <div
            key={key}
            style={{ width: pct((v / total) * 100), backgroundColor: key === "cash" ? "#9cadbe" : color(i) }}
          />
        ))}
      </div>
      <ul>
        {rows.map(([key, v], i) => (
          <li key={key}>
            <i style={{ backgroundColor: key === "cash" ? "#9cadbe" : color(i) }} />
            {key === "cash" ? (
              <span>{categories[key]}</span>
            ) : (
              <button
                type="button"
                className="mix-filter"
                aria-label={"筛选持仓 " + categories[key]}
                aria-pressed={category === key}
                onClick={() => filter(category === key ? "" : key)}
              >
                {categories[key]}
                <ChevronRight />
              </button>
            )}
            <strong>{pct((v / total) * 100, 1)}</strong>
            <span>{money(v)}</span>
          </li>
        ))}
      </ul>
      {Object.keys(p.gaps).length > 0 && <small>含待核实报价，请先检查估值日期。</small>}
    </section>
  )
}
