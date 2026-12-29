import { Download, ListFilter } from "lucide-react"
import { useState } from "react"
import { fmt, money, pct } from "../core/format"
import { encode, saveCsv } from "../csv"
import { Button } from "../ui"
import { name, tone, type Assets, type Catalog, type Snapshot } from "./model"
import { FullScreen, Security } from "./ScreenReview"

export function Preview({
  snapshot,
  assets,
  catalog,
}: {
  snapshot: Snapshot
  assets: Assets
  catalog: Catalog
}) {
  const [all, show] = useState(false)
  const view = snapshot.result.preview!
  const planned = view.review
  const tickets = new Map(view.tickets?.map((t) => [t.symbol, t]))
  if (!planned)
    return (
      <>
        <h3>{view.day} 收盘 · 上期还有待检查买单</h3>
        <p className="eq-note">
          卖出检查后，按期末可用现金确定以下模拟数量。没有下一交易日的成交假设，不重设目标。若后续直接进入新调仓期，待处理买单会被新信号替换。
        </p>
        <div className="eq-scroll" tabIndex={0} role="region" aria-label="期末待执行模拟调整">
          <table className="eq-table">
            <thead>
              <tr>
                <th>证券</th>
                <th>模拟数量</th>
                <th>买入上限</th>
                <th>预留现金</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {view.pending?.map((p) => (
                <tr key={p.symbol}>
                  <td>
                    <Security symbol={p.symbol} assets={assets} />
                  </td>
                  <td>{fmt(p.quantity, 0)}</td>
                  <td>{money(p.limit, "CNY", 3)}</td>
                  <td>{money(p.reserved)}</td>
                  <td>{p.reason || "等待后续开盘"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    )
  const picks = new Map(planned.screen?.rows.filter((row) => row.selected).map((row) => [row.symbol, row]))
  const rows = planned.targets
    .map((t) => {
      const p = picks.get(t.symbol),
        diff = +t.target - +t.before,
        order = tickets.get(t.symbol)
      const reason = t.reason || order?.reason || ""
      const status =
        reason ||
        (planned.deferred && diff > 0 ? "待卖出后定量" : order?.quantity ? "待开盘检查" : "无需调整")
      return {
        ...t,
        diff,
        p,
        order,
        reason,
        status,
        label: p ? (p.kept ? "留仓" : "入选") : t.weight ? "固定" : "退出",
      }
    })
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
  const deficit = rows.filter((t) => t.diff > 0 && !t.reason).reduce((v, t) => v + t.diff, 0)
  const surplus = rows.filter((t) => t.diff < 0 && !t.reason).reduce((v, t) => v - t.diff, 0)
  function download() {
    const csv = [
      encode([
        "历史试排时间",
        "证券代码",
        "目录简称",
        "规则",
        "综合排名",
        "得分",
        "模拟市值",
        "目标权重%",
        "目标金额",
        "差额（未取整未扣费）",
        "状态",
        "方向",
        "模拟数量",
        "定量参考价",
        "买入限价",
        "预留现金",
        "流动性上限",
        "行情指纹",
      ]),
    ]
    for (const t of rows)
      csv.push(
        encode([
          view.day,
          t.symbol,
          name(assets, t.symbol),
          t.label,
          t.p?.rank,
          t.p?.score,
          t.before,
          t.weight,
          t.target,
          t.diff.toFixed(2),
          t.status,
          t.diff > 0 ? "买入" : t.diff < 0 ? "卖出" : "",
          t.order?.quantity,
          t.order?.reference,
          t.order?.limit,
          t.order?.reserved,
          t.order?.volume_cap,
          snapshot.result.fingerprint,
        ]),
      )
    saveCsv(csv, "历史试排-" + view.day + ".csv")
  }
  return (
    <div className="eq-preview">
      <div className="eq-between eq-wrap">
        <h3>{view.day} 收盘 · 假设此时重新调仓</h3>
        <div className="eq-tools">
          {planned.screen && (
            <Button onClick={() => show(true)}>
              <ListFilter />
              查期末全池
            </Button>
          )}
          <Button tone="quiet" onClick={download}>
            <Download />
            导出试排
          </Button>
        </div>
      </div>
      <p className="eq-note">
        仅使用这一天及之前的历史数据和模拟仓位。试排独立于调仓日历，不计入回测，也不代表当前持仓或交易指令。
      </p>
      <div className="eq-mini">
        <div>
          <small>期末模拟资产</small>
          <b>{money(planned.nav)}</b>
        </div>
        <div>
          <small>可用现金</small>
          <b>{money(planned.cash)}</b>
        </div>
        <div>
          <small>计划调低</small>
          <b>{money(surplus)}</b>
        </div>
        <div>
          <small>计划调高</small>
          <b>{money(deficit)}</b>
        </div>
      </div>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="期末模拟目标">
        <table className="eq-table eq-preview-table">
          <thead>
            <tr>
              <th>证券</th>
              <th>规则</th>
              <th>目标权重</th>
              <th>资金差额</th>
              <th>模拟数量</th>
              <th>买入上限</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.symbol}>
                <td>
                  <Security symbol={t.symbol} assets={assets} />
                </td>
                <td>
                  {t.label}
                  {t.p ? " · " + t.p.rank + " 名" : ""}
                </td>
                <td>
                  {pct(t.weight)}
                  <small>目标 {money(t.target)}</small>
                </td>
                <td>
                  <span className={t.reason ? "" : tone(t.diff)}>
                    {t.diff > 0 ? "+" : ""}
                    {money(t.diff)}
                  </span>
                  <small>现有 {money(t.before)}</small>
                </td>
                <td>
                  {t.order?.quantity ? (
                    <b>
                      {t.order.side === "buy" ? "买" : "卖"} {fmt(t.order.quantity, 0)}
                    </b>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {t.order?.limit ? money(t.order.limit, "CNY", 3) : "—"}
                  {Number(t.order?.reserved) > 0 && <small>预留 {money(t.order?.reserved)}</small>}
                </td>
                <td>{t.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="eq-empty">期末没有合格标的或模拟持仓。</p>}
      <p className="eq-note">
        差额为目标金额减期末市值。汇总剔除已知受限项，未取整、未扣费。模拟数量考虑交易单位、可用现金和流动性上限。
        {planned.deferred ? "先尝试卖出，收盘确认现金后才确定买入数量。" : "按买入限价和预计费用预留资金。"}
        后续开盘仍可能无法成交。
      </p>
      {all && (
        <FullScreen
          cycle={planned}
          catalog={catalog}
          snapshot={snapshot}
          assets={assets}
          close={() => show(false)}
        />
      )}
    </div>
  )
}
