import { useState } from "react"
import { ArrowDown, ArrowDownUp, ArrowUp, Check, ChevronRight } from "lucide-react"
import { fmt, money, pct } from "../data"
import { Spark } from "./Chart"
import {
  cadence,
  cycles,
  diff,
  gain,
  groups,
  ink,
  label,
  title,
  weight,
  yuan,
  type Recorded,
  type Span,
  type Freq,
  type Strategy,
  type Result,
  type AllocationData,
} from "./model"

export type TableProps = {
  data: Recorded
  id: string
  other: string
  span: Span
  freq: Freq
  choose: (id: string) => void
  compare: (id: string) => void
  frequency: (v: Freq) => void
}
const curated = [
  "equal",
  "permanent",
  "weather",
  "erc",
  "dual",
  "stock25",
  "split",
  "balanced",
  "dual252",
  "band3",
]
const sortKeys = {
  return_pct: "累计收益",
  cagr: "年化收益",
  max_drawdown: "最大回撤",
  volatility: "年化波动",
  cash: "平均现金",
  trade_cost: "交易成本",
}
type Key = keyof typeof sortKeys
const format = (v: Result, k: Key) =>
  k === "trade_cost" ? yuan(v[k]) : k === "return_pct" || k === "cagr" ? gain(v[k]) : pct(v[k])
