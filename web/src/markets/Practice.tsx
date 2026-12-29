import { useCallback, useEffect, useState } from "react"
import { ArrowRight, FlaskConical, LoaderCircle, SlidersHorizontal } from "lucide-react"
import { api } from "../core/http"
import { color, money, pct } from "../core/format"
import type { Decimal } from "../data"
import { initial } from "../lab/model"
import { Button, useAction, useDesk } from "../ui"
import type { Example as Config } from "../allocation/cadenceData"
import { BudgetEditor } from "../allocation/BudgetEditor"
import { PracticeCurve, type Moment } from "./PracticeCurve"

const schedules = { monthly: "每月", quarterly: "每季度", hold: "买入持有" }

interface Result {
  synthetic: true
  config: Config
  ending: Decimal
  max_drawdown: number
  trade_cost: Decimal
  trade_count: number
  opening_cash: Decimal
  positions: { name: string; symbol: string; shares: number; value: Decimal }[]
  curve: Moment[]
}

// Copy parameters only. The real study must pass the normal history checks.
function draftFor(result: Result, today: string) {
  const { capital, weights, frequency } = result.config
  const study = initial(today, false, frequency === "hold" ? "hold" : "rebalance")
  const rule = study.parts[0]
  rule.frequency = frequency === "quarterly" ? "quarterly" : "monthly"
  rule.targets = result.positions.flatMap(({ symbol }, i) =>
    weights[i] ? [{ symbol, weight: weights[i] }] : [],
  )
  rule.name = "自选资产配置"
  return { ...study, name: rule.name, capital, benchmark: null }
}

export function Practice() {
  const { data, navigate, open, compareFrequencies } = useDesk()
  const { busy, error, run } = useAction()
  const [result, display] = useState<Result>()
  const [editing, edit] = useState(false)
  const replay = useCallback(
    (config?: Config) => {
      void run(async () => {
        const next = await api<Result>("practice", config)
        display(next)
        edit(false)
      })
    },
    [run],
  )
  useEffect(() => {
    replay()
  }, [replay])
  if (!result)
    return (
      <div className="practice pending">
        {error ? (
          <>
            <p role="alert">{error}</p>
            <Button onClick={() => replay()}>重试离线练习</Button>
          </>
        ) : (
          <LoaderCircle aria-label="正在本机试算" className="spin" />
        )}
      </div>
    )
  const { config, positions } = result
  const missing = positions.filter((p, i) => config.weights[i] && !p.shares)
  return (
    <section className="practice" aria-label="离线练习" aria-busy={busy}>
      <div className="practice-head">
        <span>
          <FlaskConical aria-hidden="true" />
          离线练习 · 合成行情
        </span>
        <select
          aria-label="模拟调仓周期"
          disabled={busy}
          value={config.frequency}
          onChange={(e) => replay({ ...config, frequency: e.target.value as Config["frequency"] })}
        >
          {Object.entries(schedules).map(([value, text]) => (
            <option value={value} key={value}>
              {text}
              {value !== "hold" && "调仓"}
            </option>
          ))}
        </select>
      </div>
      <div className="practice-title">
        <h3>模拟投入 {money(config.capital, "CNY", 0)}</h3>
        <Button tone="link" disabled={busy} onClick={() => edit(true)}>
          <SlidersHorizontal aria-hidden="true" />
          调整配置
        </Button>
      </div>
      <div className="practice-weights">
        {positions.map(
          ({ name, symbol }, i) =>
            config.weights[i] > 0 && (
              <span key={symbol}>
                <i style={{ background: color(i) }} />
                {name} {config.weights[i]}%
              </span>
            ),
        )}
      </div>
      <PracticeCurve curve={result.curve} />
      <dl className="practice-stats" aria-live="polite">
        <div>
          <dt>模拟期末资产</dt>
          <dd>{money(result.ending)}</dd>
        </div>
        <div>
          <dt>最大回撤</dt>
          <dd>{pct(result.max_drawdown)}</dd>
        </div>
        <div>
          <dt>{result.trade_count} 笔交易成本</dt>
          <dd>{money(result.trade_cost)}</dd>
        </div>
      </dl>
      {missing.length > 0 && (
        <p role="status" className="warning-text">
          {missing.map((item) => item.name).join("、")} 未建仓，资金不足一手或未满足交易条件。初始余款{" "}
          {money(result.opening_cash)}。
        </p>
      )}
      {error && !editing && <p role="alert">{error}</p>}
      <div className="practice-footer">
        <small>24 个月合成行情，已计入佣金和滑点。</small>
        <div className="actions">
          <Button
            tone="link"
            disabled={busy}
            onClick={() => compareFrequencies(config)}
            title="按当前资金和权重比较三种方式。优先使用本机历史，资料不足时显示合成练习。"
          >
            对比调仓方式
          </Button>
          <Button
            tone="soft"
            disabled={busy}
            onClick={() => {
              navigate("策略工作台")
              open({
                name: "revisit",
                fromMarket: true,
                experiment: { study: draftFor(result, data.today), fingerprints: {} },
              })
            }}
          >
            带入策略工作台
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      </div>
      {editing && (
        <BudgetEditor
          config={config}
          assets={positions}
          apply={(budget) => replay({ ...budget, frequency: config.frequency })}
          busy={busy}
          cancel={() => edit(false)}
          error={error}
        />
      )}
    </section>
  )
}
