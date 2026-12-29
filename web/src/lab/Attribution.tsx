import { useState } from "react"
import { ChevronDown } from "lucide-react"
import { fmt, money, number, pct, signed } from "../core/format"
import { Modal } from "../ui"
import { label, ruleText, type Result, type Snapshot } from "./model"

export function Opening({ result: r }: { result: Result }) {
  const rows = r.opening.positions
  const first = rows[0]
  if (!first) return null
  const cost = rows.reduce((n, p) => n + Number(p.cost), 0)
  const lot = Number(first.price) * 100
  const difference = Number(first.target) - Number(first.gross)
  return (
    <details className="opening">
      <summary>
        <b>首次建仓</b>
        <span>
          {label(first.symbol, r.sources)} · 目标 {fmt(first.target_pct, 2, 0)}%
          <span aria-hidden="true"> → </span>成交 <strong>{pct(first.filled_pct)}</strong>
          {difference > 0 && difference < lot && rows.length > 1 && <small> · 余差不足一手</small>}
        </span>
        <span>
          剩余现金 <strong>{money(r.opening.cash)}</strong>
        </span>
        <ChevronDown />
      </summary>
      <div className="lab-scroll" tabIndex={0} role="region" aria-label="建仓目标与实际成交，左右滚动查看">
        <table className="lab-table">
          <thead>
            <tr>
              <th>标的</th>
              <th>一手金额</th>
              <th>目标金额</th>
              <th>成交金额</th>
              <th>偏差（百分点）</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.symbol}>
                <td>
                  {label(p.symbol, r.sources)}
                  <small>{p.symbol}</small>
                </td>
                <td>{money(Number(p.price) * 100)}</td>
                <td>
                  {money(p.target)}
                  <small>{pct(p.target_pct)}</small>
                </td>
                <td>
                  {money(p.gross)}
                  <small>
                    {number(p.quantity)} 份 · {pct(p.filled_pct)}
                  </small>
                </td>
                <td>{signed(p.gap)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">
        {r.start} 以开盘价模拟建仓。按初始本金 {money(r.stats.initial)}{" "}
        计算占比，按绝对偏差从大到小排列。初次交易成本 {money(cost)}。余额包含策略预留的{" "}
        {money(r.opening.planned_cash)} 和整手取整余款。
      </p>
    </details>
  )
}

export function Correlations({ result: r }: { result: Result }) {
  const pairs = r.correlations.flatMap((line, i) =>
    line.flatMap((value, j) => (j > i ? [{ value, i, j }] : [])),
  )
  if (!pairs.length) return null
  return (
    <details className="dependencies">
      <summary>
        <b>子策略日收益相关性</b>
        <span>{pairs.length === 1 ? fmt(pairs[0].value) : pairs.length + " 对"}</span>
        <ChevronDown />
      </summary>
      {pairs.map(({ value: v, i, j }) => (
        <div className="correlation" key={i + "-" + j}>
          <span>
            {r.parts[i].name} × {r.parts[j].name}
          </span>
          <div aria-hidden="true">
            {v != null && (
              <i
                style={{
                  left: 50 + Math.min(0, v) * 50 + "%",
                  width: Math.abs(v) * 50 + "%",
                  background: v < 0 ? "var(--compare)" : "var(--brand)",
                }}
              />
            )}
          </div>
          <b>{fmt(v)}</b>
        </div>
      ))}
      <p className="small">
        使用 {r.sessions - 1} 组相邻收盘的日收益计算皮尔逊相关系数。越接近 1，历史涨跌越同步。少于 20
        组或波动为零时留空。
      </p>
    </details>
  )
}

function explain(d: Result["decisions"][number], p: Snapshot["study"]["parts"][number], r: Result) {
  if (d.trigger === "inside_band")
    return "最大偏离 " + fmt(d.gap) + " 个百分点，未达到 " + p.band_pct + " 个百分点的阈值，保持原仓位。"
  const weights = Object.entries(d.targets).map(([s, w]) => label(s, r.sources) + " " + fmt(w, 2, 0) + "%")
  const gap =
    d.gap == null
      ? ""
      : p.band_scope === "asset"
        ? "逐项检查 " +
          p.band_pct +
          " 点偏差。" +
          (d.retained?.length
            ? d.retained.map((s) => label(s, r.sources)).join("、") + " 未越线，保持原仓位。"
            : "")
        : "最大偏离 " + fmt(d.gap) + " 个百分点，触发再平衡。"
  const cash = 100 - Object.values(d.targets).reduce((a, v) => a + v, 0)
  if (cash > 0.0001) weights.push("现金 " + fmt(cash, 2, 0) + "%")
  return gap + (p.mode === "buy_only" ? "仅补低配 · " : "目标 · ") + weights.join("，")
}

