import { useCallback, useEffect, useState } from "react"
import { ArrowRight, FlaskConical, LoaderCircle, SlidersHorizontal } from "lucide-react"
import { api } from "../core/http"
import { color, fmt, money, pct } from "../core/format"
import type { Decimal } from "../data"
import { initial } from "../lab/model"
import { Button, Modal, useAction, useDesk } from "../ui"
import { PracticeCurve, type Moment } from "./PracticeCurve"

const schedules = { monthly: "每月", quarterly: "每季度", hold: "买入持有" }

interface Config {
  capital: number
  weights: number[]
  frequency: keyof typeof schedules
}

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

function PracticeEditor({
  result,
  cancel,
  apply,
  busy,
  error,
}: {
  result: Result
  cancel: () => void
  apply: (config: Config) => void
  busy: boolean
  error: string
}) {
  const [capital, invest] = useState(String(result.config.capital))
  const [weights, allocate] = useState(result.config.weights.map(String))
  const total = weights.reduce((a, b) => a + Number(b), 0)
  const valid = total === 100 && weights.every((w) => /^\d{1,3}$/.test(w))
  return (
    <Modal
      title="调整模拟配置"
      onDismiss={cancel}
      subtitle="只在当前页面试算。合成行情不会写入你的账本或行情库。"
    >
      <form
        className="practice-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (valid) apply({ ...result.config, capital: Number(capital), weights: weights.map(Number) })
        }}
      >
        <label>
          模拟本金（元）
          <input
            type="number"
            min={10000}
            max={100000000}
            required
            step={1}
            value={capital}
            onChange={(e) => invest(e.target.value)}
          />
        </label>
        <div>
          <strong>目标权重</strong>
          <Button tone="link" onClick={() => allocate(weights.map(() => "25"))}>
            恢复等权
          </Button>
        </div>
        {result.positions.map((item, i) => (
          <label key={item.symbol}>
            <i style={{ background: color(i) }} />
            <span>
              {item.name}
              <small>{item.symbol}</small>
            </span>
            <input
              type="number"
              aria-label={item.name + "模拟权重"}
              value={weights[i]}
              min="0"
              max="100"
              step="1"
              required
              onChange={(e) => allocate(weights.with(i, e.target.value))}
            />
            %
          </label>
        ))}
        <p role="status" className={valid ? "" : "warning-text"}>
          {valid
            ? "合计 100% · 按 100 份整手买入，余款保留为现金。"
            : "当前合计 " + fmt(total, 2, 0) + "%，请输入合计 100% 的整数权重。"}
        </p>
        <p>佣金万分之二，每笔最低 5 元。另计单边万分之二滑点。</p>
        {error && <p role="alert">{error}</p>}
        <footer className="modal-footer">
          <Button onClick={cancel}>取消</Button>
          <Button busy={busy} tone="solid" type="submit" disabled={!valid}>
            重新试算
          </Button>
        </footer>
      </form>
    </Modal>
  )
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
  const { data, navigate, open } = useDesk()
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
        {positions.map(({ name, symbol }, i) => (
          <span key={symbol}>
            <i style={{ background: color(i) }} />
            {name} {config.weights[i]}%
          </span>
        ))}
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
        <small>
          模拟 24 个月，计入佣金和滑点。
          <br />
          仅供熟悉操作，不代表历史表现。
        </small>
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
      {editing && (
        <PracticeEditor result={result} apply={replay} busy={busy} cancel={() => edit(false)} error={error} />
      )}
    </section>
  )
}
