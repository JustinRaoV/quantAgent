import { useState } from "react"
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  HelpCircle,
  SlidersHorizontal,
  TrendingUp,
  TriangleAlert,
} from "lucide-react"
import { fmt, money } from "../data"
import { Button, Modal } from "../ui"
import {
  measureKeys,
  measures,
  priorities,
  trial,
  eligibility,
  printed,
  premiumRisk,
  type Ratings,
  type Priority,
  type Security,
} from "./model"

export interface Preferences {
  budget: string
  commission: string
  minimum: string
  warning: string
  priority: Priority
  weights: number[]
}
export const defaults = (): Preferences => ({
  budget: "25000",
  commission: "2",
  minimum: "5",
  warning: "3",
  priority: "月度调仓",
  weights: [...priorities.月度调仓],
})
export function readPrefs(): Preferences {
  try {
    const x = { ...defaults(), ...JSON.parse(localStorage.getItem("qa-screener-preferences") || "null") }
    if (
      x &&
      Object.hasOwn(priorities, x.priority) &&
      Array.isArray(x.weights) &&
      x.weights.length === 4 &&
      x.weights.every((n: unknown) => Number.isInteger(n) && Number(n) >= 0 && Number(n) <= 100) &&
      x.weights.some(Boolean) &&
      validPrefs(x)
    )
      return x
  } catch {
    /* default to the user's four-way research budget */
  }
  return defaults()
}
export function validPrefs(p: Preferences) {
  return (
    [p.budget, p.commission, p.minimum, p.warning].every(
      (s) => typeof s === "string" && /^\d+(\.\d{1,2})?$/.test(s),
    ) &&
    Number(p.warning) <= 100 &&
    Number(p.budget) >= 1 &&
    Number(p.budget) <= 1e9 &&
    Number(p.commission) <= 100 &&
    Number(p.minimum) <= 1000
  )
}
export function estimate(r: Security, p: Preferences) {
  return validPrefs(p) ? trial(r, Number(p.budget), Number(p.commission), Number(p.minimum)) : null
}
export function Assumptions({
  prefs,
  apply,
  dismiss,
}: {
  prefs: Preferences
  apply: (p: Preferences) => void
  dismiss: () => void
}) {
  const [draft, edit] = useState(prefs)
  const weights = draft.weights
  const sum = weights.reduce((a, b) => a + b, 0)
  return (
    <Modal title="策略偏好与试算" onDismiss={dismiss} subtitle="只影响本地筛选和比较，不会改动月度计划。">
      <div className="sc-assume">
        <h3>单标的预算</h3>
        <div className="sc-capital">
          {(
            [
              ["budget", "金额（元）"],
              ["commission", "佣金（bp）"],
              ["minimum", "最低佣金（元）"],
              ["warning", "溢价提醒（%）"],
            ] as const
          ).map(([key, title]) => (
            <label key={key}>
              {title}
              <input
                inputMode="decimal"
                aria-label={title}
                value={draft[key]}
                maxLength={13}
                onChange={(e) => edit({ ...draft, [key]: e.target.value })}
              />
            </label>
          ))}
        </div>
        {!validPrefs(draft) && (
          <p role="alert">
            金额 1 元到 10 亿元，佣金 0 到 100 bp，最低佣金 0 到 1,000 元，溢价提醒 0 到 100%，可填两位小数。
          </p>
        )}
        <p>
          参考溢价高于提醒值时标注风险。默认 3%
          仅为展示设置，可自行调整。这里不会自动过滤、下单或创建监控任务。
        </p>
        <p>
          按 100
          份一手向下取整，佣金按一笔买入估算。年费只计管理费和托管费，按期初买入市值估算，已体现在日常净值中。
        </p>
        <h3>同指数匹配权重</h3>
        <div className="sc-switch">
          {(Object.keys(priorities) as Priority[]).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={weights.join() === priorities[k].join()}
              onClick={() => edit({ ...draft, priority: k, weights: [...priorities[k]] })}
            >
              {k}
            </button>
          ))}
        </div>
        {measureKeys.map((k, i) => (
          <label className="sc-weight" key={k}>
            {measures[k]}
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={weights[i]}
              aria-label={measures[k] + "权重"}
              onChange={(e) =>
                edit({ ...draft, weights: weights.map((v, j) => (j === i ? Number(e.target.value) : v)) })
              }
            />
            <output>{sum ? fmt((weights[i] * 100) / sum, 1, 0) : 0}%</output>
          </label>
        ))}
        <p>
          同一基准、相同管理方式的完整样本按指标打分，最佳 100，最末
          0，并列取平均。加权平均分不随二次筛选变动。权重自动归一化。
        </p>
        <p>
          近 20 日估算成交额中位数越高越好。买卖价差、管理与托管合计费率、最近 20
          个配对日的绝对折溢价中位数越低越好。成交额用每日收盘价乘成交量估算。参考溢价另设筛选上限。
        </p>
        <p>
          缺少任一指标、无成交、日线与全市场快照日期不同、行情或净值滞后超过 4
          个自然日时不评分。分数只反映相对条件，不预测收益。
        </p>
        <div className="sc-actions">
          <Button tone="link" onClick={() => edit(defaults())}>
            恢复默认
          </Button>
          <Button
            tone="solid"
            disabled={!validPrefs(draft) || !sum}
            onClick={() => {
              apply(draft)
              dismiss()
            }}
          >
            应用偏好
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export function PremiumWarning({
  items,
  prefs,
  asOf,
  day,
  configure,
  limit,
}: {
  items: Security[]
  prefs: Preferences
  asOf: string
  day: string
  configure: () => void
  limit?: () => void
}) {
  const risk = premiumRisk(items, Number(prefs.warning), Number(prefs.budget), asOf, day)
  if (!risk) return null
  return (
    <div className="sc-risk">
      <TriangleAlert aria-hidden="true" />
      <div>
        <b>
          {risk.count === items.length
            ? items.length > 1
              ? items.length + " 只 ETF 的参考溢价均超过提醒值"
              : "参考溢价超过提醒值"
            : risk.count + " 只 ETF 的参考溢价超过提醒值"}{" "}
          · {fmt(risk.min)}%{risk.max !== risk.min ? " 至 " + fmt(risk.max) + "%" : ""}
        </b>
        <button type="button" onClick={configure}>
          提醒值 {prefs.warning}%
        </button>
        {limit && risk.below > 0 && (
          <button type="button" onClick={limit}>
            只看未超过提醒值的 {risk.below} 只
          </button>
        )}
        <p>
          按 {asOf} 快照、每只 {money(prefs.budget, "CNY", 0)} 估算，若净值不变、溢价归零，市值将减少{" "}
          {money(risk.low)}
          {risk.high !== risk.low ? " 至 " + money(risk.high) : ""}。参考净值可能滞后，请核对公告。
        </p>
      </div>
    </div>
  )
}

