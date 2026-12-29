import { useState } from "react"
import { ArrowUpRight, Calculator, Download } from "lucide-react"
import { api, err } from "../core/http"
import { fmt, money } from "../core/format"
import type { Result, Study } from "../lab/model"
import { sign, tone } from "../markets/model"
import { encode, saveCsv } from "../csv"
import { Button, ErrorLine, Hint } from "../ui"
import type { Security } from "./model"
import type { InspectProps } from "./Detail"

interface Variation {
  symbol: string
  stats: Result["stats"]
  sessions: number
  missing: number
  trades: number
  study: Study
  fingerprints: Record<string, string>
}
interface Report {
  start: string
  end: string
  sample: number
  weight: string
  capital: string
  variants: Variation[]
  shortened: boolean
}
function exportTrial(r: Report, all: Map<string, Security>, baseline: number) {
  const key = r.variants[baseline]
  const lines = [
    encode([
      "候选",
      "名称",
      "固定标的",
      "对照",
      "模拟起点",
      "终点",
      "共同交易日",
      "初始金额",
      "候选仓位 %",
      "佣金 bp",
      "最低佣金",
      "滑点 bp",
      "调仓方式",
      "期末金额",
      "较对照差额",
      "收益 %",
      "最大回撤 %",
      "年化波动 %",
      "佣金与滑点",
      "模拟成交数",
      "缺失报价数",
      "日线指纹",
    ]),
  ]
  for (const x of r.variants) {
    const s = x.study
    lines.push(
      encode([
        x.symbol,
        all.get(x.symbol)?.name,
        s.parts[0].targets
          .slice(1)
          .map((t) => t.symbol)
          .join("/"),
        key.symbol,
        r.start,
        r.end,
        r.sample,
        r.capital,
        r.weight,
        s.fee_bps,
        s.min_fee,
        s.slippage_bps,
        s.parts[0].mode === "hold" ? "持有" : "月度等权",
        x.stats.ending,
        (Number(x.stats.ending) - Number(key.stats.ending)).toFixed(2),
        x.stats.return_pct,
        x.stats.max_drawdown,
        x.stats.volatility,
        x.stats.trade_cost,
        x.trades,
        x.missing,
        JSON.stringify(x.fingerprints),
      ]),
    )
  }
  saveCsv(lines, "QuantAgent-换标回测-" + r.end + ".csv")
}
export function Substitute({ p }: { p: InspectProps }) {
  const { all, items, basket, prefs } = p
  const fixed = basket.filter((s) => all.get(s)?.peer !== items[0].peer)
  const [include, toggle] = useState(!!fixed.length)
  const held = include ? fixed : []
  const [years, range] = useState(3),
    [slippage, slip] = useState("2")
  const [outlay, type] = useState(""),
    [base, choose] = useState(0)
  const [result, store] = useState<{ key: string; report: Report }>()
  const [error, fail] = useState(""),
    [busy, lock] = useState(false)
  const amount = ((Math.round(Number(prefs.budget) * 100) * (1 + held.length)) / 100).toFixed(2)
  const payload = {
    candidates: items.map((r) => r.symbol),
    fixed: held,
    years,
    capital: outlay || amount,
    fee_bps: prefs.commission,
    min_fee: prefs.minimum,
    slippage_bps: slippage,
  }
  const key = JSON.stringify([payload, p.reload])
  const report = result?.key === key ? result.report : undefined
  const baseline = report?.variants[base]
  const ready = !busy && !p.syncing && !p.busy
  const pending = [...payload.candidates, ...held].filter((s) => {
    const r = all.get(s)
    return (
      r &&
      (!r.end ||
        r.pendingChecks ||
        r.returnIssue ||
        r.skipped ||
        (r.traded && r.at && r.end < r.at.slice(0, 10) && r.at.slice(11, 16) >= "15:00"))
    )
  })
  const valid = (s: string, max: number) => /^\d+(\.\d{1,2})?$/.test(s) && Number(s) <= max
  const invalid =
    held.length > 11
      ? "请先把其余固定仓位减少到 11 只以内。"
      : held.some((s) => !all.has(s) || all.get(s)?.cash)
        ? "部分固定标的已移出名单或不支持回测。"
        : !valid(payload.capital, 1e10) || Number(payload.capital) <= 0
          ? "总资金需大于 0 且不超过 100 亿元。"
          : !valid(slippage, 100)
            ? "滑点应在 0 至 100 bp，可填两位小数。"
            : !valid(prefs.minimum, 1000)
              ? "回测最低佣金上限为 1,000 元，请调整策略偏好。"
              : ""
  async function run() {
    if (!ready || invalid) return
    lock(true)
    fail("")
    try {
      const next = await api<Report>("screen/substitute", payload)
      store({ key, report: next })
    } catch (e) {
      fail(err(e))
    } finally {
      lock(false)
    }
  }
  return (
    <section className="sc-swap">
      <div className="sc-swap-title">
        <h3>只替换一个仓位</h3>
        <Button tone="link" disabled={!ready} onClick={p.configure}>
          佣金 {prefs.commission} bp · 最低 {prefs.minimum} 元
        </Button>
      </div>
      <div className="sc-swap-rule">
        <div className="sc-switch">
          <button aria-pressed={!include} onClick={() => toggle(false)}>
            单只持有
          </button>
          <button aria-pressed={include} disabled={!fixed.length} onClick={() => toggle(true)}>
            月度等权 · {fixed.length + 1} 个仓位
          </button>
        </div>
        <p>
          {held.length
            ? "固定 " +
              held.map((s) => all.get(s)?.name || s).join("、") +
              "，其余一个仓位依次使用下方候选，同组基金自动从固定仓位中排除。"
            : fixed.length
              ? "每次只持有一只候选 ETF。"
              : "每次只持有一只候选 ETF。把其他跟踪标的先加入策略篮子，就可以固定这些仓位再逐只替换。"}
        </p>
      </div>
      <div className="sc-swap-form">
        <label>
          总资金（元）
          <input
            value={outlay}
            inputMode="decimal"
            placeholder={amount}
            maxLength={15}
            onChange={(e) => type(e.target.value)}
          />
        </label>
        <label>
          单边滑点（bp）
          <input value={slippage} inputMode="decimal" maxLength={6} onChange={(e) => slip(e.target.value)} />
        </label>
        <label>
          共同区间
          <select value={years} onChange={(e) => range(Number(e.target.value))}>
            {[1, 3, 5].map((n) => (
              <option key={n} value={n}>
                最长 {n} 年
              </option>
            ))}
          </select>
        </label>
        <label>
          对照标的
          <select value={base} onChange={(e) => choose(Number(e.target.value))}>
            {items.map((r, i) => (
              <option key={r.symbol} value={i}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <Button tone="solid" busy={busy} disabled={!ready || !!invalid} onClick={() => void run()}>
          <Calculator />
          运行换标回测
        </Button>
      </div>
      <ErrorLine error={invalid || error} />
      {!invalid && !p.syncing && (pending.length > 0 || error) && (
        <div className="sc-inline-error">
          <span>
            {pending.length
              ? pending.length + " 只候选或固定标的的历史需要核对，完成后可重新运行。"
              : "可联网更新候选和固定仓位的日线及权益记录。"}
          </span>
          <Button
            disabled={!ready}
            onClick={() => {
              const symbols = pending.length ? pending : [...payload.candidates, ...held]
              fail("")
              void p.sync("history", symbols)
            }}
          >
            核对相关历史
          </Button>
        </div>
      )}
      {report && baseline && (
        <>
          <div className="sc-swap-title">
            <b>
              {report.start} 至 {report.end} · {report.sample} 个共同交易日 · {money(report.capital)} · 候选占{" "}
              {report.weight}%
            </b>
            <Button tone="link" onClick={() => exportTrial(report, all, base)}>
              <Download />
              导出比较
            </Button>
          </div>
          {report.shortened && (
            <Hint kind="warn">受共同历史限制，实际区间短于 {years} 年。统计截至最后一个共同交易日。</Hint>
          )}
          <div className="sc-overflow" role="region" tabIndex={0} aria-label="换标回测结果">
            <table className="sc-matrix sc-interval">
              <thead>
                <tr>
                  <th>候选 ETF</th>
                  <th>期末资产</th>
                  <th>较对照差额</th>
                  <th>累计收益</th>
                  <th>最大回撤</th>
                  <th>年化波动</th>
                  <th>佣金及滑点</th>
                  <th>成交笔数</th>
                  <th>策略草稿</th>
                </tr>
              </thead>
              <tbody>
                {report.variants.map((x, i) => {
                  const d = Number(x.stats.ending) - Number(baseline.stats.ending)
                  return (
                    <tr key={x.symbol}>
                      <th>{all.get(x.symbol)?.name}</th>
                      <td>{money(x.stats.ending)}</td>
                      <td className={tone(d)}>{i === base ? "对照" : (d > 0 ? "+" : "") + money(d)}</td>
                      <td className={tone(x.stats.return_pct)}>{sign(x.stats.return_pct)}</td>
                      <td className={tone(x.stats.max_drawdown)}>{sign(x.stats.max_drawdown)}</td>
                      <td>{fmt(x.stats.volatility)}%</td>
                      <td>{money(x.stats.trade_cost)}</td>
                      <td>{x.trades}</td>
                      <td>
                        <Button
                          tone="link"
                          disabled={!ready}
                          onClick={() => p.deep([x.symbol, ...held], "lab", x.study)}
                        >
                          打开
                          <ArrowUpRight />
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {report.variants.some((x) => x.missing > 0) && (
            <Hint kind="warn">
              部分仓位在区间内有停牌或缺失报价。模拟沿用最近收盘价估值，等待有共同报价后再调整持仓。
            </Hint>
          )}
        </>
      )}
      <p className="sc-footnote">
        逐个候选复用策略工作台的回测规则，按共同起止日、开盘价和 100
        份整手模拟，计入分红、折算、佣金与滑点。金额以人民币计，使用本机已核验日线。历史表现不代表未来。打开草稿前可以再次核对参数。
      </p>
    </section>
  )
}
