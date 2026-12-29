import { CoLoss } from "./CoLoss"
import { Decisions } from "./Decisions"
import { useState } from "react"
import { ArrowLeftRight, ArrowRight } from "lucide-react"
import {
  CompareStats,
  Composition,
  Heat,
  Note,
  Panel,
  Pick,
  Plot,
  RowButton,
  SpanPick,
  Switch,
  Table,
} from "./Elements"
import {
  choices,
  holds,
  money,
  names,
  rate,
  selected,
  track,
  type Page,
  type Report,
  type Track,
} from "./model"

const modes = ["资产", "回撤", "滚动年化"] as const
const bases = ["名义金额", "实际购买力"] as const
type Horizon = 1 | 3 | 5 | 10 | 15
const horizons = [1, 3, 5, 10, 15] as Horizon[]
type Props = {
  d: Report
  a: string
  b: string
  change: (first: string, other: string) => void
  go: (p: Page) => void
  simple: boolean
}

function Holding({
  pair,
  times,
  labels,
  years,
  set,
  real,
}: {
  pair: Track[]
  times: string[]
  labels: string[]
  years: Horizon
  set: (n: Horizon) => void
  real: boolean
}) {
  const eligible = horizons.filter((h) => times.length > h * 12)
  if (!eligible.length)
    return (
      <Panel className="cy-hold" title="这段时间跌了多少" sub="按月末比较，含期初本金">
        {pair.map((x, i) => (
          <article key={i}>
            <b>{labels[i]}</b>
            <strong>{rate(x.drawdown)}</strong>
            <span>
              从 {times[x.peak]} 到 {times[x.trough]}
            </span>
            <p>
              {x.back === -1
                ? "截至区间末未收复前高"
                : x.trough === 0
                  ? "期间月末未跌破前高"
                  : times[x.back] + " 收复前高"}
            </p>
          </article>
        ))}
      </Panel>
    )
  const h = years * 12
  const rows = pair.map((p) => holds(p, h))
  const min = Math.min(0, ...rows.map((x) => x.min))
  const max = Math.max(0.00001, ...rows.map((x) => x.max))
  const location = (q: number) => ((q - min) * 100) / (max - min) + "%"
  return (
    <Panel
      className="cy-hold"
      title={"持有 " + years + " 年"}
      sub={(real ? "扣除通胀的" : "") + "每个月开始，持有满期"}
      actions={
        <Pick
          active={String(years)}
          options={Object.fromEntries(eligible.map((k) => [k, k + " 年"]))}
          set={(k) => set(Number(k) as Horizon)}
          label="计划持有年数"
        />
      }
    >
      {rows.map((r, i) => (
        <article key={i}>
          <b>
            <i style={{ background: i ? "var(--cy-teal)" : "var(--line)" }} />
            {labels[i]}
          </b>
          <strong>{money(r.final)}</strong>
          <p>
            最差期末 · {times[r.bad + 1]} 至 {times[r.bad + h]}
          </p>
          <div className="cy-bar" aria-hidden>
            <div
              style={{
                left: location(r.min),
                right: location(max - r.max + min),
                background: i ? "var(--cy-teal)" : "var(--line)",
              }}
            />
            <i style={{ left: location(r.mid) }} />
          </div>
          <div className="cy-distribution">
            {["最差", "中位", "最好"].map((k, j) => (
              <div key={k}>
                <span>{k}年化</span>
                <b>{rate([r.min, r.mid, r.max][j])}</b>
              </div>
            ))}
          </div>
        </article>
      ))}
      <Note>
        {rows[0].n} 个起投月中，两者{real ? "实际购买力缩水" : "期末亏损"}的次数分别为 {rows[0].losses} 和{" "}
        {rows[1].losses}。最多只有 {Math.floor((times.length - 1) / h)} 段互不重叠，历史次数不能当作未来概率。
      </Note>
    </Panel>
  )
}

