import { ArrowRight, ChevronLeft, ChevronRight, ListFilter } from "lucide-react"
import { useState } from "react"
import { fmt, money, pct } from "../core/format"
import { Button, IconButton, Modal } from "../ui"
import {
  closingRows,
  costLabels,
  name,
  type Assets,
  type Catalog,
  type Cycle,
  type Order,
  type Snapshot,
} from "./model"
import { PolicyTable } from "./PolicyTable"
import { FullScreen, ScoresToggle, ScoreTable, Security } from "./ScreenReview"

export function OrderTable({ rows, assets }: { rows: Order[]; assets: Assets }) {
  const [item, show] = useState<Order>()
  if (!rows.length) return <p className="eq-empty">本期没有符合条件的调整。</p>
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="模拟委托明细">
        <table className="eq-table">
          <thead>
            <tr>
              <th>检查日</th>
              <th>证券</th>
              <th>方向</th>
              <th>计划数量</th>
              <th>成交价</th>
              <th>费用</th>
              <th>结果与依据</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t, i) => (
              <tr key={t.symbol + t.day + i}>
                <td>{t.day}</td>
                <td>
                  <Security symbol={t.symbol} assets={assets} />
                </td>
                <td className={t.side === "buy" ? "positive" : "negative"}>
                  {t.side === "buy" ? "买入" : "卖出"}
                </td>
                <td>{fmt(t.quantity, 0)}</td>
                <td>{t.reason ? "—" : fmt(t.open, 3, 2)}</td>
                <td>{money(t.cost)}</td>
                <td>
                  <button className={"eq-table-link " + (t.reason ? "muted" : "")} onClick={() => show(t)}>
                    {t.reason || "已成交"}
                    <ChevronRight />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {item && (
        <Modal
          title={(item.side === "buy" ? "买入" : "卖出") + " · " + name(assets, item.symbol)}
          subtitle={item.symbol + " · " + (item.reason || "模拟成交")}
          onDismiss={() => show(undefined)}
        >
          <div className="eq-receipt">
            {[
              ["选股与权重截止", item.cycle],
              ["定量日收盘", item.placed + " · " + fmt(item.reference, 3, 2)],
              ["事前计划", fmt(item.quantity, 0) + " 股 / 份"],
              ["成交量上限", fmt(item.volume_cap, 0) + " 股 / 份"],
              ["买入限价", money(item.limit, "CNY", 3)],
              ["预留金额", money(item.reserved)],
              ["下一交易日", item.day],
              ["开盘价", money(item.open, "CNY", 3)],
              ["跌停 / 涨停", fmt(item.down, 3, 2) + " / " + fmt(item.up, 3, 2)],
              ["模拟成交额", money(item.value)],
              ...Object.entries(costLabels).map(([k, label]) => [
                label,
                money(item.fees?.[k as keyof typeof costLabels]),
              ]),
              ["成交后现金", money(item.cash)],
              ...(item.day_volume
                ? [
                    ["全天成交量 · 事后", fmt(item.day_volume, 0)],
                    ["模拟成交占全天", pct(item.volume_pct, 4)],
                  ]
                : []),
            ].map(([k, v]) => (
              <div className="eq-between" key={k}>
                <span>{k}</span>
                <b>{v}</b>
              </div>
            ))}
          </div>
          <p className="eq-note">
            在定量日收盘后冻结数量。未执行的调整不收费，不换入后面排名的股票。滑点单独计费。
          </p>
        </Modal>
      )}
    </>
  )
}

function Targets({ cycle, assets }: { cycle: Cycle; assets: Assets }) {
  const c = cycle.closing
  const positions = closingRows(cycle)
  const cashGoal = Math.max(0, 100 - positions.reduce((a, t) => a + t.weight, 0))
  const gap = (v: number | null) =>
    v == null ? "—" : (v >= 0.005 ? "+" : "") + fmt(Math.abs(v) < 0.005 ? 0 : v)
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="目标与调仓前持仓">
        <table className="eq-table eq-targets">
          <thead>
            <tr>
              <th>证券</th>
              <th>目标权重</th>
              <th>执行后仓位</th>
              <th>
                偏差<span>（百分点）</span>
              </th>
              <th>持有股 / 份</th>
              <th>调仓前市值</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((x) => (
              <tr key={x.symbol}>
                <td>
                  <Security symbol={x.code} assets={assets} />
                </td>
                <td>
                  {pct(x.weight)}
                  <small>{money(x.target)}</small>
                </td>
                <td>
                  <b>{pct(x.actual)}</b>
                  <small>{money(x.after)}</small>
                </td>
                <td className={Math.abs(x.deviation ?? 0) >= 1 ? "eq-drift" : ""}>{gap(x.deviation)}</td>
                <td>
                  {fmt(x.held, 0)}
                  {(x.reason || x.locked || x.code !== x.symbol) && (
                    <small>{x.locked ? "换股等待上市" : x.reason || "原 " + x.symbol}</small>
                  )}
                </td>
                <td>{money(x.before)}</td>
              </tr>
            ))}
            <tr>
              <td>现金及应收</td>
              <td>
                {pct(cashGoal)}
                <small>{money((+cycle.nav * cashGoal) / 100)}</small>
              </td>
              <td>
                <b>{pct(c.liquid_weight)}</b>
                <small>{money(+c.cash + +c.receivable)}</small>
              </td>
              <td>{gap(c.liquid_weight == null ? null : c.liquid_weight - cashGoal)}</td>
              <td>—</td>
              <td>{money(+cycle.nav - positions.reduce((v, t) => v + +t.before, 0))}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="eq-note">
        {cycle.signal} 收盘资产 {money(cycle.nav)}，按目标权重计算金额。{c.day} 收盘资产 {money(c.nav)}
        ，其中可用现金 {money(c.cash)}，应收 {money(c.receivable)}
        。偏差单位为百分点，包含成交限制、成本和价格变化。{cycle.pending ? "区间结束时仍有买单待执行。" : ""}
      </p>
    </>
  )
}