export function MatchSummary({
  peers,
  filtered,
  ratings,
  prefs,
  apply,
  configure,
  open,
  compare,
  day,
  asOf,
  limit,
}: {
  peers: Security[]
  filtered: Security[]
  ratings: Ratings
  prefs: Preferences
  apply: (p: Preferences) => void
  configure: () => void
  open: (s: string) => void
  compare: (symbols: string[]) => void
  day: string
  asOf: string
  limit: () => void
}) {
  const [expanded, expand] = useState(false)
  const first = peers[0]
  const picks = filtered
    .filter((r) => ratings.has(r.symbol))
    .sort((a, b) => ratings.get(b.symbol)!.score - ratings.get(a.symbol)!.score)
    .slice(0, 3)
  const ready = peers.filter((r) => !eligibility(r, asOf, day))
  const rates = ready.map((r) => r.cost!)
  const width = rates.length ? Math.max(...rates) - Math.min(...rates) : 0
  const annual = (Number(prefs.budget) * width) / 100
  const total = prefs.weights.reduce((a, b) => a + b, 0)
  const custom = priorities[prefs.priority].join() !== prefs.weights.join()
  return (
    <section className="sc-match card" aria-label="同指数策略匹配">
      <PremiumWarning
        items={filtered}
        prefs={prefs}
        asOf={asOf}
        day={day}
        configure={configure}
        limit={limit}
      />
      <div className="match-summary">
        <button className="match-expand" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          <ChevronDown />
          <b>{first.tracker || first.indexCode}</b>
          <span>
            {custom ? "自定义" : prefs.priority} · {ratings.size} 只参与评分
          </span>
        </button>
        {annual > 0.009 && <span>每年费用最多相差 {money(annual)}</span>}
        {picks.length > 1 ? (
          <Button tone="link" onClick={() => compare(picks.map((r) => r.symbol))}>
            比较前 {picks.length} 只<ArrowUpRight />
          </Button>
        ) : (
          <small>{ready.length < 2 ? "可比数据不足两只" : "符合条件的标的不足两只"}</small>
        )}
      </div>
      {expanded && (
        <>
          <div className="sc-method">
            <div className="sc-match-title">
              <h2>{first.tracker || first.indexCode}</h2>
              <span>
                {first.indexCode} · {first.style}
              </span>
              <button aria-label="匹配规则" title="匹配规则" onClick={configure}>
                <HelpCircle />
              </button>
            </div>
            <div className="sc-switch">
              {(Object.keys(priorities) as Priority[]).map((k) => (
                <button
                  key={k}
                  aria-pressed={!custom && prefs.priority === k}
                  onClick={() => apply({ ...prefs, priority: k, weights: [...priorities[k]] })}
                >
                  {k}
                </button>
              ))}
              {custom && (
                <button aria-pressed="true" onClick={configure}>
                  自定义
                </button>
              )}
            </div>
            <div className="sc-rule-note">
              {peers.length} 只同组 · {ratings.size} 只参与评分
              <button type="button" onClick={configure}>
                <SlidersHorizontal />
                {money(prefs.budget, "CNY", 0)} 试算
              </button>
            </div>
          </div>
          <div className="sc-shortlist">
            <div className="sc-match-title">
              <h3>当前条件下的匹配度</h3>
              <span>同组相对分</span>
            </div>
            {picks.map((r, i) => {
              const rating = ratings.get(r.symbol)!
              return (
                <button key={r.symbol} className="sc-match-row" onClick={() => open(r.symbol)}>
                  <span>{i + 1}</span>
                  <b>{r.name}</b>
                  <span className="sc-rating" aria-label="指标得分贡献">
                    {rating.parts.map((v, j) => (
                      <i
                        key={j}
                        title={measures[measureKeys[j]] + " " + fmt(v, 1) + " 分"}
                        style={{ width: (v * prefs.weights[j]) / total + "%" }}
                      />
                    ))}
                  </span>
                  <strong>{fmt(rating.score, 1)}</strong>
                </button>
              )
            })}
            {!picks.length ? (
              <p>
                <TrendingUp />
                {ready.length < 2
                  ? "完整数据不足两只，暂不评分。可在下表核对缺失指标。"
                  : "当前筛选结果没有可评分的标的。"}
              </p>
            ) : (
              <div className="sc-score-key">
                {measureKeys.map((key, j) => (
                  <span key={key}>
                    <i />
                    {measures[key]} {fmt((prefs.weights[j] * 100) / total, 0)}%
                  </span>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  )
}

export function ScoreBreakdown({
  r,
  ratings,
  prefs,
  day,
  asOf,
}: {
  r: Security
  ratings: Ratings
  prefs: Preferences
  day: string
  asOf: string
}) {
  const v = ratings.get(r.symbol)
  if (!v) return <span>{eligibility(r, asOf, day) || "同组完整样本不足"}</span>
  const sum = prefs.weights.reduce((a, b) => a + b, 0)
  return (
    <div className="sc-score-info">
      <b>
        <Check />
        匹配分 {fmt(v.score, 1)}
      </b>
      {measureKeys.map((k, i) => (
        <div key={k}>
          <span>{measures[k]}</span>
          <span>
            {printed(r, k)} · {fmt(v.parts[i], 1)} 分 × {fmt((100 * prefs.weights[i]) / sum, 0)}%
          </span>
          <strong>{fmt((v.parts[i] * prefs.weights[i]) / sum, 1)} 分</strong>
        </div>
      ))}
    </div>
  )
}
