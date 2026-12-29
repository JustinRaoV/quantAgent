import { Fragment, useState } from "react"
import {
  ArrowRight,
  BookPlus,
  ChartNoAxesCombined,
  ChevronLeft,
  ChevronRight,
  Download,
  FileDown,
  Layers,
  ShieldCheck,
  Sparkles,
} from "lucide-react"
import { color, fmt, money, number, pct, signed, time } from "../core/format"
import { Button, Empty, ErrorLine, External, Hint, IconButton, useAction, useDesk } from "../ui"
import { Chart } from "./Chart"
import { comparisonLabel } from "./Compare"
import {
  csvTrades,
  eligible,
  exportStudy,
  label,
  noteContent,
  ruleText,
  toMonthly,
  type Result,
  type Snapshot,
} from "./model"

import { Monthly, Correlations, Opening } from "./Attribution"
import { Unfilled } from "./Unfilled"
import { MonthlyAllocation } from "./MonthlyAllocation"

function Parts({ snapshot: { result: r, study } }: { snapshot: Snapshot }) {
  return (
    <div className="lab-detail">
      <div className="allocation-bar" aria-hidden="true">
        {r.parts.map((p, i) => (
          <div key={p.name} style={{ width: pct(study.parts[i].weight), backgroundColor: color(i) }} />
        ))}
      </div>
      <div className="lab-scroll" role="region" aria-label="回测明细表，左右滚动查看" tabIndex={0}>
        <table className="lab-table">
          <thead>
            <tr>
              <th>子策略</th>
              <th>初始资金</th>
              <th>期末占比</th>
              <th>累计收益</th>
              <th>最大回撤</th>
              <th>收益贡献</th>
            </tr>
          </thead>
          <tbody>
            {r.parts.map((p, i) => (
              <tr key={p.name}>
                <td>
                  <span className="lab-dot" style={{ backgroundColor: color(i) }} />
                  {p.name}
                  <small>{ruleText(study.parts[i])}</small>
                </td>
                <td>
                  {money(p.initial, "CNY", 0)}
                  <small>{pct(study.parts[i].weight, 1)}</small>
                </td>
                <td>{pct(p.ending_pct, 1)}</td>
                <td>{pct(p.return_pct)}</td>
                <td>{pct(p.max_drawdown)}</td>
                <td className={p.contribution < 0 ? "negative" : "positive"}>
                  <b>{signed(p.contribution)} pp</b>
                  <small>{money(p.pnl)}</small>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">
        每条策略独立使用初始分配的现金。收益贡献为子策略盈亏除以组合初始资金，单位为百分点。
      </p>
      <Correlations result={r} />
    </div>
  )
}
function Holdings({ result: r }: { result: Result }) {
  const items = r.holdings
  const cash = Number(r.stats.cash) + Number(r.stats.pending)
  return (
    <div className="lab-detail">
      <div className="allocation-bar">
        {items.map((h, i) => (
          <div key={h.symbol} style={{ width: pct(h.weight), backgroundColor: color(i) }} />
        ))}
      </div>
      <div className="lab-scroll" role="region" aria-label="回测明细表，左右滚动查看" tabIndex={0}>
        <table className="lab-table">
          <thead>
            <tr>
              <th>期末标的</th>
              <th>份额</th>
              <th>收盘价</th>
              <th>市值</th>
              <th>实际占比</th>
            </tr>
          </thead>
          <tbody>
            {items.map((h, i) => (
              <tr key={h.symbol}>
                <td>
                  <span className="lab-dot" style={{ backgroundColor: color(i) }} />
                  {label(h.symbol, r.sources)}
                  <small>{h.symbol}</small>
                  {r.parts.length > 1 && (
                    <small>{h.parts.map((p) => p.name + " " + number(p.quantity) + " 份").join(" · ")}</small>
                  )}
                </td>
                <td>{number(h.quantity)}</td>
                <td>{number(h.close)}</td>
                <td>{money(h.value)}</td>
                <td>{pct(h.weight)}</td>
              </tr>
            ))}
            <tr>
              <td>
                <span className="lab-dot" style={{ backgroundColor: "#cbd5df" }} />
                现金{Number(r.stats.pending) > 0 && <small>含待到账分红 {money(r.stats.pending)}</small>}
              </td>
              <td>—</td>
              <td>—</td>
              <td>{money(cash)}</td>
              <td>{pct((cash / Number(r.stats.ending)) * 100)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="row spread">
        <small>{r.end} · 含保留现金与取整余款</small>
        <b>合计 {money(r.stats.ending)}</b>
      </div>
    </div>
  )
}
function Trades({ result: r }: { result: Result }) {
  const [page, setPage] = useState(0)
  const [part, setPart] = useState("")
  const [symbol, setSymbol] = useState("")
  const rows = r.trades.filter((t) => (!part || t.part === part) && (!symbol || t.symbol === symbol))
  const skipped = r.unfilled.filter((t) => (!part || t.part === part) && (!symbol || t.symbol === symbol))
  const size = 12,
    pages = Math.ceil(rows.length / size)
  return (
    <div className="lab-detail">
      <div className="row spread wrapline">
        <div className="lab-filters">
          {r.parts.length > 1 && (
            <select
              aria-label="按子策略筛选"
              value={part}
              onChange={(e) => {
                setPart(e.target.value)
                setPage(0)
              }}
            >
              <option value="">全部策略</option>
              {r.parts.map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
            </select>
          )}
          <select
            aria-label="按标的筛选"
            value={symbol}
            onChange={(e) => {
              setSymbol(e.target.value)
              setPage(0)
            }}
          >
            <option value="">全部标的</option>
            {Array.from(new Set([...r.trades, ...r.unfilled].map((t) => t.symbol))).map((s) => (
              <option key={s} value={s}>
                {label(s, r.sources)}
              </option>
            ))}
          </select>
        </div>
        <Button tone="link" onClick={() => csvTrades({ ...r, trades: rows })} disabled={!rows.length}>
          <Download />
          导出 {rows.length} 笔
        </Button>
      </div>
      {skipped.length > 0 && <Unfilled rows={skipped} multiple={r.parts.length > 1} end={r.end} />}
      {rows.length ? (
        <>
          <div className="lab-scroll" role="region" aria-label="回测明细表，左右滚动查看" tabIndex={0}>
            <table className="lab-table">
              <thead>
                <tr>
                  <th>成交日 / 信号日</th>
                  <th>定量日 / 参考价</th>
                  <th>标的</th>
                  <th>方向</th>
                  <th>份额</th>
                  <th>开盘价</th>
                  <th>成交额</th>
                  <th>交易成本</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(page * size, (page + 1) * size).map((t, i) => (
                  <tr key={i}>
                    <td>
                      {t.day}
                      <small>{t.signal_day ?? "期初建仓"}</small>
                    </td>
                    <td>
                      {t.placed}
                      <small>
                        {number(t.reference)}
                        {t.limit ? " · 限 " + number(t.limit) : ""}
                      </small>
                    </td>
                    <td title={label(t.symbol, r.sources)}>
                      {t.symbol}
                      {r.parts.length > 1 && <small>{t.part}</small>}
                    </td>
                    <td className={t.side === "buy" ? "positive" : "negative"}>
                      {t.side === "buy" ? "买入" : "卖出"}
                    </td>
                    <td>{number(t.quantity)}</td>
                    <td>{number(t.price)}</td>
                    <td>{money(t.gross)}</td>
                    <td title={"佣金 " + money(t.fee) + "，滑点 " + money(t.slippage)}>
                      {money(Number(t.fee) + Number(t.slippage))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="row spread">
            <small>交易成本含佣金和滑点</small>
            <div className="row">
              <IconButton title="上一页交易" disabled={page === 0} onClick={() => setPage(page - 1)}>
                <ChevronLeft />
              </IconButton>
              <span className="small">
                {page + 1} / {pages}
              </span>
              <IconButton title="下一页交易" disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>
                <ChevronRight />
              </IconButton>
            </div>
          </div>
        </>
      ) : (
        <Empty title="没有匹配的成交">请检查交易条件、标的筛选和可用资金。</Empty>
      )}
    </div>
  )
}

function Methods({ snapshot: { study: s, result: r } }: { snapshot: Snapshot }) {
  return (
    <div className="lab-detail methods">
      <div className="row spread wrapline">
        <h3>成交和估值</h3>
        <small>人民币 · 沪深场内 ETF</small>
      </div>
      <p>
        期初从首个共同交易日开始，按各标的日线并集确定后续每期首日。信号和份额只用此前收盘信息。买单按参考收盘价上浮{" "}
        {s.buy_gap_pct ?? 2}% 设限并预留费用。超限、缺少开盘价或份额折算当天撤单，不递补。
      </p>
      <p>
        每手 100 份，按缺口大小依次预留买款。有卖单时收盘后再定买入量，下一交易日尝试买入。每笔佣金{" "}
        {s.fee_bps} bp，最低 {money(s.min_fee)}，另扣 {s.slippage_bps} bp 滑点。1 bp 等于
        0.01%。各策略资金独立，不融资、不计现金利息，不模拟涨跌停排队、冲击成本和额外税费。
      </p>
      <p>
        权益按未复权收盘价估值。拆分后首个报价日调整份额，通常向下取整，同日派息按已核实公告处理。除息日确认应收，派息后下一交易日起可用于买入。停牌日沿用上一收盘估值。信号使用含分红与拆分的总回报序列。
      </p>
      <p>
        回撤从初始资金及此后每天的资产高点计算。复合年化按区间自然日折算，波动率和夏普按 250
        个交易日、无风险利率 0 计算。{r.benchmark && "基准在相同资金和费用下买入持有。"}
        仅为历史模拟，存在选样偏差。
      </p>
      <div className="row spread">
        <h3>历史行情</h3>
        <small>北京时间 · 报价与权益可追溯</small>
      </div>
      {r.sources.map((src) => (
        <div className="source-row" key={src.symbol}>
          <div>
            <b>{src.name}</b> · {src.symbol}
            <small>
              {src.start} — {src.end} · {src.count} 条 · 获取于 {src.fetched.slice(0, 4)}-{time(src.fetched)}
            </small>
            {src.volume_checks.map((c) => (
              <small key={c.url}>
                <External href={c.url}>
                  {c.url.startsWith("https://www.szse.cn/") ? "深交所" : "腾讯证券"}交叉核对
                </External>{" "}
                · {c.days.join("、")} 的开高低收一致且有成交。
              </small>
            ))}
            <small title={src.fingerprint}>
              数据指纹 {src.fingerprint.slice(0, 12)}
              {src.missing ? " · 区间内 " + src.missing + " 日无成交报价" : ""}
            </small>
          </div>
          <div>
            <External href={src.quotes_url}>新浪日线</External>
            {src.rights_citations?.map((link) => (
              <External href={link} key={link}>
                管理人公告
              </External>
            ))}
            <External href={src.events_url}>天天基金分红拆分</External>
          </div>
        </div>
      ))}
      <h3>持有期间的权益变动</h3>
      {r.events.length ? (
        r.events.map((e, i) => (
          <div className="source-row" key={i}>
            <div>
              {e.day} · {e.symbol}
              <small>
                {e.part} · {number(e.qty)} 份
              </small>
            </div>
            {e.kind === "split" ? (
              <span>拆分后 {number(e.after)} 份</span>
            ) : (
              <div>
                分红 {money(e.amount)}
                <small>{e.pay} 到账</small>
              </div>
            )}
          </div>
        ))
      ) : (
        <small>持有期间没有发生分红或拆分。</small>
      )}
    </div>
  )
}
function Summary({ snapshot, other }: { snapshot: Snapshot; other?: Snapshot }) {
  const { study, result: r } = snapshot
  const cols = [
    { name: study.name, stats: r.stats },
    ...(other ? [{ name: other.study.name, stats: other.result.stats }] : []),
    ...(r.benchmark ? [{ name: label(study.benchmark!, r.sources), stats: r.benchmark }] : []),
  ]
  return (
    <div className="lab-detail">
      <div className="lab-scroll" role="region" aria-label="回测明细表，左右滚动查看" tabIndex={0}>
        <table className="lab-table">
          <thead>
            <tr>
              <th>指标</th>
              {cols.map((col, i) => (
                <th key={i}>{col.name}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(
              [
                "ending",
                "pnl",
                "return_pct",
                "cagr",
                "max_drawdown",
                "volatility",
                "sharpe",
                "trade_count",
                "trade_cost",
              ] as const
            ).map((key, i) => (
              <tr key={key}>
                <td>
                  {
                    [
                      "期末资产",
                      "累计盈亏",
                      "累计收益",
                      "年化收益",
                      "最大回撤",
                      "年化波动",
                      "夏普比率",
                      "交易笔数",
                      "交易成本",
                    ][i]
                  }
                </td>
                {cols.map((col, j) => (
                  <td key={j}>
                    {i < 2 || key === "trade_cost"
                      ? money(col.stats[key])
                      : i < 6
                        ? pct(col.stats[key])
                        : fmt(col.stats[key], i === 7 ? 0 : 2)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="small">
        各组使用相同的日期、初始资金与费用。
        {r.stats.trough_day &&
          "当前方案最大回撤对应 " + r.stats.peak_day + " 至 " + r.stats.trough_day + "。"}
      </p>
    </div>
  )
}
function Panels({
  snapshot,
  other,
  controls,
  disabled,
}: {
  snapshot: Snapshot
  other?: Snapshot
  controls: () => void
  disabled: boolean
}) {
  const { result: r } = snapshot
  const tabs = [
    ...(r.parts.length > 1 ? ["策略贡献"] : []),
    "月度收益",
    "模拟持仓",
    "交易明细",
    "绩效对比",
    "数据口径",
  ]
  const [tab, setTab] = useState(other ? "绩效对比" : tabs[0])
  return (
    <section className="card lab-panels">
      <div className="lab-tabs">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            aria-pressed={tab === t}
            onClick={(event) => {
              setTab(t)
              const panel = event.currentTarget.closest("section")
              if (panel && panel.getBoundingClientRect().top > window.innerHeight / 2) {
                requestAnimationFrame(() => panel.scrollIntoView({ block: "start" }))
              }
            }}
          >
            {t}
          </button>
        ))}
      </div>
      {tab === "月度收益" ? (
        <Monthly snapshot={snapshot} />
      ) : tab === "策略贡献" ? (
        <Parts snapshot={snapshot} />
      ) : tab === "交易明细" ? (
        <Trades result={r} />
      ) : tab === "模拟持仓" ? (
        <Holdings result={r} />
      ) : tab === "绩效对比" ? (
        <>
          <div className="control-invite">
            <Button tone="soft" disabled={disabled} onClick={controls}>
              <ChartNoAxesCombined />
              {comparisonLabel(r.parts.length > 1)}
            </Button>
          </div>
          <Summary snapshot={snapshot} other={other} />
        </>
      ) : (
        <Methods snapshot={snapshot} />
      )}
    </section>
  )
}
export function Results({
  snapshot,
  stale,
  busy,
  other,
  remove,
  compare,
  controls,
  combine,
  merge,
  replace,
}: {
  snapshot: Snapshot
  stale: boolean
  busy: boolean
  other?: Snapshot
  remove: () => void
  compare: () => void
  controls: () => void
  combine: () => void
  merge: (study: Snapshot["study"]) => void
  replace: boolean
}) {
  const { open, data, ask } = useDesk()
  const { busy: reviewing, error, run } = useAction()
  const { result: r, study: s } = snapshot
  const a = r.stats
  const small = r.parts.filter((p) => p.small.length)
  const incomplete =
    Date.parse(s.end) - Date.parse(r.end) > 3 * 86400000 ||
    Date.parse(r.start) - Date.parse(s.start) > 3 * 86400000
  const gaps = r.sources.filter((src) => src.missing)
  return (
    <div className="lab-output">
      {stale && <Hint kind="warn">参数或行情已变更。下方仍为「{s.name}」上次运行的结果，请重新回测。</Hint>}
      {(incomplete || gaps.length > 0) && (
        <Hint kind="warn">
          {incomplete &&
            "共同交易日没有覆盖所选区间的首尾，实际按 " +
              r.start +
              " 至 " +
              r.end +
              " 计算。请检查休市日期和行情截止日。"}
          {gaps.length > 0 &&
            gaps.map((src) => src.symbol + " 缺 " + src.missing + " 天报价").join("，") +
              "。缺价日沿用上次收盘估值，相关策略顺延检查。"}
        </Hint>
      )}
      <section className="card returns">
        <div className="return-title">
          <h2>回测表现</h2>
          <span>
            {r.start} <span>至</span> {r.end} <span>· {r.sessions} 个交易日</span>
          </span>
          {s.parts.length === 1 && (
            <Button tone="link" disabled={stale || busy} onClick={combine}>
              <Layers />
              加入组合
            </Button>
          )}
          {eligible(s) && (
            <Button
              tone="soft"
              disabled={stale || busy}
              onClick={() => open({ name: "plan", draft: toMonthly(snapshot, data) })}
            >
              生成调仓草稿
              <ArrowRight />
            </Button>
          )}
          {s.parts.length > 1 && (
            <MonthlyAllocation snapshot={snapshot} disabled={stale || busy} replace={replace} run={merge} />
          )}
          <IconButton title="下载完整回测结果 JSON" onClick={() => exportStudy(snapshot)}>
            <FileDown />
          </IconButton>
        </div>
        <Chart snapshot={snapshot} other={other} remove={remove} compare={compare} disabled={stale || busy} />
        <div className="return-footer">
          <span>
            期末资产 <b>{money(a.ending)}</b>
          </span>
          <span>
            成交 <b>{a.trade_count} 笔</b>
          </span>
          <span>
            交易成本 <b>{money(a.trade_cost)}</b>
          </span>
          <Button
            tone="link"
            busy={reviewing}
            disabled={stale || busy}
            title="离线重放，检查前后区间、滑点敏感度与持仓重叠"
            onClick={() =>
              void run(() =>
                ask({
                  mode: "backtest",
                  question: "回测复核 · " + s.name,
                  experiment: {
                    study: s,
                    fingerprints: Object.fromEntries(r.sources.map((t) => [t.symbol, t.fingerprint])),
                  },
                }),
              )
            }
          >
            <Sparkles />
            助理复核
          </Button>
          <ErrorLine error={error} />
        </div>
        <Opening result={r} />
      </section>
      {(!a.trade_count || small.length > 0 || r.benchmark_issue) && (
        <Hint kind="warn">
          {!a.trade_count && "本期没有模拟成交，资金保持为现金。"}
          {small.map((p) => (
            <Fragment key={p.name}>
              「{p.name}」中 {p.small.map((t) => label(t, r.sources)).join("、")}{" "}
              曾无法买入一手，可在「交易明细」查看原因。
            </Fragment>
          ))}
          {r.benchmark_issue}
        </Hint>
      )}
      <Panels
        key={other?.study.name ?? "single"}
        snapshot={snapshot}
        other={other}
        controls={controls}
        disabled={busy || stale}
      />
      <div className="lab-next">
        <span className="small">
          <ShieldCheck />
          {s.parts.some((p) => p.mode === "ma" || p.mode === "momentum")
            ? "择时和轮动的持仓随信号变化，不能直接生成固定权重清单。"
            : "历史模拟，不写入账本"}
        </span>
        <div className="actions">
          <Button
            disabled={stale || busy}
            onClick={() => open({ name: "note", content: noteContent(snapshot) })}
          >
            <BookPlus />
            写入记录
          </Button>
        </div>
      </div>
    </div>
  )
}