export function CycleView({
  cycle,
  assets,
  catalog,
  snapshot,
  change,
  index,
}: {
  cycle: Cycle
  index: number
  change: (k: number) => void
  assets: Assets
  catalog: Catalog
  snapshot: Snapshot
}) {
  const [full, show] = useState(false),
    [scores, mark] = useState(false),
    [extra, extend] = useState(false)
  const [pane, switchPane] = useState(cycle.screen ? "选股" : cycle.policy ? "配置" : "目标")
  const { result: r, study: s } = snapshot
  const p = cycle.screen
  const picks = p?.rows.filter((row) => row.selected || extra) ?? []
  return (
    <>
      <div className="eq-cycle-head eq-between">
        <div className="eq-menu">
          <IconButton title="上一期" disabled={index === 0} onClick={() => change(index - 1)}>
            <ChevronLeft />
          </IconButton>
          <select
            aria-label="选择调仓期"
            value={index}
            onChange={(e) => change(Number(e.currentTarget.value))}
          >
            {r.cycles.map((c, i) => (
              <option key={c.signal} value={i}>
                {c.first} · 第 {i + 1} 期
              </option>
            ))}
          </select>
          <IconButton
            title="下一期"
            disabled={index === r.cycles.length - 1}
            onClick={() => change(index + 1)}
          >
            <ChevronRight />
          </IconButton>
        </div>
        <div className="segments">
          {[...(p ? ["选股"] : []), ...(cycle.policy ? ["配置"] : []), "目标", "执行"].map((v) => (
            <button key={v} aria-pressed={v === pane} onClick={() => switchPane(v)}>
              {v}
            </button>
          ))}
        </div>
      </div>
      <div className="eq-path">
        <span>{cycle.signal} 收盘决策</span>
        <ArrowRight />
        <span>
          {cycle.first.slice(5)} {cycle.deferred ? "检查卖单" : "检查委托"}
        </span>
        {cycle.deferred && (
          <>
            <ArrowRight />
            <span>{cycle.buy_day?.slice(5) ?? (cycle.pending ? "期末待执行" : "无")} 买单</span>
          </>
        )}
        <span className="eq-path-cost">
          {cycle.filled} 笔成交 · {cycle.skipped} 项未执行
        </span>
      </div>
      {cycle.superseded && <p className="eq-warn">已被下一期信号替换的买单有 {cycle.superseded} 项。</p>}
      {cycle.policy && pane === "配置" && (
        <PolicyTable p={cycle.policy} identify={(key) => name(assets, key)} />
      )}
      {p && pane === "选股" && (
        <>
          <div className="eq-funnel">
            <div>
              <small>在市</small>
              <b>{fmt(p.pool, 0)}</b>
            </div>
            <ChevronRight />
            <div>
              <small>合格</small>
              <b>{fmt(p.eligible, 0)}</b>
            </div>
            <ChevronRight />
            <div>
              <small>入选</small>
              <b>
                {p.selected} / {p.slots}
              </b>
            </div>
            <button onClick={() => show(true)}>
              <ListFilter />
              查全池
            </button>
            <ScoresToggle scores={scores} set={mark} />
          </div>
          {p.selected < p.slots && (
            <p className="eq-warn">有 {p.slots - p.selected} 个空缺，保留对应金额为现金。</p>
          )}
          {!!picks.length && (
            <ScoreTable
              fingerprint={r.fingerprint}
              signal={cycle.signal}
              s={s.selector!}
              rows={picks}
              assets={assets}
              scores={scores}
            />
          )}
          <div className="eq-between eq-aftertable">
            <small>点击总分查看因子贡献 · 简称为本版目录名</small>
            {p.rows.length > p.selected && (
              <Button tone="link" onClick={() => extend(!extra)}>
                {extra ? "只看入选" : "查看临界落选"}
              </Button>
            )}
          </div>
        </>
      )}
      {pane === "目标" && <Targets cycle={cycle} assets={assets} />}
      {pane === "执行" && (
        <OrderTable rows={r.orders.filter((o) => o.cycle === cycle.signal)} assets={assets} />
      )}
      {full && (
        <FullScreen
          snapshot={snapshot}
          cycle={cycle}
          catalog={catalog}
          assets={assets}
          close={() => show(false)}
        />
      )}
    </>
  )
}
