import { useState } from "react"
import { Calculator } from "lucide-react"
import { color, fmt, money } from "../core/format"
import { Button } from "../ui"
import { favorites, useColumns, withDates } from "./Columns"
import { tone } from "../markets/model"
import {
  colored,
  groups,
  labels,
  printed,
  switchingCost,
  type Column,
  type Ratings,
  type Security,
} from "./model"
import { studyable } from "./Selection"
import { estimate, type Preferences } from "./preferences"

function SwitchRows({
  items,
  baseline,
  prefs,
  day,
  asOf,
}: {
  items: Security[]
  baseline: Security
  prefs: Preferences
  day: string
  asOf: string
}) {
  const costs = items.map((x) =>
    switchingCost(
      baseline,
      x,
      Number(prefs.budget),
      Number(prefs.commission),
      Number(prefs.minimum),
      asOf,
      day,
    ),
  )
  return (
    <>
      {(
        [
          ["annual", "年费节省额"],
          ["fee", "买卖两笔佣金"],
          ["spread", "双边价差成本"],
          ["friction", "换仓成本合计"],
          ["firstYear", "首年净节省"],
        ] as const
      ).map(([key, label]) => (
        <tr key={key}>
          <th>{label}</th>
          {costs.map((c, i) => (
            <td key={i}>{items[i] === baseline ? "基准" : money(c?.[key])}</td>
          ))}
        </tr>
      ))}
      <tr className="sc-breakeven">
        <th>年费抵回成本</th>
        {costs.map((c, i) => (
          <td key={i}>
            {items[i] === baseline
              ? "基准"
              : !c
                ? "—"
                : c.months == null
                  ? "年费未降低"
                  : fmt(c.months, 1) + " 个月"}
          </td>
        ))}
      </tr>
      <tr>
        <th>参考溢价差</th>
        {costs.map((c, i) => (
          <td key={i}>
            {items[i] === baseline
              ? "基准"
              : c?.premiumDelta == null
                ? "—"
                : (c.premiumDelta > 0 ? "+" : "") + fmt(c.premiumDelta) + " 个百分点"}
          </td>
        ))}
      </tr>
    </>
  )
}

