import { useState } from "react"
import { ArrowUpRight, ChevronRight, Download, FileJson, FileSpreadsheet } from "lucide-react"
import { fmt, money, pct } from "../core/format"
import { saveBlob } from "../core/http"
import { Button, Modal } from "../ui"
import { encode, saveCsv } from "../csv"
import { Months } from "./Audit"
import { Capacity, Portfolio } from "./Portfolio"
import { frequencies, name, percent, tone, type Assets, type Study } from "./model"
import { Drift } from "./BasketTools"
import type { BasketResult, BasketSnapshot } from "./basket"

const tabs = ["子策略", "持仓贡献", "交叉持仓", "日收益相关性", "月度收益", "成交与成本"] as const
export type Section = (typeof tabs)[number]

function Overlap({ r, assets }: { r: BasketResult; assets: Assets }) {
  const common = r.positions.filter((p) => p.members.length > 1)
  return (
    <>
      <div className="eq-mini">
        <div>
          <small>期末持仓</small>
          <b>{r.positions.filter((t) => t.shares).length} 只</b>
        </div>
        <div>
          <small>多策略共同持有</small>
          <b>{common.length} 只</b>
        </div>
        <div>
          <small>重复标的合计仓位</small>
          <b>{pct(common.reduce((v, t) => v + t.weight, 0))}</b>
        </div>
      </div>
      {common.length ? (
        <div className="eq-scroll" tabIndex={0} role="region" aria-label="子策略交叉持仓">
          <table className="eq-table">
            <thead>
              <tr>
                <th>证券</th>
                <th>合并仓位</th>
                <th>期末市值</th>
                {r.members.map((a, i) => (
                  <th key={i}>{a.study.name}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {common.map((p) => (
                <tr key={p.key}>
                  <td>
                    <span className="eq-security">
                      <b>{name(assets, p.symbol)}</b>
                      <small>{p.symbol}</small>
                    </span>
                  </td>
                  <td>{pct(p.weight)}</td>
                  <td>{money(p.value)}</td>
                  {r.members.map((_, i) => (
                    <td key={i}>{money(p.members.find((v) => v.index === i)?.value)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="eq-empty">期末没有多个策略同时持有的证券。</p>
      )}
      <p className="eq-note">
        仅按相同证券代码合并。未拆解 ETF 的成分股，相同指数的不同 ETF 仍可能带来相似风险。
      </p>
    </>
  )
}

function Relations({ r }: { r: BasketResult }) {
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="子策略收益相关性矩阵">
        <table className="eq-table eq-relations">
          <thead>
            <tr>
              <th>策略</th>
              {r.members.map((_, i) => (
                <th key={i}>{i + 1}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {r.members.map(({ study }, i) => (
              <tr key={i}>
                <td>
                  {i + 1}　{study.name}
                </td>
                {r.correlations[i].map((x, j) => (
                  <td
                    key={j}
                    title={study.name + " 与 " + r.members[j].study.name}
                    style={{
                      background:
                        x == null
                          ? "var(--soft)"
                          : "color-mix(in srgb, var(--" +
                            (x < 0 ? "cyan" : "line") +
                            ") " +
                            Math.round(Math.abs(x) * 22) +
                            "%, var(--surface))",
                    }}
                  >
                    {fmt(x)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="eq-note">
        比较同一交易日两条子策略扣除成本后的收盘间收益。数值越接近 1，越倾向同向变动。少于 20
        组、期间归零或收益无变化时不计算。
      </p>
    </>
  )
}

function Execution({ r, assets }: { r: BasketResult; assets: Assets }) {
  const [size, expand] = useState(30)
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="各策略执行与费用">
        <table className="eq-table">
          <thead>
            <tr>
              <th>子策略</th>
              <th>检查次数</th>
              <th>成交</th>
              <th>未执行</th>
              <th>双边成交额</th>
              <th>费用与滑点</th>
            </tr>
          </thead>
          <tbody>
            {[...r.members, { study: { name: "合计" }, stats: r.stats }].map(({ study, stats }, i) => (
              <tr key={i}>
                <td>{study.name}</td>
                <td>{fmt(stats.reviews, 0)}</td>
                <td>{fmt(stats.trade_count, 0)}</td>
                <td>{fmt(stats.blocked, 0)}</td>
                <td>{money(stats.turnover)}</td>
                <td>{money(stats.trade_cost)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="eq-note">
        同一证券的买卖分别执行并计费。
        {r.stats.blocked
          ? "未执行原因包括" +
            Object.entries(r.skipped)
              .sort((a, b) => b[1] - a[1])
              .map(([k, n]) => k + " " + n + " 次")
              .join("、") +
            "。"
          : ""}
        持仓涉及 {r.stats.exchanges} 笔合并转换、{r.stats.liquidations} 笔 ETF 清算分配及 {r.stats.delistings}{" "}
        笔股票退市零回收。
      </p>
      <Capacity stats={r.stats} />
      <h3 className="eq-opposite">同日反向成交 · {r.conflicts.length} 组</h3>
      {r.conflicts.length > 0 && (
        <>
          <div className="eq-scroll" tabIndex={0} role="region" aria-label="同日反向成交">
            <table className="eq-table">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>证券</th>
                  <th>买入数量</th>
                  <th>卖出数量</th>
                </tr>
              </thead>
              <tbody>
                {r.conflicts
                  .slice(-size)
                  .reverse()
                  .map((p) => (
                    <tr key={p.symbol + p.day}>
                      <td>{p.day}</td>
                      <td>
                        {name(assets, p.symbol)} · {p.symbol}
                      </td>
                      <td>{fmt(p.bought, 0)}</td>
                      <td>{fmt(p.sold, 0)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          {r.conflicts.length > size && (
            <Button tone="link" onClick={() => expand(size + 50)}>
              查看更多
            </Button>
          )}
        </>
      )}
    </>
  )
}

export function BasketDetails({
  snapshot,
  assets,
  day,
  section,
  show,
  open,
  select,
  disabled,
}: {
  snapshot: BasketSnapshot
  assets: Assets
  day?: string
  section: Section
  show: (tab: Section) => void
  open: (s: Study) => void
  select: (d: string) => void
  disabled: boolean
}) {
  const { result: r, study: s } = snapshot
  const idx = day ? r.curve.findLastIndex((p) => p.day <= day) : r.sessions - 1
  const bar = r.curve[idx]
  const last = idx === r.sessions - 1
  return (
    <section className="card eq-audit" id="basket-detail" aria-label="策略组合明细">
      <div className="eq-tabs" role="group" aria-label="组合明细类型">
        {tabs.map((t) => (
          <button key={t} aria-pressed={t === section} onClick={() => show(t)}>
            {t}
          </button>
        ))}
      </div>
      <div className="eq-audit-body">
        {section === "子策略" && (
          <>
            <div className="eq-between eq-wrap eq-when">
              <b>
                {bar.day} · {money(bar.value)}
              </b>
              {last ? (
                <small>点净值曲线查看任一天的资金分布</small>
              ) : (
                <Button tone="link" onClick={() => select(r.end)}>
                  回到期末
                </Button>
              )}
            </div>
            <Drift snapshot={snapshot} index={idx} />
            <div className="eq-scroll" tabIndex={0} role="region" aria-label="子策略收益与权重">
              <table className="eq-table eq-legs">
                <thead>
                  <tr>
                    <th>子策略</th>
                    <th>初始分配</th>
                    <th>当日资产</th>
                    <th>资金占比</th>
                    <th>累计收益</th>
                    <th>贡献（百分点）</th>
                    <th>复盘</th>
                  </tr>
                </thead>
                <tbody>
                  {r.members.map((t, i) => {
                    const p = t.curve[idx],
                      impact = ((+p.value - +t.stats.initial) / +s.capital) * 100
                    return (
                      <tr key={t.study.name}>
                        <td>
                          <b>{t.study.name}</b>
                          <small>{frequencies[t.study.frequency]}</small>
                        </td>
                        <td>
                          {money(t.stats.initial)}
                          <small>{pct(s.sleeves[i].weight)}</small>
                        </td>
                        <td>
                          {money(p.value)}
                          <small>
                            现金 {money(p.cash)} {+p.receivable > 0 && " · 应收 " + money(p.receivable)}
                          </small>
                        </td>
                        <td>{pct(+bar.value ? (+p.value / +bar.value) * 100 : null)}</td>
                        <td className={tone(p.return_pct)}>{percent(p.return_pct)}</td>
                        <td className={tone(impact)}>
                          {impact > 0 ? "+" : ""}
                          {fmt(impact)}
                        </td>
                        <td>
                          <button
                            className="eq-table-link"
                            disabled={disabled}
                            aria-label={"复盘 " + t.study.name}
                            onClick={() => open(t.study)}
                          >
                            复盘
                            <ArrowUpRight />
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            <p className="eq-note">
              收益贡献为当日累计盈亏除以整组初始本金。复盘将按实际分配的资金打开该子策略，可查看各期选股和成交。组合与单策略的参数副本互不影响。
            </p>
          </>
        )}
        {section === "持仓贡献" && <Portfolio snapshot={snapshot} assets={assets} />}
        {section === "交叉持仓" && <Overlap r={r} assets={assets} />}
        {section === "日收益相关性" && <Relations r={r} />}
        {section === "月度收益" && <Months r={r} select={select} basket />}
        {section === "成交与成本" && <Execution r={r} assets={assets} />}
      </div>
    </section>
  )
}

export function BasketExport({ value, close }: { value: BasketSnapshot; close: () => void }) {
  const r = value.result
  function download() {
    const rows = [
      encode([
        "日期",
        "组合资产",
        "股票",
        "ETF",
        "现金",
        "应收",
        "累计收益%",
        "回撤%",
        "基准累计收益%",
        ...r.members.map((x) => x.study.name + " 资产"),
      ]),
    ]
    r.curve.forEach((v, i) =>
      rows.push(
        encode([
          v.day,
          v.value,
          v.stock,
          v.etf,
          v.cash,
          v.receivable,
          v.return_pct,
          v.drawdown,
          v.benchmark,
          ...r.members.map((t) => t.curve[i].value),
        ]),
      ),
    )
    saveCsv(rows, "组合资产-" + r.end + ".csv")
    close()
  }
  return (
    <Modal title="导出组合回测" onDismiss={close}>
      <div className="eq-options">
        <div>
          <button
            onClick={() => {
              saveBlob(
                new Blob([JSON.stringify(value)], { type: "application/json" }),
                "组合-" + r.run_id.slice(0, 10) + ".json",
              )
              close()
            }}
          >
            <FileJson />
            <span>
              <b>组合结果 · JSON</b>
              <small>规则、资金分配、持仓贡献、每日资产及行情指纹</small>
            </span>
            <Download />
          </button>
        </div>
        <div>
          <button onClick={download}>
            <FileSpreadsheet />
            <span>
              <b>逐日资产 · CSV</b>
              <small>查看全组合和各子策略资产变化</small>
            </span>
            <ChevronRight />
          </button>
        </div>
      </div>
      <p className="eq-note">单笔成交请打开对应子策略复盘后导出。</p>
    </Modal>
  )
}