function MonthDetail({
  snapshot: { result: r, study },
  month,
  close,
}: {
  snapshot: Snapshot
  month: string
  close: () => void
}) {
  const inMonth = (row: { day: string }) => row.day.startsWith(month)
  const first = r.curve.findIndex(inMonth)
  const points = r.curve.filter(inMonth)
  const opening = Number(first === 0 ? r.stats.initial : r.curve[first - 1].value)
  const closing = Number(points.at(-1)!.value)
  const trades = r.trades.filter(inMonth)
  const costs = trades.reduce((x, t) => x + Number(t.slippage) + Number(t.fee), 0)
  const decisions = r.decisions.filter(inMonth)
  const events = r.events.filter(inMonth)
  return (
    <Modal
      title={month + " · 回测复盘"}
      onDismiss={close}
      subtitle={points[0].day + " 至 " + points.at(-1)!.day + " · " + points.length + " 个交易日"}
    >
      <div className="month-review">
        <dl>
          <div>
            <dt>区间收益</dt>
            <dd>{signed(100 * (closing / opening - 1))}%</dd>
          </div>
          <div>
            <dt>模拟盈亏</dt>
            <dd>{money(closing - opening)}</dd>
          </div>
          <div>
            <dt>交易成本</dt>
            <dd>{money(costs)}</dd>
          </div>
        </dl>
        <h3>
          调仓依据{" "}
          <small>
            {decisions.length} 次检查 · {trades.length} 笔成交
          </small>
        </h3>
        {!decisions.length && <small>所选月份没有触发策略检查，继续持有原有份额与现金。</small>}
        {decisions.map((d) => {
          const part = study.parts.find((p) => p.name === d.part)!
          const fills = r.trades.filter((t) => t.signal_day === d.signal_day && t.part === d.part)
          const scores = Object.entries(d.scores).sort((a, b) => b[1] - a[1])
          return (
            <section key={d.day + d.part}>
              <b>
                {d.day} · {part.name}
              </b>
              <small>
                {ruleText(part)} · {d.signal_day ? "信号截至 " + d.signal_day : "期初建仓"}
              </small>
              {!!scores.length && (
                <p>
                  {part.mode === "ma" ? "收盘相对均线" : "观察期涨幅"} ·{" "}
                  {scores.map(([s, val]) => label(s, r.sources) + " " + signed(val) + "%").join("，")}
                </p>
              )}
              <p>{explain(d, part, r)}</p>
              {fills.map((t) => (
                <div key={t.symbol} className="month-fill">
                  <b className={t.side === "buy" ? "positive" : "negative"}>
                    {t.side === "buy" ? "买入" : "卖出"}
                  </b>
                  <span>
                    {label(t.symbol, r.sources)}
                    {t.day !== d.day ? " · " + t.day : ""}
                  </span>
                  <span>
                    {number(t.quantity)} 份 × {number(t.price)}
                  </span>
                  <b>{money(t.gross)}</b>
                </div>
              ))}
              {d.trigger !== "inside_band" && !fills.length && (
                <small>本轮检查后没有可执行的模拟交易。</small>
              )}
            </section>
          )
        })}
        {!!events.length && <h3>分红与份额折算</h3>}
        {events.map((e, i) => (
          <small key={i}>
            {e.day} · {e.part} · {e.symbol} ·{" "}
            {e.kind === "split"
              ? number(e.qty) + " 份变为 " + number(e.after) + " 份"
              : "应收 " + money(e.amount) + "，派息日 " + e.pay}
          </small>
        ))}
        <small>
          月初资产 {money(opening)} · 月末资产 {money(closing)}
          。成交金额未扣费，模拟盈亏已计入成本和分红。仅展示历史推演。
        </small>
      </div>
    </Modal>
  )
}

function heat(v: number | null) {
  if (v == null || v === 0) return {}
  const up = v > 0
  const alpha = 0.05 + Math.min(Math.abs(v) / 12, 1) * 0.29
  return {
    backgroundColor:
      "color-mix(in srgb, var(--" +
      (up ? "up" : "down") +
      "-bg) " +
      Math.round(alpha * 270) +
      "%, var(--surface))",
    color: "var(--ink)",
  }
}
export function Monthly({ snapshot }: { snapshot: Snapshot }) {
  const [selected, pick] = useState("")
  return (
    <div className="heat-view">
      <div className="lab-scroll" tabIndex={0} aria-label="逐月收益率，左右滚动查看" role="region">
        <table className="heat">
          <thead>
            <tr>
              <th>年份</th>
              {Array.from({ length: 12 }, (_, m) => (
                <th key={m}>{m + 1}月</th>
              ))}
              <th>全年</th>
            </tr>
          </thead>
          <tbody>
            {snapshot.result.months.map((row) => (
              <tr key={row.year}>
                <th scope="row">{row.year}</th>
                {row.months.map((v, m) => {
                  const month = row.year + "-" + String(m + 1).padStart(2, "0")
                  return (
                    <td key={month} style={heat(v)}>
                      {v == null ? (
                        "—"
                      ) : (
                        <button
                          type="button"
                          aria-label={fmt(v, 1) + "% · 复盘 " + month}
                          title={month + " · " + pct(v) + " · 查看调仓依据"}
                          onClick={() => pick(month)}
                        >
                          {fmt(v, 1)}
                        </button>
                      )}
                    </td>
                  )
                })}
                <td className={row.total < 0 ? "negative" : "positive"}>{fmt(row.total, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="heat-note">
        <span>点月份查看调仓依据 · 单位 % · 首尾按实际区间计算</span>
        <span>
          亏损
          <i />
          盈利
        </span>
      </div>
      {selected && <MonthDetail month={selected} snapshot={snapshot} close={() => pick("")} />}
    </div>
  )
}
