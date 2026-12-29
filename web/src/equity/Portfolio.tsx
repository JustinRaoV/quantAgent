import { Search } from "lucide-react"
import { useDeferredValue, useMemo, useState } from "react"
import { fmt, money, pct } from "../core/format"
import { Button } from "../ui"
import { type BasketSnapshot } from "./basket"
import { HoldingFactors } from "./HoldingFactors"
import { costLabels, name, percent, tone, type Assets, type Snapshot } from "./model"
import { Security } from "./ScreenReview"
import { OrderTable } from "./Trading"

export function Capacity({ stats }: { stats: Snapshot["result"]["stats"] }) {
  const p = stats.peak_participation
  if (!p) return null
  return (
    <p className="eq-note eq-capacity">
      <b>事后成交量核对</b>　{p.day} {p.symbol} 模拟{p.side === "buy" ? "买入" : "卖出"} {fmt(p.quantity, 0)}
      ，占当日总量 {fmt(p.volume, 0)} 的 <b>{pct(p.pct, 4)}</b>
      ，为本期最高。同日同证券按方向汇总。全天有成交不保证开盘能足额成交。
    </p>
  )
}

export function CostPanel({ snapshot, assets }: { snapshot: Snapshot; assets: Assets }) {
  const r = snapshot.result
  const [q, search] = useState(""),
    [status, show] = useState("全部"),
    [size, more] = useState(35)
  const query = useDeferredValue(q).trim().toUpperCase()
  const rows = useMemo(
    () =>
      r.orders
        .filter(
          (t) =>
            (status === "全部" ||
              (status === "已成交" ? !t.reason : status === "未执行" ? !!t.reason : t.reason === status)) &&
            (!query || (t.symbol + " " + name(assets, t.symbol) + " " + t.day).toUpperCase().includes(query)),
        )
        .reverse(),
    [status, query, r, assets],
  )
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of r.orders) if (t.reason) m.set(t.reason, (m.get(t.reason) ?? 0) + 1)
    return [...m].sort((a, b) => b[1] - a[1])
  }, [r])
  return (
    <>
      <div className="eq-mini">
        {Object.entries(costLabels).map(([k, label]) => (
          <div key={k}>
            <small>{label}</small>
            <b>{money(r.stats.costs?.[k as keyof typeof costLabels] ?? 0)}</b>
          </div>
        ))}
      </div>
      <Capacity stats={r.stats} />
      <div className="eq-between eq-filters">
        <div className="eq-search">
          <Search />
          <input
            type="search"
            aria-label="筛选模拟委托"
            placeholder="代码、简称或日期"
            value={q}
            onChange={(e) => {
              search(e.currentTarget.value)
              more(35)
            }}
          />
        </div>
        <select
          aria-label="成交状态"
          value={status}
          onChange={(e) => {
            show(e.currentTarget.value)
            more(35)
          }}
        >
          <option>全部</option>
          <option>已成交</option>
          <option>未执行</option>
          {counts.map(([reason, n]) => (
            <option key={reason} value={reason}>
              {reason} · {n}
            </option>
          ))}
        </select>
        <small>{fmt(rows.length, 0)} 项</small>
      </div>
      <OrderTable rows={rows.slice(0, size)} assets={assets} />
      {rows.length > size && (
        <Button tone="link" onClick={() => more(size + 60)}>
          展开更多记录
        </Button>
      )}
      <p className="eq-note">
        双边成交额 {money(r.stats.turnover)}，总成本占初始本金{" "}
        {pct((+r.stats.trade_cost / +r.stats.initial) * 100)}
        。点击每笔结果查看计算依据。未执行项也包括不足交易单位的差额。
      </p>
    </>
  )
}

export function Portfolio({ snapshot, assets }: { snapshot: Snapshot | BasketSnapshot; assets: Assets }) {
  const r = snapshot.result
  const [tab, select] = useState<"end" | "exited" | "factors">("end")
  const all = tab === "exited",
    [size, more] = useState(40)
  const positions = all
    ? r.positions.filter((p) => !p.shares).sort((a, b) => +b.pnl - +a.pnl)
    : r.positions.filter((p) => p.shares)
  return (
    <>
      <div className="eq-between eq-wrap eq-filters">
        <div className="segments">
          <button aria-pressed={tab === "end"} onClick={() => select("end")}>
            期末持仓
          </button>
          <button aria-pressed={all} onClick={() => select("exited")}>
            已退出
          </button>
          {snapshot.summary.financial && (
            <button aria-pressed={tab === "factors"} onClick={() => select("factors")}>
              持仓因子
            </button>
          )}
        </div>
        <small>
          现金 {money(r.stats.cash)} · 应收 {money(r.stats.pending)}
        </small>
      </div>
      {tab === "factors" ? (
        <HoldingFactors snapshot={snapshot} assets={assets} />
      ) : (
        <>
          <div className="eq-scroll" tabIndex={0} role="region" aria-label="证券贡献">
            <table className="eq-table">
              <thead>
                <tr>
                  <th>证券</th>
                  <th>数量</th>
                  <th>期末市值</th>
                  <th>仓位</th>
                  <th>累计盈亏</th>
                  <th>收益贡献</th>
                </tr>
              </thead>
              <tbody>
                {positions.slice(0, size).map((p) => (
                  <tr key={p.key}>
                    <td>
                      <Security assets={assets} symbol={p.symbol} />
                    </td>
                    <td>
                      {p.frozen ? "待换股 · " : ""}
                      {fmt(p.shares, 0)}
                    </td>
                    <td>{money(p.value)}</td>
                    <td>{pct(p.weight)}</td>
                    <td className={tone(p.pnl)}>{money(p.pnl)}</td>
                    <td className={tone(p.pnl)}>{percent(p.contribution)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!positions.length && <p className="eq-empty">本组没有证券。</p>}
          {positions.length > size && (
            <Button tone="link" onClick={() => more(size + 60)}>
              展开更多记录
            </Button>
          )}
          <p className="eq-note">
            每只证券的期末市值加上历次交易净现金流与应收分红，再除以初始本金得到贡献。期末持仓与已退出标的合计盈亏为{" "}
            {money(r.stats.pnl)}。
          </p>
        </>
      )}
    </>
  )
}