export function ComparisonTable({
  items,
  testOne,
  disabled,
  prefs,
  ratings,
  configure,
  day,
  asOf,
}: {
  items: Security[]
  testOne?: (r: Security) => void
  disabled: boolean
  prefs: Preferences
  ratings: Ratings
  configure: () => void
  day: string
  asOf: string
}) {
  const etf = items[0].kind === "etf"
  const [tab, pick] = useState(etf ? "预算与成本" : "估值与规模")
  const [baseline, setBaseline] = useState(0)
  const [different, filter] = useState(false)
  const [columns] = useColumns(etf ? "etf" : "stock")
  const custom = withDates(columns)
  const canSwitch = etf && items.length > 1 && items[0].peer && items.every((r) => r.peer === items[0].peer)
  const replacing = tab === "换仓成本"
  const base = groups[etf ? "etf" : "stock"]
  const fields: Column[] = replacing
    ? ["cost", "spread", "premium", "at"]
    : tab === "预算与成本"
      ? ["price", "at", "amount", "premium", "spread", "cost", "med20", "pair", "pairDay", "size", "sizeDay"]
      : tab === favorites
        ? custom
        : (base[tab] ?? [])
  const scenario = tab === "预算与成本",
    plans = items.map((x) => estimate(x, prefs))
  const hasBlocks = !etf && items.some((r) => r.blockVolume)
  const shown: Column[] =
    hasBlocks && tab === "交易信息"
      ? [...fields, "blockAmount", "blockVolume", "auctionAmount", "auctionVolume"]
      : fields
  const single = items.length === 1
  const comparable = !single && !replacing && !scenario
  const readable = shown.filter(
    (k) => k !== "trend" && (!scenario || items.some((r) => printed(r, k) !== "—")),
  )
  const displayed =
    comparable && different
      ? readable.filter((k) => new Set(items.map((r) => printed(r, k, ratings))).size > 1)
      : readable
  return (
    <div className="sc-metrics">
      <div className="sc-table-nav">
        <div className="m-nav">
          {[
            ...(etf ? ["预算与成本"] : []),
            ...(canSwitch ? ["换仓成本"] : []),
            ...Object.keys(base),
            favorites,
          ].map((t) => (
            <button key={t} onClick={() => pick(t)} aria-pressed={tab === t}>
              {t}
            </button>
          ))}
        </div>
        {comparable && (
          <label className="sc-diff">
            <input type="checkbox" checked={different} onChange={(e) => filter(e.target.checked)} />
            只看差异
          </label>
        )}
        {(scenario || replacing) && (
          <Button tone="link" onClick={configure}>
            <Calculator />
            {money(prefs.budget, "CNY", 0)} / 只
          </Button>
        )}
      </div>
      {replacing && (
        <div className="sc-reference sc-switching">
          <label>
            假设换出
            <select value={baseline} onChange={(e) => setBaseline(Number(e.target.value))}>
              {items.map((r, i) => (
                <option key={r.symbol} value={i}>
                  {r.name} · {r.symbol}
                </option>
              ))}
            </select>
          </label>
          <span>等市值测算，正值表示省钱。未读取持仓。</span>
        </div>
      )}
      <div className="sc-overflow" tabIndex={0} role="region" aria-label="逐项指标对照">
        <table className={"sc-matrix" + (single ? " single" : "")}>
          <thead>
            <tr>
              <th>指标</th>
              {items.map((r, i) => (
                <th key={r.symbol}>
                  <i style={{ background: color(i) }} />
                  {r.name}
                  <small>
                    {r.symbol} · {r.currency}
                  </small>
                  {testOne && studyable(r) && (
                    <button
                      className="sc-pick-one"
                      disabled={disabled}
                      onClick={() => testOne(r)}
                      aria-label={"单独回测 " + r.symbol}
                    >
                      单独回测
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {replacing && (
              <SwitchRows items={items} baseline={items[baseline]} prefs={prefs} day={day} asOf={asOf} />
            )}
            {scenario && plans.some(Boolean) && (
              <>
                <tr>
                  <th>试算买入份额</th>
                  {plans.map((p, i) => (
                    <td key={i}>{p ? fmt(p.shares, 0) : "—"}</td>
                  ))}
                </tr>
                {(
                  [
                    ["value", "买入市值"],
                    ["cash", "整手剩余现金"],
                    ["fee", "单笔佣金"],
                    ["annual", "年管理及托管费"],
                    ["spreadCost", "半边价差估算"],
                  ] as const
                )
                  .filter(([key]) => plans.some((p) => p?.[key] != null))
                  .map(([key, label]) => (
                    <tr key={key}>
                      <th>{label}</th>
                      {plans.map((p, i) => (
                        <td key={i}>{money(p?.[key])}</td>
                      ))}
                    </tr>
                  ))}
              </>
            )}
            {!displayed.length && (
              <tr>
                <td colSpan={items.length + 1} className="sc-equal">
                  这组指标的显示值相同。取消「只看差异」可查看全部。
                </td>
              </tr>
            )}
            {displayed.map((key) => (
              <tr key={key}>
                <th>{labels[key]}</th>
                {items.map((r) => (
                  <td
                    className={
                      colored.has(key) ? tone(r[key as Exclude<Column, "score" | "trend">] as number) : ""
                    }
                    key={r.symbol}
                  >
                    {printed(r, key, ratings)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {replacing && (
        <p className="sc-footnote">
          按固定市值、每笔佣金 {prefs.commission} bp（最低 {prefs.minimum}{" "}
          元）及买卖各半边价差估算一次换仓。每年节省金额按管理费和托管费差计算。首年净节省扣除一次换仓成本。参考溢价差为换入减换出，单列供核对。未计折溢价变化、冲击成本、税费和整手余款。行情超过
          4 天、不同日、缺价差或买不足一手时留空。
        </p>
      )}
      {scenario && (
        <p className="sc-footnote">
          按各只最新价、100 份一手，佣金 {prefs.commission} bp，最低 {prefs.minimum}{" "}
          元。半边价差按买卖中间价估算，未从余款扣减。年费已反映在净值中。
        </p>
      )}
      {tab === "收益风险" && (
        <p className="sc-footnote">回撤和年化波动取各自最近 250 个日收益，和上方所选区间分别计算。</p>
      )}
      {comparable && different && <p className="sc-footnote">按页面显示精度比较，空值与已有值视为不同。</p>}
      {(tab === "指数估值" || (tab === favorites && custom.includes("valueDay"))) && (
        <p className="sc-footnote">
          中证 PE 和股息率使用总股本，第二组使用计算用股本。不同来源口径有别。同一个跟踪指数共用一组估值。
        </p>
      )}
      {!etf && (
        <p className="sc-footnote">
          财务数据为报告期累计值，以人民币计价。
          {new Set(items.map((x) => x.period)).size > 1 && "报告期不同，请分别核对。"}
        </p>
      )}
    </div>
  )
}
