import { ExternalLink } from "lucide-react"
import { useState } from "react"
import { fmt, money, pct } from "../core/format"
import { Button } from "../ui"
import { type AuditTab } from "./Dashboard"
import { Diagnostics } from "./Diagnostics"
import { percent, tone, type Assets, type Catalog, type Cycle, type Snapshot } from "./model"
import { CostPanel, Portfolio } from "./Portfolio"
import { Preview } from "./Preview"
import { FullScreen, Security } from "./ScreenReview"
import { CycleView } from "./Trading"

function Events({ snapshot, assets }: { snapshot: Snapshot; assets: Assets }) {
  const r = snapshot.result
  const [size, more] = useState(40)
  const items = r.events.slice().reverse()
  return (
    <>
      <div className="eq-mini">
        <div>
          <small>税前分红</small>
          <b>{money(r.stats.distributions)}</b>
        </div>
        <div>
          <small>期末应收</small>
          <b>{money(r.stats.pending)}</b>
        </div>
        <div>
          <small>停牌或换股等待</small>
          <b>{r.stats.stale_days} 日</b>
        </div>
        <div>
          <small>合并换股 / 零回收</small>
          <b>
            {r.stats.exchanges} / {r.stats.delistings} 次
          </b>
        </div>
      </div>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="权益与退市记录">
        <table className="eq-table">
          <thead>
            <tr>
              <th>发生日</th>
              <th>证券</th>
              <th>事件</th>
              <th>持仓变化 / 单位权益</th>
              <th>涉及金额</th>
            </tr>
          </thead>
          <tbody>
            {items.slice(0, size).map((e, i) => (
              <tr key={i}>
                <td>{e.day}</td>
                <td>
                  <Security assets={assets} symbol={e.symbol} />
                </td>
                <td>
                  {e.kind}
                  {e.installment ? " · 第 " + e.installment + " 笔" : ""}
                  {e.source && (
                    <a
                      className="eq-pdf"
                      target="_blank"
                      rel="noopener noreferrer"
                      href={e.source}
                      title="权益实施公告"
                      aria-label={e.symbol + " 权益实施公告"}
                    >
                      <ExternalLink />
                    </a>
                  )}
                </td>
                <td>
                  {e.successor
                    ? fmt(e.shares, 0) + " 冻结 · 待转入 " + e.successor
                    : e.reset_nav
                      ? "复牌前净值 " + fmt(e.reset_nav, 4)
                      : e.per_share
                        ? fmt(e.per_share, 8, 0) +
                          (assets.get(e.symbol)?.kind === "etf" ? " 元 / 份" : " 元 / 股")
                        : e.after != null
                          ? (e.previous ? e.previous + " · " : "") +
                            fmt(e.shares, 0) +
                            " → " +
                            fmt(e.after, 0) +
                            (e.received ? " · " + e.units + " 换 " + e.received : "")
                          : e.offer != null
                            ? fmt(e.offer) + " 元认购价"
                            : (e.previous ?? (e.pay ? e.pay + " 应付" : fmt(e.shares, 0)))}
                </td>
                <td>{money(e.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!items.length && <p className="eq-empty">没有影响持仓的权益事件。</p>}
      {items.length > size && (
        <Button tone="link" onClick={() => more(size + 60)}>
          展开更多记录
        </Button>
      )}
      <p className="eq-note">
        除息日计入应收，支付日转为现金。配股不认购。换股等待期按旧股末价冻结，新股上市日收盘按整股入账。其他股票终止上市按零回收模拟。ETF
        清算款按公告分次计入，首笔发放时注销原份额。
        {+r.stats.frozen > 0 && "期末冻结市值 " + money(r.stats.frozen) + "。"}
      </p>
    </>
  )
}

export function Audit({
  snapshot,
  assets,
  catalog,
  index,
  tab,
  change,
  pick,
  select,
}: {
  snapshot: Snapshot
  assets: Assets
  catalog: Catalog
  index: number
  tab: AuditTab
  change: (k: number) => void
  pick: (t: AuditTab) => void
  select: (day: string) => void
}) {
  const { result: r } = snapshot
  const screens: AuditTab[] = ["选股与调仓", "持仓贡献", "月度收益", "成交与成本", "权益事件"]
  const [inspect, lookup] = useState<{ cycle: Cycle; symbol: string }>()
  if (snapshot.study.selector && snapshot.study.frequency !== "once") screens.splice(1, 0, "因子检验")
  if (r.preview) screens.push("期末试排")
  return (
    <section className="card eq-audit" id="eq-audit" aria-label="回测明细">
      <div role="group" aria-label="明细类型" className="eq-tabs">
        {screens.map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => pick(t)}>
            {t === "选股与调仓" && !snapshot.study.selector ? "调仓记录" : t}
          </button>
        ))}
      </div>
      <div className="eq-audit-body">
        {tab === "选股与调仓" && (
          <CycleView
            cycle={r.cycles[index]}
            index={index}
            change={change}
            assets={assets}
            catalog={catalog}
            snapshot={snapshot}
          />
        )}
        {tab === "因子检验" && (
          <Diagnostics
            snapshot={snapshot}
            select={select}
            assets={assets}
            inspect={(entry, symbol) => {
              const cycle = r.cycles.find((c) => c.first === entry)
              if (cycle) lookup({ cycle, symbol })
            }}
          />
        )}
        {inspect && (
          <FullScreen
            cycle={inspect.cycle}
            snapshot={snapshot}
            catalog={catalog}
            assets={assets}
            initial={inspect.symbol}
            close={() => lookup(undefined)}
          />
        )}
        {tab === "持仓贡献" && <Portfolio snapshot={snapshot} assets={assets} />}
        {tab === "期末试排" && <Preview snapshot={snapshot} assets={assets} catalog={catalog} />}
        {tab === "成交与成本" && <CostPanel snapshot={snapshot} assets={assets} />}
        {tab === "权益事件" && <Events snapshot={snapshot} assets={assets} />}
        {tab === "月度收益" && <Months r={r} select={select} />}
      </div>
    </section>
  )
}

export function Months({
  r,
  select,
  basket,
}: {
  r: Pick<Snapshot["result"], "months" | "curve">
  select: (day: string) => void
  basket?: boolean
}) {
  const endOfMonth = new Map(r.curve.map((p) => [p.day.slice(0, 7), p.day]))
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="月度收益热力图">
        <table className="eq-months">
          <thead>
            <tr>
              <th>年</th>
              {Array.from({ length: 12 }, (_, i) => (
                <th key={i}>{i + 1}月</th>
              ))}
              <th>合计</th>
            </tr>
          </thead>
          <tbody>
            {r.months.map((y) => (
              <tr key={y.year}>
                <th>{y.year}</th>
                {y.months.map((v, i) => (
                  <td key={i}>
                    {v == null ? (
                      "—"
                    ) : (
                      <button
                        title={
                          y.year +
                          " 年 " +
                          (i + 1) +
                          " 月 " +
                          percent(v) +
                          (basket ? "，查看月末子策略分配" : "，查看当月最后一次调仓依据")
                        }
                        onClick={() => select(endOfMonth.get(y.year + "-" + String(i + 1).padStart(2, "0"))!)}
                        style={{
                          background:
                            "color-mix(in srgb, var(--" +
                            (v > 0 ? "positive" : "negative") +
                            "-bg) " +
                            Math.min(95, Math.abs(v) * 8) +
                            "%, var(--surface))",
                        }}
                      >
                        {fmt(v, 1)}
                      </button>
                    )}
                  </td>
                ))}
                <td className={tone(y.total)}>{pct(y.total, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="eq-note">单位为 %，首尾月可能不足一个完整月。点击月份查看对应的月末记录。</p>
    </>
  )
}