export function Frequency({ freq, frequency }: Pick<TableProps, "freq" | "frequency">) {
  return (
    <div className="segments aa-period" role="group" aria-label="调整调仓频率">
      {cycles.map((k) => (
        <button key={k} aria-pressed={freq === k} onClick={() => frequency(k)}>
          {cadence[k]}
        </button>
      ))}
    </div>
  )
}
function list(group: keyof typeof groups | "focus", items: Strategy[], freq: Freq) {
  if (group === "focus")
    return curated
      .map((v) => items.find((s) => s.family === v && s.frequency === freq))
      .filter((r): r is Strategy => !!r)
  return items.filter(
    (v) => v.group === group && (!v.frequency || v.group === "cadence" || v.frequency === freq),
  )
}
export function QuickCompare({
  data,
  id,
  other,
  span,
  choose,
  compare,
  quick,
}: TableProps & { quick: string[] }) {
  const { report } = data
  const periods = (key: string) => report.sensitivities?.rows[key]?.first_year ?? []
  const first = periods(id)
  const second = periods(other)
  return (
    <>
      {span === "full" && first.length > 0 && first.length === second.length && (
        <div className="aa-simple-year">
          <h3>如果换个月投入这 10 万元</h3>
          <p>从 {first.length} 个不同月份分别投入，持有一年。两种方案出现最低余额的起投月可能不同。</p>
          <table aria-label="换个月份开始的两种方案">
            <thead>
              <tr>
                <th scope="col">方案</th>
                <th scope="col">年内最低余额</th>
                <th scope="col">满一年亏损</th>
              </tr>
            </thead>
            <tbody>
              {[id, other].map((key) => {
                const all = periods(key)
                const low = all.reduce((a, b) => (a.lowest <= b.lowest ? a : b))
                return (
                  <tr key={key}>
                    <th scope="row">{label(report.rows[key])}</th>
                    <td>
                      {money(low.lowest)}
                      <small>{low.start.slice(0, 7)} 起投</small>
                    </td>
                    <td>
                      {all.filter((x) => x.ending < 100000).length} / {all.length} 次
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <small>
            按每日收盘计算。起投月份从 {first[0].start.slice(0, 7)} 到 {first.at(-1)!.start.slice(0, 7)}
            ，持有期相互重叠，亏损次数不能用来预测概率。
          </small>
        </div>
      )}
      <div className="aa-simple-list">
        <h2>换一种配法</h2>
        {quick.map((key) => {
          const s = report.rows[key],
            a = s[span]
          return (
            <div key={key} className={id === key ? "selected" : ""}>
              <button aria-pressed={id === key} onClick={() => choose(key)}>
                <span>
                  {label(s)}
                  <small>最大跌幅 {pct(a.max_drawdown)}</small>
                </span>
                <Spark path={report.paths[key][span]} />
                <strong>
                  {yuan(a.ending)}
                  <small>{gain(a.return_pct)}</small>
                </strong>
              </button>
              <button
                className="aa-pick"
                aria-label={label(s) + (other === key ? " · 对照中" : " · 作对照")}
                disabled={id === key}
                aria-pressed={other === key}
                onClick={() => compare(key)}
              >
                {other === key ? "对照中" : "作对照"}
              </button>
            </div>
          )
        })}
      </div>
    </>
  )
}
export function Table({
  props,
  filter,
  setFilter,
}: {
  props: TableProps
  filter: keyof typeof groups | "focus"
  setFilter: (g: keyof typeof groups | "focus") => void
}) {
  const { data, span, id, other, choose, compare, freq } = props
  const [sort, setSort] = useState<{ key: Key; direction: number }>()
  const { report } = data
  const entries = list(filter, data.catalog, freq)
  if (sort)
    entries.sort(
      (a, b) =>
        ((report.rows[a.id][span][sort.key] ?? 0) - (report.rows[b.id][span][sort.key] ?? 0)) *
        sort.direction,
    )
  const fixed = filter === "cadence" || filter === "basket"
  return (
    <>
      <div className="aa-filters">
        <div className="aa-choices" aria-label="筛选策略类型" role="group">
          {Object.entries({ focus: "常用", ...groups }).map(([k, v]) => (
            <button
              key={k}
              aria-label={"筛选" + v}
              aria-pressed={filter === k}
              onClick={() => setFilter(k as typeof filter)}
            >
              {v}
            </button>
          ))}
        </div>
        <select
          className="aa-filter-compact"
          value={filter}
          aria-label="筛选策略类型"
          onChange={(e) => setFilter(e.target.value as typeof filter)}
        >
          {Object.entries({ focus: "常用", ...groups }).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
        {!fixed && <Frequency {...props} />}
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="配置方案指标">
        <table className="aa-table aa-list">
          <thead>
            <tr>
              <th scope="col">配置方案</th>
              <th scope="col">走势</th>
              {(Object.keys(sortKeys) as Key[]).map((k) => {
                const current = sort?.key === k
                const Sort = current ? (sort.direction > 0 ? ArrowUp : ArrowDown) : ArrowDownUp
                return (
                  <th
                    key={k}
                    scope="col"
                    aria-sort={current ? (sort.direction > 0 ? "ascending" : "descending") : "none"}
                  >
                    <button
                      onClick={() =>
                        setSort(
                          current && sort.direction > 0 ? undefined : { key: k, direction: current ? 1 : -1 },
                        )
                      }
                    >
                      {sortKeys[k]}
                      <Sort />
                    </button>
                  </th>
                )
              })}
              <th scope="col">对比</th>
            </tr>
          </thead>
          <tbody>
            {entries.map(({ id: key, name }) => {
              const v = report.rows[key][span]
              return (
                <tr key={key} className={key === id ? "selected" : ""} onClick={() => choose(key)}>
                  <th scope="row">
                    <button
                      aria-pressed={id === key}
                      onClick={(e) => {
                        e.stopPropagation()
                        choose(key)
                      }}
                    >
                      {name}
                      <ChevronRight />
                    </button>
                  </th>
                  <td>
                    <Spark path={report.paths[key][span]} />
                  </td>
                  {(Object.keys(sortKeys) as Key[]).map((k) => (
                    <td key={k}>{format(v, k)}</td>
                  ))}
                  <td>
                    <button
                      disabled={id === key}
                      aria-pressed={other === key}
                      aria-label={(other === key ? "已选" : "设对照") + " · " + name}
                      className="aa-pick"
                      onClick={(e) => {
                        e.stopPropagation()
                        compare(key)
                      }}
                    >
                      {other === key ? (
                        <>
                          <Check />
                          已选
                        </>
                      ) : (
                        "设对照"
                      )}
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="aa-note">
        {filter === "basket"
          ? "子策略独立分配本金、记账与计费，净值随各自收益漂移。"
          : filter === "cadence"
            ? "每月检查各持仓的偏离幅度，达到门槛才调该项。另列只建仓一次作为参照。"
            : "相同的起始资金和交易日，已扣模拟交易成本。" +
              (filter === "focus" && freq === "monthly" ? "偏差规则始终按月检查。" : "")}
      </p>
    </>
  )
}
export function Matrix({ data, span, id, choose }: TableProps) {
  const [metric, select] = useState<keyof typeof sortKeys>("return_pct")
  const families = data.catalog.filter((r) => r.frequency === "monthly" && r.group !== "cadence")
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>同一配置，改变调仓周期</h3>
          <small>每格独立投入 10 万元，点选查看上方曲线。周期按自然月划分。</small>
        </div>
        <select aria-label="周期对照指标" value={metric} onChange={(e) => select(e.target.value as Key)}>
          {Object.entries(sortKeys).map(([k, v]) => (
            <option value={k} key={k}>
              {v}
            </option>
          ))}
        </select>
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="调仓周期矩阵">
        <table className="aa-table aa-matrix">
          <thead>
            <tr>
              <th>配置</th>
              {cycles.map((f) => (
                <th key={f}>{cadence[f]}</th>
              ))}
              <th>最高与最低差</th>
            </tr>
          </thead>
          <tbody>
            {families.map((r) => {
              const vals = cycles.map((f) => data.report.rows[r.family + "." + f])
              const values = vals.map((x) => x[span][metric] ?? 0)
              const min = Math.min(...values),
                gap = Math.max(...values) - min
              return (
                <tr key={r.id}>
                  <th scope="row">{r.name}</th>
                  {vals.map((v, j) => (
                    <td key={v.id}>
                      <button
                        aria-label={label(v) + " " + format(v[span], metric)}
                        aria-pressed={id === v.id}
                        onClick={() => choose(v.id)}
                      >
                        <i style={{ width: ((values[j] - min) / (gap || 1)) * 100 + "%" }} />
                        {format(v[span], metric)}
                      </button>
                    </td>
                  ))}
                  <td>{metric === "trade_cost" ? money(gap) : fmt(gap) + " 个百分点"}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="aa-note">
        浅色条表示同一行的数值范围。成本、现金与波动越高，条也越长。表内没有按历史表现挑选下期参数。
      </p>
    </>
  )
}
export function Stocks({ data, span, choose, freq, frequency, id }: TableProps) {
  const rows = data.catalog
    .filter((r) => r.group === "stock" && r.frequency === freq)
    .map((r) => data.report.rows[r.id])
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>选股到底增加了多少收益</h3>
          <small>固定主板五因子，10 只股票等权。对照组用相同预算买沪深 300 ETF。</small>
        </div>
        <Frequency freq={freq} frequency={frequency} />
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="股票与 ETF 对照">
        <table className="aa-table aa-list">
          <thead>
            <tr>
              <th>股票目标</th>
              <th>日均实配</th>
              <th>选股组合</th>
              <th>宽基组合</th>
              <th>较宽基¹</th>
              <th>较四等份²</th>
              <th>最大回撤</th>
              <th>交易成本</th>
              <th>成本翻倍后</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const s = row[span]
              return (
                <tr key={row.id} className={id === row.id ? "selected" : ""} onClick={() => choose(row.id)}>
                  <th scope="row">
                    <button>
                      {row.name}
                      <ChevronRight />
                    </button>
                  </th>
                  <td>{pct(s.risk.rows.find((r) => r.symbol === "stock")?.mean)}</td>
                  <td>{gain(s.return_pct)}</td>
                  <td>{gain(data.report.rows[row.pair!][span].return_pct)}</td>
                  <td>{diff(row.matched!.delta[span])}</td>
                  <td>{diff(row.reference!.delta[span])}</td>
                  <td>{pct(s.max_drawdown)}</td>
                  <td>{yuan(s.trade_cost)}</td>
                  <td>{gain(s.stress.return_pct)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="aa-note">
        ¹ 同调仓周期、同预算。² 对比原四等份月调。差值均为百分点。10% 至 25% 取代红利低波，40%
        沿用纳指、黄金、国债各 20% 的原实验，权益合计升至 60%。
      </p>
      {freq === "monthly" && data.report.sensitivities && (
        <>
          <div className="aa-filters">
            <div>
              <h3>行业和公告日敏感性</h3>
              <small>
                固定因子和权重，只变选股时使用的数据与行业约束。严格披露要求可核对公告日。后两列同时去掉行业持股上限。
              </small>
            </div>
          </div>
          <div className="aa-scroll" role="region" tabIndex={0} aria-label="更换财报和行业条件">
            <table className="aa-table">
              <thead>
                <tr>
                  <th>月调组合</th>
                  <th>原口径</th>
                  <th>严格披露</th>
                  <th>仅市值中性</th>
                  <th>不做中性化</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => {
                  const peers = data.report.sensitivities?.rows[x.id].controls
                  return (
                    peers && (
                      <tr key={x.id}>
                        <th>{x.name}</th>
                        <td>{gain(x[span].return_pct)}</td>
                        {(["strict", "size", "flat"] as const).map((k) => (
                          <td key={k}>{gain(peers[k][span].return_pct)}</td>
                        ))}
                      </tr>
                    )
                  )
                })}
              </tbody>
            </table>
          </div>
          <p className="aa-note">
            2021 年三季度之后，下一份可用行业分类到 2024 年 2
            月才发布。期间沿用已知分类，没有用新分类回填。以上为查看主结果后增加的检查。
          </p>
        </>
      )}
      {freq === "monthly" && data.report.main_id && (
        <>
          <div className="aa-filters">
            <div>
              <h3>固定权重与逐年重估</h3>
              <small>
                每年只用上年 11 月底前的数据重选因子，留出整个 12 月。以下为另外的历史检查，不参与主检验。
              </small>
            </div>
          </div>
          <div className="aa-scroll" role="region" tabIndex={0} aria-label="因子逐年重估">
            <table className="aa-table">
              <thead>
                <tr>
                  <th>股票目标</th>
                  <th>固定权重</th>
                  <th>重估权重</th>
                  <th>重估后最大回撤</th>
                  <th>重估后交易成本</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((x) => {
                  const d = data.report.diagnostics["refit_" + x.id + "_" + span]
                  return (
                    d && (
                      <tr key={x.id}>
                        <th>{x.name}</th>
                        <td>{gain(x[span].return_pct)}</td>
                        <td>{gain(d.return_pct)}</td>
                        <td>{pct(d.max_drawdown)}</td>
                        <td>{yuan(d.trade_cost)}</td>
                      </tr>
                    )
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  )
}

export function Accounting({ data, result }: { data: AllocationData; result: Result }) {
  const { risk: r } = result
  const fees: Record<string, string> = {
    commission: "佣金",
    transfer: "过户费",
    stamp: "印花税",
    slippage: "滑点",
    dividend_tax: "红利税",
  }
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>资金与风险归因</h3>
          <small>目标、实配均为每日收盘对应的比例均值。风险贡献按净收益的协方差分解。</small>
        </div>
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="资产净收益归因">
        <table className="aa-table">
          <thead>
            <tr>
              <th>资产</th>
              <th>目标</th>
              <th>实际</th>
              <th>期末</th>
              <th>风险贡献</th>
              <th>净盈亏</th>
              <th>最大回撤期盈亏</th>
              <th>收益贡献</th>
              <th>有目标未持有</th>
            </tr>
          </thead>
          <tbody>
            {r.rows.map((a) => (
              <tr key={a.symbol}>
                <th scope="row">
                  <i className="aa-key" style={{ background: ink[a.symbol] }} />
                  {title(data, a.symbol)}
                  <small>{a.symbol.includes(".") ? a.symbol : ""}</small>
                </th>
                <td>{weight(a.target)}</td>
                <td>{weight(a.mean)}</td>
                <td>{weight(a.end)}</td>
                <td>{pct(a.risk)}</td>
                <td>{money(a.pnl)}</td>
                <td>{money(a.peak_to_trough)}</td>
                <td>{diff(a.contribution)} 点</td>
                <td>{a.target_days ? a.days_absent + " / " + a.target_days + " 日" : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="aa-breakdown">
        <div>
          <h3>交易成本 · {money(result.trade_cost)}</h3>
          {Object.entries(result.costs).map(([k, v]) => (
            <p key={k}>
              <span>{fees[k] || k}</span>
              <b>{money(v)}</b>
            </p>
          ))}
          <p>
            <span>成本翻倍后收益</span>
            <b>{gain(result.stress.return_pct)}</b>
          </p>
        </div>
        <div>
          <h3>未执行 · {result.blocked} 笔</h3>
          {Object.entries(r.blocked_by)
            .sort((a, b) => b[1] - a[1])
            .map(([k, v]) => (
              <p key={k}>
                {k}
                <b>{v}</b>
              </p>
            ))}
          {!result.blocked && <small>本次模拟没有未执行委托。</small>}
        </div>
        <div>
          <h3>回撤与修复</h3>
          <p>
            峰谷损失<b>{money(Math.abs(r.decline))}</b>
          </p>
          <p>
            前期高点<b>{result.peak ?? "—"}</b>
          </p>
          <p>
            最低点<b>{result.trough ?? "—"}</b>
          </p>
          <p>
            回到原高点<b>{result.recovered ?? (result.trough ? "期末仍未恢复" : "—")}</b>
          </p>
          <p>
            最长低于前高<b>{result.underwater} 个交易日</b>
          </p>
        </div>
      </div>
    </>
  )
}
export function MonthGrid({ s }: { s: Result }) {
  const start = new Date(s.start + "T00:00:00Z")
  const n = start.getUTCMonth(),
    year = start.getUTCFullYear()
  const rows = Array.from({ length: Math.ceil((n + s.monthly.length) / 12) }, (_, i) =>
    Array.from({ length: 12 }, (_, k) => s.monthly[12 * i + k - n]),
  )
  return (
    <div className="aa-scroll" role="region" tabIndex={0} aria-label="月度净收益">
      <table className="aa-table aa-months">
        <thead>
          <tr>
            <th>年度</th>
            {rows[0].map((_, i) => (
              <th key={i}>{i + 1} 月</th>
            ))}
            <th>全年或至今</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((line, i) => (
            <tr key={i}>
              <th>{year + i}</th>
              {line.map((v, j) => (
                <td key={j} className={v == null ? "" : v > 0 ? "rise" : v < 0 ? "fall" : ""}>
                  {v == null ? "—" : diff(v)}
                </td>
              ))}
              <td>
                <b>{gain((line.reduce((p, x) => p * (1 + (x || 0) / 100), 1) - 1) * 100)}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
