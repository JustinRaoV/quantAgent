import { useEffect, useState } from "react"
import { ChevronRight, LoaderCircle } from "lucide-react"
import { api, err } from "../core/http"
import { fmt, money, pct } from "../core/format"
import { Button, ErrorLine, Modal } from "../ui"
import {
  cadence,
  cycles,
  diff,
  groups,
  isBasket,
  root,
  weight,
  type AllocationData,
  splitCash,
  type SplitRow,
  type Freq,
} from "../allocation/model"
import { type Basket, type BasketSnapshot } from "./basket"
import { description } from "./Dialogs"
import { percent, type Study } from "./model"

type Templates = Pick<AllocationData, "catalog" | "templates" | "names" | "symbols">
export const tones = ["line", "cyan", "gold", "purple", "rose", "bench-line", "good", "red"]
export async function presetsForPortfolios() {
  return api<Templates>(root + "/templates")
}
export function RecipeChoices({
  models,
  choose,
  slot,
  study,
}: {
  models: Templates
  choose: (m: Study) => void
  slot?: number
  study: Basket
}) {
  const [freq, period] = useState<Freq>("monthly")
  const [query, change] = useState("")
  const items = models.catalog.filter(
    (x) =>
      !x.parts &&
      (x.frequency === freq || x.group === "cadence") &&
      (
        x.name +
        groups[x.group] +
        Object.keys(x.mix ?? {})
          .map((k) => models.names[k])
          .join(" ")
      ).includes(query.trim()),
  )
  return (
    <>
      <div className="eq-recipe-filter">
        <input
          type="search"
          aria-label="搜索配置策略"
          placeholder="搜索名称、资产或策略类型"
          value={query}
          onChange={(e) => change(e.target.value)}
        />
        <select aria-label="预设调仓周期" value={freq} onChange={(e) => period(e.target.value as Freq)}>
          {cycles.map((k) => (
            <option key={k} value={k}>
              {cadence[k]}
            </option>
          ))}
        </select>
      </div>
      <div className="eq-options">
        {items.map((x) => {
          const spec = models.templates[x.id]
          if (isBasket(spec)) return null
          const used = study.sleeves.some((v, j) => j !== slot && v.study.name === spec.name)
          const note = spec.rule
            ? description(spec)
            : Object.entries(x.mix ?? {})
                .map(([k, v]) => models.names[k] + " " + v + "%")
                .join(" · ")
          return (
            <div key={x.id}>
              <button disabled={used} onClick={() => choose(spec)}>
                <span>
                  <b>{spec.name}</b>
                  <small>{note}</small>
                </span>
                {used ? <small>已加入</small> : <ChevronRight />}
              </button>
            </div>
          )
        })}
        {!items.length && <p className="eq-note">没有匹配的配置策略。</p>}
      </div>
    </>
  )
}
export function ComboGallery({ models, choose }: { models: Templates; choose: (s: Basket) => void }) {
  return (
    <div className="eq-options">
      {models.catalog
        .filter((x) => x.parts)
        .map((x) => {
          const s = models.templates[x.id]
          if (!isBasket(s)) return null
          return (
            <div key={x.id}>
              <button onClick={() => choose(s)}>
                <span>
                  <b>{s.name}</b>
                  <small>{s.sleeves.map((v) => v.study.name + " " + weight(+v.weight)).join(" / ")}</small>
                </span>
                <ChevronRight />
              </button>
            </div>
          )
        })}
    </div>
  )
}
export function SplitDialog({
  snapshot,
  apply,
  close,
}: {
  snapshot: BasketSnapshot
  apply: (rows: Basket["sleeves"]) => void
  close: () => void
}) {
  const { result: r, study: s } = snapshot
  const [rows, set] = useState<SplitRow[]>([])
  const [error, fail] = useState("")
  const [attempt, again] = useState(0)
  const [a, b] = s.sleeves
  useEffect(() => {
    let active = true
    fail("")
    api<{ rows: SplitRow[] }>(root + "/splits", { study: s, fingerprint: r.fingerprint })
      .then((res) => {
        if (active) set(res.rows)
      })
      .catch((e) => {
        if (active) fail(err(e))
      })
    return () => {
      active = false
    }
  }, [attempt, r.fingerprint, s])
  return (
    <Modal
      title="资金比例对照"
      wide
      subtitle={money(s.capital) + " · " + s.start + " 至 " + s.end + " · 两端按单策略运行，其他各档独立回放"}
      onDismiss={close}
    >
      <div className="eq-split">
        <div className="eq-split-key">
          <b>{a.study.name}</b>
          <b>{b.study.name}</b>
        </div>
        {error ? (
          <>
            <ErrorLine error={error} />
            <Button onClick={() => again((v) => v + 1)}>重试</Button>
          </>
        ) : rows.length === 0 ? (
          <div className="eq-loading">
            <LoaderCircle className="spin" />
            按各档实际本金回放成交…
          </div>
        ) : (
          <div className="eq-scroll" tabIndex={0} role="region" aria-label="不同本金比例的回测">
            <table className="eq-table eq-split-grid">
              <thead>
                <tr>
                  <th>期初比例</th>
                  <th>净收益</th>
                  <th>最大回撤</th>
                  <th>
                    组合平均现金<small>策略一 / 策略二</small>
                  </th>
                  <th>交易成本</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((v) => {
                  const w = v.weight,
                    rest = +(100 - w).toFixed(2),
                    current = w === +a.weight
                  return (
                    <tr key={w} className={current ? "eq-split-current" : ""}>
                      <td>
                        <b>
                          {weight(w)} / {weight(rest)}
                        </b>
                        <div className="eq-track">
                          <i style={{ width: w + "%" }} />
                          <i style={{ width: rest + "%" }} />
                        </div>
                      </td>
                      {v.error ? (
                        <td colSpan={5}>{v.error}</td>
                      ) : (
                        <>
                          <td>
                            {percent(v.return_pct)}
                            {(v.inactive.length > 0 || !v.trades) && <small>含未成交策略</small>}
                          </td>
                          <td>{pct(v.max_drawdown)}</td>
                          <td>
                            {pct(v.cash)}
                            <small>{splitCash(v.cash_by_strategy)}</small>
                          </td>
                          <td>{money(v.trade_cost)}</td>
                          <td>
                            {current ? (
                              "当前"
                            ) : !w || !rest ? (
                              "单独持有"
                            ) : (
                              <Button
                                tone="link"
                                aria-label={"试用 " + weight(w) + " 和 " + weight(rest)}
                                onClick={() =>
                                  apply([
                                    { ...a, weight: w },
                                    { ...b, weight: rest },
                                  ])
                                }
                              >
                                试用
                              </Button>
                            )}
                          </td>
                        </>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="eq-note">
          <span className="eq-pan-tip">左右滑动表格可查看成本、现金和试用按钮。</span>
          现金含应收，各策略按自身每日资产计算占比。资金大小会影响整手、最低费用和选股范围。试用仅复制比例到编辑区，不会覆盖已保存的参数。
        </p>
      </div>
    </Modal>
  )
}

export function Drift({ snapshot, index }: { snapshot: BasketSnapshot; index: number }) {
  const { result: r, study: s } = snapshot
  const now = +r.curve[index].value
  if (!now) return null
  const current = r.members.map((m) => (100 * +m.curve[index].value) / now)
  return (
    <div className="eq-drift">
      {["初始分配", "当日占比"].map((caption, j) => (
        <div key={j}>
          <span>{caption}</span>
          <div className="eq-track" aria-label={caption}>
            {current.map((w, i) => {
              const share = j ? w : +s.sleeves[i].weight
              return (
                <i
                  key={i}
                  style={{ background: "var(--" + tones[i] + ")", width: share + "%" }}
                  title={s.sleeves[i].study.name + " " + pct(share)}
                />
              )
            })}
          </div>
        </div>
      ))}
      <div className="eq-split-key">
        {current.map((w, i) => (
          <span key={i}>
            <i style={{ background: "var(--" + tones[i] + ")" }} />
            {s.sleeves[i].study.name} <b>{diff(w - +s.sleeves[i].weight)} 点</b>
          </span>
        ))}
      </div>
      <small>
        仅在期初分配。当前现金占比 {pct((100 * +r.curve[index].cash) / now)}，应收{" "}
        {money(r.curve[index].receivable)}，共 {fmt(current.length, 0)} 条独立策略。
      </small>
    </div>
  )
}