export function Overview({ d, a, b, change, go, simple }: Props) {
  const [basis, value] = useState<(typeof bases)[number]>(bases[0])
  const [mode, what] = useState<(typeof modes)[number]>(modes[0])
  const [horizon, set] = useState<Horizon>(5)
  const [span, select] = useState("all")
  const [extra, expand] = useState(false)
  const { range, times, labels, cpi, returns } = selected(d, span)
  const years = horizons.filter((n) => n <= horizon && 12 * n <= times.length).at(-1) ?? 1
  const chartMode = mode === "滚动年化" && times.length <= 12 * years ? "资产" : mode
  const both = [a, b],
    real = basis === bases[1]
  const tracks = both.map((k) => track(returns(k), d.capital, real ? cpi : undefined))
  const list = simple ? [...new Set([...choices, a, b])] : d.order
  const options = Object.fromEntries(list.map((k) => [k, d.names[k]]))
  const titles = both.map((k) => names[k] ?? d.names[k])
  const rolling = chartMode === "滚动年化"
  const chartTimes = rolling ? labels.slice(12 * years) : labels
  const lines = tracks.map((x, i) => ({
    name: titles[i],
    values: rolling ? holds(x, years * 12).rates : chartMode === "资产" ? x.balance : x.loss,
  }))
  const choose = (key: string, side = 0) => {
    if (side === 0) change(key, key === b ? a : b)
    else change(key === a ? b : a, key)
  }
  const presets = ["all", "early", "live", "seen"]
  const compareList = [...new Set([...both, ...choices, ...list])]
  return (
    <>
      <div className="cy-controls">
        <div className="cy-pair">
          <Pick active={a} options={options} set={(k) => choose(k)} accent={0} label="主方案" />
          <button className="cy-swap" aria-label="交换两个方案" onClick={() => change(b, a)}>
            <ArrowLeftRight aria-hidden />
          </button>
          <Pick active={b} options={options} set={(k) => choose(k, 1)} accent={1} label="对照方案" />
        </div>
        <SpanPick d={d} span={span} set={select} events />
      </div>
      <div className="cy-sidegrid">
        <Panel className="cy-first">
          <header className="cy-split">
            <div>
              <h2>
                {chartMode === "回撤" ? "距离前高" : rolling ? years + " 年持有期年化" : "10 万元的变化"}
              </h2>
              <p>
                {range.first} 至 {range.last} · 月末{real ? " · 以期初购买力计" : " · 人民币"}
              </p>
            </div>
            <Switch label="金额口径" choices={bases} active={basis} set={value} />
          </header>
          <CompareStats pair={tracks} labels={titles} />
          <Plot
            times={chartTimes}
            lines={lines}
            title={(real ? "实际" : "名义") + (rolling ? years + " 年滚动年化" : chartMode)}
            format={chartMode === "资产" ? money : rate}
            zero={chartMode !== "资产"}
            exportName={"长周期_" + chartMode}
          />
          <div className="cy-split">
            <Switch
              label="曲线指标"
              choices={times.length <= 12 * years ? modes.slice(0, 2) : modes}
              active={chartMode}
              set={what}
            />
            <div className="cy-periods">
              {presets.map((k, i) => (
                <button key={k} aria-pressed={k === span} onClick={() => select(k)}>
                  {["全期", "2021 年前", "2014–20", "2021 起"][i]}
                </button>
              ))}
            </div>
          </div>
          <Note>
            {rolling ? "图中日期是持有满期的月份。" : "图中第一点是投入前的月末。"}
            按月恢复目标权重，未扣费。红利低波 2013 年 12 月发布，此前为回算。
            {real ? "实际购买力按中国 CPI 折算。" : ""}
          </Note>
        </Panel>
        <Holding pair={tracks} times={labels} labels={titles} years={years} set={set} real={real} />
      </div>
      <div className="cy-grid2">
        {both.map((k, i) => {
          const x = tracks[i],
            r = range.rows[k]
          return (
            <Panel
              key={k}
              className="cy-card"
              title={d.names[k]}
              sub={"最深月末回撤 " + rate(x.drawdown) + " · " + (real ? "实际购买力" : "名义金额")}
            >
              <Composition d={d} w={d.plans[k]} title={d.names[k]} />
              {x.drawdown < 0 ? (
                <p>
                  从 {labels[x.peak]} 的 {money(x.balance[x.peak])} 跌至 {labels[x.trough]} 的{" "}
                  {money(x.balance[x.trough])}，
                  {x.back < 0 ? "期末仍未回到前高。" : labels[x.back] + " 回到前高。"}
                </p>
              ) : (
                <p>所选月份没有发生月末回撤。</p>
              )}
              {!real && r.underwater > 0 && (
                <Note>
                  连续低于前高最长 {r.underwater} 个月{r.waitTo == null ? "，期末仍在持续" : ""}。
                  {r.waitFrom !== r.peak ? "最长等待和最大跌幅发生在不同时点。" : ""}
                </Note>
              )}
            </Panel>
          )
        })}
      </div>
      {times.length >= 12 && (
        <CoLoss
          dates={times}
          pair={tracks}
          titles={titles}
          ndx={returns("ndx")}
          gold={returns("gold")}
          cpi={real ? cpi : undefined}
          years={years}
          options={horizons.filter((x) => 12 * x <= times.length)}
          set={(n) => set(n as Horizon)}
        />
      )}
      <Decisions d={d} go={go} simple={simple} change={change} />
      <Panel
        title="同一段历史，不同配置"
        sub={range.first + " 至 " + range.last + " · 每行独立投入 10 万元，点击名称选为主方案"}
      >
        <Table
          label="历史配置对照"
          head={["方案", "期末金额", "累计", "年化", "实际年化", "月末回撤", "年化波动", "最差单月"]}
        >
          {(extra ? compareList : compareList.slice(0, 6)).map((k) => {
            const r = range.rows[k]
            return (
              <tr key={k} data-accent={k === a ? "a" : k === b ? "b" : undefined}>
                <th scope="row">
                  <RowButton
                    name={d.names[k]}
                    go={() => {
                      choose(k)
                      document
                        .querySelector(".cy-page:not([hidden]) .cy-controls")
                        ?.scrollIntoView({ block: "start" })
                    }}
                  />
                </th>
                <td>{money(r.final)}</td>
                <td>{rate(r.total)}</td>
                <td>
                  <b>{r.months >= 12 ? rate(r.cagr) : "—"}</b>
                </td>
                <td>{r.months >= 12 ? rate(r.real) : "—"}</td>
                <td>{rate(r.drawdown)}</td>
                <td>{r.months >= 12 ? rate(r.vol) : "—"}</td>
                <td>{rate(r.worst)}</td>
              </tr>
            )
          })}
        </Table>
        <div className="cy-split">
          <Note>表内为名义金额和收益，实际年化单独扣除通胀。少于一年省略年化项。</Note>
          {compareList.length > 6 && (
            <button className="cy-link" onClick={() => expand(!extra)}>
              {extra ? "收起列表" : "查看全部 " + list.length + " 个方案"}
            </button>
          )}
        </div>
      </Panel>
      {!simple && (
        <Panel title="资金和风险各占多少" sub="固定采用完整 251 个月 · 每项对组合方差与最大回撤的贡献">
          <div className="cy-grid2">
            {both.map((k) => (
              <div key={k}>
                <h3>{d.names[k]}</h3>
                <Table label={d.names[k] + "风险分解"} head={["资产", "权重", "方差贡献", "回撤贡献"]}>
                  {Object.entries(d.stats[k].decomposition)
                    .sort((x, y) => y[1].volatility - x[1].volatility)
                    .map(([code, x]) => (
                      <tr key={code}>
                        <th scope="row">{d.assets[code]}</th>
                        <td>{rate(x.weight, 1)}</td>
                        <Heat n={x.volatility} scale={100}>
                          {rate(x.volatility, 1)}
                        </Heat>
                        <td>{numPoints(x.drawdown)}</td>
                      </tr>
                    ))}
                </Table>
              </div>
            ))}
          </div>
          <Note>
            方差贡献按资产与组合的协方差分解，负值说明在该窗口抵消了一部分波动。回撤贡献按各组合自身的峰谷区间计算，单位为百分点。
          </Note>
        </Panel>
      )}
      <Panel title="换一个起点，结论还成立吗？" sub="固定对照 · 下表为名义年化，每段重新投入本金">
        <Table
          label="历史分段"
          head={["时间", "月份数", ...titles, "四等份 · 中美债各半"].slice(
            0,
            both.includes("equalMix") ? 4 : 5,
          )}
        >
          {["backfill", "live", "seen", "noBoom", "post"].map((k) => (
            <tr key={k}>
              <th scope="row">
                <RowButton
                  name={d.windows[k].first + " 至 " + d.windows[k].last}
                  go={() => {
                    select(k)
                    window.scrollTo(0, 0)
                  }}
                />
              </th>
              <td>{d.windows[k].months}</td>
              {[...new Set([...both, "equalMix"])].map((plan) => (
                <td key={plan}>{rate(d.windows[k].rows[plan].cagr)}</td>
              ))}
            </tr>
          ))}
        </Table>
        <div className="cy-split">
          <Note>2014–2020 年可避开发布前回算期和近年样本，但方案仍为事后选定。</Note>
          <button className="cy-link" onClick={() => go("更早历史")}>
            查看互联网泡沫期 <ArrowRight />
          </button>
        </div>
      </Panel>
    </>
  )
}
const numPoints = (n: number) => n.toFixed(2) + " 点"
