import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react"
import { useState } from "react"
import { fmt, number, pct, signed } from "../core/format"
import { categories, researchable } from "../data"
import { Button, Empty, useDesk } from "../ui"
import { byHolding, type HoldingOrder, type OrderField } from "./holdings"

type PositionFilters = {
  category: string
  filter: (s: string) => void
  term: string
  setTerm: (s: string) => void
  account: string
  setAccount: (s: string) => void
}

export function Positions({ category, filter, term, setTerm, account, setAccount }: PositionFilters) {
  const { data, open, navigate, market } = useDesk()
  const p = data.portfolio
  const [order, orderBy] = useState<HoldingOrder>()
  function column(key: OrderField, label: string, title = label) {
    const active = order?.key === key
    const Sort = active ? (order.asc ? ArrowUp : ArrowDown) : ArrowUpDown
    return (
      <th scope="col" aria-sort={active ? (order.asc ? "ascending" : "descending") : "none"}>
        <button
          className="hold-sort"
          type="button"
          title={"按" + title + "排序"}
          onClick={() => {
            orderBy(active ? { key, asc: !order.asc } : { key, asc: key === "name" || key === "day" })
          }}
        >
          {label}
          <Sort />
        </button>
      </th>
    )
  }
  const filtered = p.positions.filter(
    (x) =>
      (!account || String(x.account) === account) &&
      (!category || x.category === category) &&
      [x.symbol, x.name, x.account_name].join(" ").toLowerCase().includes(term.trim().toLowerCase()),
  )
  if (order) filtered.sort((a, b) => byHolding(a, b, order))
  if (!p.count)
    return (
      <div className="ledger-intro">
        <b>完成首次入账后，这里会显示持仓和收益。</b>
        <span>可以先登记要跟踪报价的标的，或在「月度调仓」配置账户。</span>
      </div>
    )
  return !p.positions.length ? (
    <Empty
      title={Number(p.cash) > 0 ? "当前账本仅有现金" : "还没有已登记持仓"}
      action={
        <div className="actions">
          <Button tone={Number(p.cash) > 0 ? "solid" : ""} onClick={() => navigate("月度调仓")}>
            {data.strategies.length ? "查看月度调仓" : "制定月度计划"}
          </Button>
          <Button
            tone={Number(p.cash) > 0 ? "" : "solid"}
            onClick={() => open({ name: "entry", initialKind: "open" })}
          >
            记录期初持仓
          </Button>
        </div>
      }
    >
      {Number(p.cash) > 0
        ? "现金已计入总资产。若尚未买入，不用再记一笔。回测和调仓试算不会改变持仓。"
        : "在官方 App 核对实际资产，或从期初持仓开始记账。"}
    </Empty>
  ) : (
    <>
      {(p.positions.length > 1 || term || account || category) && (
        <div className="position-filter">
          <input
            type="search"
            placeholder="搜索代码或资产名称"
            aria-label="查找持仓"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          <select value={account} aria-label="筛选持仓账户" onChange={(e) => setAccount(e.target.value)}>
            <option value="">所有账户</option>
            {p.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select value={category} aria-label="筛选资产类别" onChange={(e) => filter(e.target.value)}>
            <option value="">全部类别</option>
            {[...new Set([...p.positions.map((x) => x.category), ...(category ? [category] : [])])].map(
              (k) => (
                <option key={k} value={k}>
                  {categories[k]}
                </option>
              ),
            )}
          </select>
          <small>共 {filtered.length} 项</small>
          {(term || account || category || order) && (
            <Button
              tone="link"
              onClick={() => {
                setTerm("")
                setAccount("")
                filter("")
                orderBy(undefined)
              }}
            >
              重置持仓视图
            </Button>
          )}
        </div>
      )}
      {!filtered.length ? (
        <Empty title="未找到相关持仓" />
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="持仓明细">
          <table>
            <thead>
              <tr>
                {column("name", "资产 / 账户", "名称")}
                <th>份额或克数</th>
                {column("day", "单价 / 日期", "报价日期")}
                {column("value", "市值 (¥)")}
                <th>浮动盈亏 (原币)</th>
                {column("return_pct", "浮盈率")}
                {column("weight", "占比")}
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((x) => (
                <tr key={x.account + x.symbol}>
                  <td>
                    {researchable(x) ? (
                      <button
                        className="asset-market"
                        title={"查看行情 " + x.symbol}
                        onClick={() => market(x.symbol)}
                      >
                        {x.name}
                      </button>
                    ) : (
                      <strong>{x.name}</strong>
                    )}
                    <small>
                      {x.symbol} · {x.account_name}
                    </small>
                  </td>
                  <td>{number(x.quantity)}</td>
                  <td>
                    <Button tone="link" onClick={() => open({ name: "quote", symbol: x.symbol })}>
                      {x.quote ? number(x.quote.price) + " " + x.currency : "补报价"}
                    </Button>
                    <small>
                      {x.quote?.day}
                      {x.gap ? " · 待核实" : ""}
                    </small>
                  </td>
                  <td>{fmt(x.value)}</td>
                  <td>{signed(x.unrealized)}</td>
                  <td>{pct(x.return_pct)}</td>
                  <td>
                    <span className="weight-cell">
                      {pct(x.weight)}
                      {x.weight != null && (
                        <i aria-hidden="true">
                          <em style={{ width: Math.max(0, Math.min(100, Number(x.weight))) + "%" }} />
                        </i>
                      )}
                    </span>
                  </td>
                  <td>
                    <Button
                      tone="link"
                      onClick={() => open({ name: "entry", symbol: x.symbol, account: x.account })}
                    >
                      记流水
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}
