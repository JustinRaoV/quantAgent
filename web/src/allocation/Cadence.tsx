import { useMemo } from "react"
import {
  ArrowRight,
  Check,
  ChevronDown,
  Database,
  FlaskConical,
  LoaderCircle,
  RefreshCw,
  SlidersHorizontal,
} from "lucide-react"
import { PerformanceChart } from "../charts/Performance"
import { fmt, money, pct, signed } from "../core/format"
import { describeFailures } from "../lab/history"
import { Button, ErrorLine, External, useDesk } from "../ui"
import {
  allocationSummary,
  participants,
  colors,
  difference,
  paths,
  type CadenceLaunch,
  type CadenceStudy,
  type Frequency,
  type Outcome,
} from "./cadenceData"
import { useCadence } from "./useCadence"
import { BudgetEditor } from "./BudgetEditor"
import "./cadence.css"

function Sources({ report }: { report: CadenceStudy }) {
  return (
    <details className="cadence-sources">
      <summary>
        计算口径与数据来源 <ChevronDown aria-hidden />
      </summary>
      <p>
        三个方案各用 {money(report.capital, "CNY", 0)} 独立建仓，{allocationSummary(report)}
        。首笔成交后，买入持有不主动调仓，其余方案每月或每季度重新分配。信号基于交易前的收盘价，按 100
        份整手模拟，未用现金保留。
      </p>
      <p>
        佣金万分之二，每笔最低 5 元，另计单边万分之二滑点。期末金额已扣除模拟交易成本。人民币国债 ETF
        与美元国债的风险不同，场内黄金 ETF 也不同于银行积存金。
      </p>
      {report.synthetic ? (
        <>
          <p>此处为固定规则生成的 24 个月合成行情，不代表真实市场。不会写入账本、交易计划或行情库。</p>
          <p>
            历史对照采用{" "}
            {participants(report)
              .map((a) => a.name + " " + a.symbol)
              .join("、")}
            。
          </p>
        </>
      ) : (
        <>
          <p>
            区间采用所选 ETF
            共同覆盖的首尾交易日，建仓前各保留至少一个收盘价。缺报日不模拟成交。分红与折算按下载的权益事件处理。样本由今天选中的基金构成，包含事后选样风险。
          </p>
          <ul>
            {report.sources.map((s) => (
              <li key={s.symbol}>
                <span>
                  <b>{s.name}</b> {s.symbol}
                </span>
                <span>
                  {s.start} 至 {s.end} · 计算区间缺报 {s.missing ?? 0} 日
                </span>
                <span>获取于 {s.fetched.slice(0, 10)}</span>
                <span>
                  <External href={s.quotes_url}>日线</External>{" "}
                  <External href={s.events_url}>权益事件</External>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}
    </details>
  )
}

function Results({
  report,
  selected,
  select,
  ordinary,
}: {
  report: CadenceStudy
  selected: Frequency
  select: (key: Frequency) => void
  ordinary: boolean
}) {
  const { navigate, open } = useDesk()
  const lines = useMemo(() => paths(report, selected), [report, selected])
  const active = report.rows.find((r) => r.key === selected)!
  const unfunded = report.assets.filter((asset) => active.unfunded.includes(asset.symbol))
  const control = report.rows.find((r) => r.key === (selected === "hold" ? "monthly" : "hold"))!
  const constraints = Object.entries(active.constraints)
  function edit(study: NonNullable<Outcome["study"]>) {
    navigate("策略工作台")
    open({
      name: "revisit",
      fromMarket: true,
      direct: true,
      experiment: {
        study,
        fingerprints: Object.fromEntries(report.sources.map((s) => [s.symbol, s.fingerprint])),
      },
    })
  }
  return (
    <div className="cadence-columns">
      <div className="cadence-figure">
        <PerformanceChart lines={lines} capital={report.capital} simple synthetic={report.synthetic} />
      </div>
      <div className="cadence-results">
        <div className="cadence-options" role="group" aria-label="选择调仓方式查看差异">
          <div aria-hidden="true">
            <span>调仓方式</span>
            <span>期末资产</span>
            <span>最大回撤</span>
          </div>
          {report.rows.map((row) => (
            <button
              type="button"
              key={row.key}
              aria-pressed={selected === row.key}
              onClick={() => select(row.key)}
            >
              <span>
                <i style={{ background: colors[row.key] }} />
                {row.name}
                {row.count === 0 && <small className="warning-text">未成交</small>}
                {selected === row.key && <Check aria-hidden />}
              </span>
              <span>
                <b>{money(row.ending, "CNY", 0)}</b>
                <small>{signed(row.gain)}%</small>
              </span>
              <span>{pct(row.drawdown)}</span>
            </button>
          ))}
        </div>
        <div className="cadence-detail" aria-live="polite">
          <p>{difference(active, control)}</p>
          <dl>
            <div>
              <dt>模拟成交</dt>
              <dd>{fmt(active.count, 0)} 笔</dd>
            </div>
            <div>
              <dt>交易成本</dt>
              <dd>{money(active.cost)}</dd>
            </div>
            <div>
              <dt>建仓余款</dt>
              <dd>{money(active.opening_cash)}</dd>
            </div>
          </dl>
          {unfunded.length > 0 && (
            <div className="warning-text">
              {active.count === 0
                ? "全程未成交，结果仅反映现金，不代表持有这些 ETF 的表现。"
                : unfunded.length === participants(report).length
                  ? "首日未成交，首次实际持仓晚于起始日。"
                  : unfunded.map((asset) => asset.name).join("、") + " 首日未建仓，实际持仓与目标配置不同。"}
            </div>
          )}
          {constraints.length > 0 && (
            <details key={active.key}>
              <summary>
                查看 {Object.values(active.constraints).reduce((a, b) => a + b, 0)} 次未执行原因{" "}
                <ChevronDown aria-hidden />
              </summary>
              {constraints.map(([why, count]) => (
                <div className="row spread" key={why}>
                  <span>{why}</span>
                  <span>{count} 次</span>
                </div>
              ))}
            </details>
          )}
        </div>
        {!ordinary && active.study && (
          <Button tone="link" onClick={() => edit(active.study!)}>
            查看{active.name}明细 <ArrowRight aria-hidden />
          </Button>
        )}
      </div>
    </div>
  )
}

export function Cadence({
  visible = true,
  ordinary = false,
  professional,
  launch,
}: {
  visible?: boolean
  launch?: CadenceLaunch
  ordinary?: boolean
  professional?: () => void
}) {
  const {
    report,
    selected,
    select,
    problem,
    pending,
    sync,
    failed,
    busy,
    error,
    preview,
    refresh,
    adjust,
    editing,
    edit,
    today,
    reset,
    sample,
    period,
  } = useCadence(visible, ordinary, launch)
  if (!report)
    return (
      <div className="card cadence-pending">
        {problem ? (
          <>
            <ErrorLine error={problem} />
            <Button onClick={reset}>重新读取</Button>
            {!preview && <Button onClick={sample}>改看合成练习</Button>}
          </>
        ) : (
          <>
            <LoaderCircle className="spin" aria-hidden />
            正在核对本机 ETF 行情…
          </>
        )}
      </div>
    )
  const count = participants(report).length
  const missing = report.sources.filter((s) => s.missing)
  const synthetic = report.synthetic
  const older = !synthetic && Date.parse(today) - Date.parse(report.dates.at(-1)!) > 7 * 86_400_000
  const unrefreshed = failed.length > 0
  const locked = busy || pending
  return (
    <section aria-label="四资产调仓对比" aria-busy={locked} className="cadence card">
      <header>
        <div>
          <div className={"cadence-source" + (synthetic || older || unrefreshed ? " sample" : "")}>
            {synthetic ? <FlaskConical aria-hidden /> : <Database aria-hidden />}
            {synthetic
              ? "合成练习 · 非真实行情"
              : "本机历史 · " + report.dates[0] + " 至 " + report.dates.at(-1)}
          </div>
          <h2>投入 {money(report.capital, "CNY", 0)}，多久调一次仓？</h2>
          <p>{allocationSummary(report)}，以人民币计价。</p>
        </div>
        <div className="cadence-controls">
          {!ordinary && (
            <Button tone="link" disabled={locked} onClick={() => edit(true)}>
              <SlidersHorizontal aria-hidden />
              调整配置
            </Button>
          )}
          {!synthetic && report.spans.length > 0 && (
            <div className="segments" role="group" aria-label="对比历史区间">
              {[...report.spans, 0].map((years) => (
                <button
                  key={years}
                  type="button"
                  aria-pressed={report.years === years}
                  disabled={locked}
                  onClick={() => period(years)}
                >
                  {years ? "近" + years + "年" : "全部"}
                </button>
              ))}
            </div>
          )}
          {!preview && !ordinary && (
            <Button
              tone={synthetic ? "solid" : "soft"}
              disabled={locked}
              busy={busy}
              onClick={() => refresh()}
            >
              {!busy && <RefreshCw aria-hidden />}
              {busy
                ? sync
                : synthetic
                  ? report.missing.length > 0 && report.missing.length < count
                    ? "补齐 " + report.missing.length + " 只 ETF 行情"
                    : count === 4
                      ? "获取四只 ETF 行情并对比"
                      : "获取 " + count + " 只 ETF 行情并对比"
                  : "更新行情"}
            </Button>
          )}
          {synthetic && !preview && ordinary && professional && (
            <Button onClick={professional}>
              在专业模式获取行情 <ArrowRight aria-hidden />
            </Button>
          )}
        </div>
      </header>
      {(problem || error) && (
        <div className="cadence-error">
          <ErrorLine error={(problem || error) + " 仍展示上次结果。"} />
          <Button tone="link" onClick={reset}>
            重新读取本机资料
          </Button>
        </div>
      )}
      {unrefreshed && (
        <div className="cadence-error">
          <ErrorLine
            error={
              describeFailures(failed) +
              (synthetic ? "。未备齐，仍显示合成练习。" : "。更新不完整，请核对下方数据来源。")
            }
          />
          <Button tone="link" disabled={locked} onClick={() => refresh(true)}>
            仅重试失败的 {failed.length} 只
          </Button>
        </div>
      )}
      {pending && <span role="status">正在复算…</span>}
      {older && (
        <p className="warning-text">
          共同覆盖的最后一个交易日距今已超过 7 天。
          {ordinary ? "可在专业模式更新。" : "可更新行情后重新对比。"}
        </p>
      )}
      {!!missing.length && (
        <p className="warning-text">
          {missing.map((s) => s.symbol + " 缺报 " + s.missing + " 日").join("、")}
          。缺报日沿用前价估值，不能成交。
        </p>
      )}
      <Results report={report} selected={selected} select={select} ordinary={ordinary} />
      <footer>
        <div>
          {synthetic ? (
            <p>
              练习结果不计入账户。
              {preview
                ? "开发预览不会下载真实行情。"
                : report.missing.length
                  ? "本机已备 " +
                    (count - report.missing.length) +
                    "/" +
                    count +
                    " 只 ETF，备齐后可看历史模拟。"
                  : "与真实行情分开计算。"}
            </p>
          ) : (
            <p>模拟已计入佣金、滑点与整手限制。历史表现不保证未来收益。</p>
          )}
          {!ordinary && synthetic && !preview && (
            <small>点获取后仅按证券代码查询公开行情与权益事件。不会下单。</small>
          )}
        </div>
        <Sources report={report} />
      </footer>
      {editing && (
        <BudgetEditor
          config={report}
          assets={report.assets}
          apply={adjust}
          cancel={() => edit(false)}
          busy={busy}
          error={error}
        />
      )}
    </section>
  )
}
