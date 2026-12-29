import { browseRows } from "../keys"
import { useMemo, useState } from "react"
import { ArrowRight, Download, Info, ChevronDown } from "lucide-react"
import { fmt, money, pct } from "../core/format"
import { Button } from "../ui"
import { controls, costLabels, features, name, percent, tone, type Assets, type Study } from "../equity/model"
import {
  bp,
  friendly,
  fundNames,
  label,
  num,
  phases,
  range,
  shades,
  prob,
  type Pair,
  type Selection,
  type Report,
  type Split,
  type Strategy,
  type Trial,
} from "./model"
import { curvesCsv, resultsCsv } from "./export"
import { CurveChart } from "./Curve"

function Panel({ x, simple }: { x: Trial; simple: boolean }) {
  const t = x.result
  const s = x.study
  const p = s.selector
  const desc: Record<Strategy, string> = {
    benchmark: "用一只 ETF 跟踪沪深 300，作为观察股票市场的参照。",
    four_etfs: "纳斯达克 100、黄金、国内国债和红利低波各占 25%。每月尝试恢复目标比例。",
    fixed_raw: "看价格、盈利、现金流和股价波动，按原始指标给股票排名。",
    fixed_neutral: "把市场规模和行业差异的影响扣除后，再用同样四项指标给股票排名。",
    selected_equal: "用较早数据选出的一组指标，每项同样重要。每月根据总分选股。",
    selected_shrunk: "用较早的历史决定各项指标的权重，每月按总分选股。",
    mixed_shrunk: "40% 按指标选股，其余分给纳斯达克 100、黄金和国内国债，各占 20%。",
  }
  const total = p?.factors.reduce((a, f) => a + Number(f.weight), 0) || 1
  return (
    <aside className="qa-recipe">
      <div className="os-flex">
        <h3>{simple ? friendly[x.key] : s.name}</h3>
        <span className="os-pill">每月调整</span>
      </div>
      {simple ? (
        <p>{desc[x.key]}</p>
      ) : (
        <p>
          {p
            ? p.boards.join("、") +
              " · 目标 " +
              p.count +
              " 只 · " +
              controls[p.neutralize ?? "none"] +
              (p.max_per_industry ? " · 同行业 ≤ " + p.max_per_industry + " 只" : "")
            : "按目标比例持有场内 ETF，剩余资金留作现金。"}
        </p>
      )}
      <div className="qa-weights">
        {s.fixed.map((f) => (
          <div key={f.symbol}>
            <span>
              {fundNames[f.symbol] ?? f.symbol}
              <small>{f.symbol.slice(0, 6)}</small>
            </span>
            <b>{pct(f.weight, 2).replace(".00%", "%")}</b>
          </div>
        ))}
        {!!p && s.fixed.length > 0 && (
          <div>
            <span>
              因子选股<small>{p.count} 只目标</small>
            </span>
            <b>{pct(100 - s.fixed.reduce((a, b) => a + +b.weight, 0), 2).replace(".00%", "%")}</b>
          </div>
        )}
        {!!p && (!simple || !s.fixed.length) && (
          <>
            {!!s.fixed.length && <h4>股票部分评分</h4>}
            {p.factors.map((f) => (
              <div key={f.field}>
                <span title={features[f.field][2]}>
                  {label(f.field)}
                  <small>{f.direction === "high" ? "偏高" : "偏低"}</small>
                </span>
                <b>{fmt((100 * Number(f.weight)) / total, 2, 0)}%</b>
              </div>
            ))}
          </>
        )}
      </div>
      <div className="qa-caution">
        {s.fixed.some((f) => f.symbol === "511010.SH") && (
          <p>511010 跟踪中国国债。这里没有模拟美国国债或美元利率敞口。</p>
        )}
        {p && (
          <p>
            {simple
              ? "目标选 " + p.count + " 只主板股票，个股大跌会明显影响组合。"
              : "平均现金 " +
                pct(t.mean_cash, 1) +
                " · 平均入选 " +
                num(t.mean_picks, 1) +
                " 只" +
                (t.traded_boards.star + t.traded_boards.growth > 0
                  ? " · 涉及创业板 " +
                    t.traded_boards.growth +
                    " 只、科创板 " +
                    t.traded_boards.star +
                    " 只，需核对权限。"
                  : "")}
          </p>
        )}
        {!p && x.key === "benchmark" && <p>以真实 ETF 开盘价、交易单位和费用模拟，包含基金分红。</p>}
      </div>
    </aside>
  )
}

function Bounds({ title, value }: { title: string; value: Pair }) {
  const crosses = value.low == null || value.high == null ? null : value.low <= 0 && value.high >= 0
  return (
    <div className="qa-ci">
      <b>{title}</b>
      <strong>
        {bp(value.mean)} <small>个百分点 / 月</small>
      </strong>
      <span>
        95% 区间 [{bp(value.low)}, {bp(value.high)}] ·{" "}
        {crosses == null ? "样本不足" : crosses ? "含零，方向不确定" : "不含零，仍需前瞻验证"}
      </span>
      <span>
        跑赢 {value.wins} / {value.n} 月 · 收益相关 {num(value.corr, 2)}
      </span>
      <span>
        BH q {prob(value.q)} · BY q {prob(value.by)}
      </span>
    </div>
  )
}
function relativeTo(pairs: Pair[], key: Strategy, other: Strategy) {
  const v = pairs.find((t) => (t.key === key && t.other === other) || (t.key === other && t.other === key))
  if (!v || v.key === key) return v
  return {
    ...v,
    key,
    other,
    mean: -v.mean,
    wins: v.n - v.wins - v.ties,
    low: v.high == null ? null : -v.high,
    high: v.low == null ? null : -v.low,
  }
}
function Drill({
  row,
  assets,
  reference,
  pairs,
}: {
  row: Trial
  assets: Assets
  reference: Trial
  pairs: Pair[]
}) {
  const selected = relativeTo(pairs, row.key, reference.key)
  const equal = reference.key !== "selected_equal" && relativeTo(pairs, row.key, "selected_equal")
  const t = row.result
  const [kind, setKind] = useState<"期末持仓" | "损益贡献">("期末持仓")
  const holdings = t.positions.filter((p) => kind === "损益贡献" || p.shares > 0)
  if (kind === "期末持仓") holdings.sort((a, b) => b.weight - a.weight)
  return (
    <div className="qa-drill">
      <section className="os-box">
        <div className="os-flex">
          <h3>风险与交易摩擦</h3>
          <span className="os-small">共 {t.reviews} 次检查</span>
        </div>
        <div className="qa-cost">
          <div>
            <span>年化波动</span>
            <b>{pct(t.volatility)}</b>
          </div>
          <div>
            <span>最差单月</span>
            <b>{percent(t.worst_month)}</b>
          </div>
          <div>
            <span>上涨月份</span>
            <b>
              {t.positive_months} / {t.months}
            </b>
          </div>
          <div>
            <span>年双边换手</span>
            <b>{num(t.turnover_year, 2)} 倍</b>
          </div>
        </div>
        <p>
          最大回撤发生在 {t.peak_day} 至 {t.trough_day}。成交 {fmt(t.trade_count, 0)} 笔，合计成本{" "}
          {money(t.trade_cost)}。
        </p>
        <div className="qa-fees">
          {Object.entries(t.costs).map(([k, v]) => (
            <span key={k}>
              {costLabels[k as keyof typeof costLabels] ?? k} <b>{fmt(v)}</b>
            </span>
          ))}
        </div>
        {t.blocked > 0 && (
          <details>
            <summary>未成交或未满足条件的记录 · {fmt(t.blocked, 0)}</summary>
            {Object.entries(t.blocked_by).map(([k, v]) => (
              <p key={k}>
                {k} · {v} 次
              </p>
            ))}
          </details>
        )}
        <div className="qa-inference">
          {selected && <Bounds title={"相对" + reference.study.name} value={selected} />}
          {equal && <Bounds title="相对训练等权组" value={equal} />}
        </div>
        {selected && (
          <p className="os-small">
            月收益差取算术均值。共同按 3 个月分块重采样。区间逐对估计，q 值对本阶段全部 {pairs.length}{" "}
            对同时校正。
          </p>
        )}
        {(t.stale_days > 0 || t.frozen > 0 || t.delistings > 0) && (
          <p className="os-warn">
            价格沿用 {t.stale_days} 天 · 退市 {t.delistings} 笔 · 冻结 {money(t.frozen)}
          </p>
        )}
      </section>
      <section className="os-box">
        <div className="os-flex">
          <h3>{t.end} 模拟持仓</h3>
          <div className="os-select">
            {(["期末持仓", "损益贡献"] as const).map((v) => (
              <button key={v} aria-pressed={kind === v} onClick={() => setKind(v)}>
                {v}
              </button>
            ))}
          </div>
        </div>
        <div className="os-scroll qa-holdings" tabIndex={0} role="region" aria-label={"模拟" + kind}>
          <table className="os-grid">
            <thead>
              <tr>
                <th>标的</th>
                <th>{kind === "期末持仓" ? "持有份数" : "贡献百分点"}</th>
                <th>期末占比</th>
                <th>累计损益</th>
              </tr>
            </thead>
            <tbody>
              {holdings.map((p) => (
                <tr key={p.key}>
                  <th>
                    <b>{name(assets, p.key)}</b>
                    <small>{p.symbol}</small>
                  </th>
                  <td>{kind === "期末持仓" ? fmt(p.shares, 0) : bp(p.contribution)}</td>
                  <td>{pct(p.weight)}</td>
                  <td className={tone(p.pnl)}>{money(p.pnl)}</td>
                </tr>
              ))}
              {kind === "期末持仓" && (
                <tr>
                  <th>现金</th>
                  <td>{money(t.curve.at(-1)![3])}</td>
                  <td>{pct(t.ending ? (100 * t.curve.at(-1)![3]) / t.ending : null)}</td>
                  <td>—</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className="os-small">
          累计损益含已卖出份额。名称按本机目录显示。
          {kind === "损益贡献" ? "贡献按初始资金计算，包括已清仓标的。" : ""}
        </p>
      </section>
    </div>
  )
}
const shortList: Strategy[] = ["four_etfs", "mixed_shrunk", "benchmark"]
export function Comparison({
  report,
  split,
  assets,
  simple = false,
  selection: { chosen, other },
  change,
  replay,
}: {
  report: Report
  split: Split
  assets?: Assets
  simple?: boolean
  selection: Selection
  change: (v: Selection) => void
  replay?: (v: Study) => void
}) {
  const [more, expand] = useState(!shortList.includes(chosen))
  const [metric, table] = useState<"收益" | "风险" | "压力">("收益")
  const rows = report.portfolios[split]!
  const primary = rows.find((x) => x.key === chosen) ?? rows[0]
  const ref = rows.find((x) => x.key === other && x !== primary) ?? rows.find((x) => x !== primary)!
  const lines = useMemo(() => [primary, ref], [primary, ref])
  const view =
    simple && !more ? (shortList.map((k) => rows.find((t) => t.key === k)).filter(Boolean) as Trial[]) : rows
  const compare = (key: Strategy) => {
    if (simple && !shortList.includes(key)) expand(true)
    change({ chosen: key, other: key === ref.key ? primary.key : ref.key })
  }
  const r = primary.result
  const section = report.phases[split]!
  const stats = [
    [
      simple ? "期末还剩" : "期末资产",
      money(r.ending, "CNY", simple ? 0 : 2),
      simple ? "起始 " + money(report.design.capital, "CNY", 0) : "盈亏 " + money(r.pnl),
    ],
    ["累计收益", percent(r.return_pct), simple ? "扣除模拟成本后" : "年化 " + percent(r.cagr)],
    [
      simple ? "中途最大跌幅" : "最大回撤",
      percent(r.max_drawdown),
      simple ? "从当时高点算起" : r.trough_day + " 触底",
    ],
    [
      simple ? "交易总成本" : "交易摩擦",
      money(r.trade_cost, "CNY", simple ? 0 : 2),
      simple ? "含费用、税和滑点" : fmt(r.trade_count, 0) + " 笔成交",
    ],
  ]
  const title = (x: Trial) => (simple ? friendly[x.key] : x.study.name)
  return (
    <div className={"qa-comparison " + (simple ? "qa-general" : "qa-professional")}>
      <section className="os-box qa-table-box">
        <div className="os-flex">
          <h2>
            {simple ? "全部模拟方案" : "方案对比"}
            <small>
              {simple
                ? range(section.from_day, section.through)
                : phases[split] + " · " + section.months + " 个月"}
            </small>
          </h2>
          {!simple && (
            <div className="os-actions">
              <div className="os-select" role="group" aria-label="表格指标">
                {(["收益", "风险", "压力"] as const).map((v) => (
                  <button key={v} aria-pressed={metric === v} onClick={() => table(v)}>
                    {v === "压力" ? "成本压力" : v}
                  </button>
                ))}
              </div>
              <Button tone="link" onClick={() => resultsCsv(report)}>
                <Download /> 导出
              </Button>
            </div>
          )}
        </div>
        <div className="os-scroll qa-row-table">
          <table className="os-grid qa-portfolio" data-summary={metric === "收益" && report.revealed}>
            <thead>
              <tr>
                <th>模拟方案</th>
                {simple ? (
                  <>
                    <th>期末金额</th>
                    <th>累计收益</th>
                    <th>最大跌幅</th>
                  </>
                ) : metric === "收益" ? (
                  <>
                    <th>验证收益</th>
                    {report.revealed && <th>留出收益</th>}
                    <th>最大回撤</th>
                    <th>期末资产</th>
                  </>
                ) : metric === "风险" ? (
                  <>
                    <th>年化收益</th>
                    <th>年化波动</th>
                    <th>夏普</th>
                    <th>最差单月</th>
                  </>
                ) : (
                  <>
                    <th>双边换手 / 年</th>
                    <th>总成本</th>
                    <th>压力收益</th>
                    <th>变动百分点</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody {...browseRows}>
              {view.map((row) => {
                const t = row.result
                const validation = report.portfolios.validation.find((v) => v.key === row.key)!.result
                const hold = report.portfolios.holdout?.find((v) => v.key === row.key)?.result
                return (
                  <tr
                    key={row.key}
                    className={row === primary ? "os-act" : ""}
                    onClick={(e) => {
                      compare(row.key)
                      if (simple || matchMedia("(max-width: 760px)").matches) {
                        const graph = e.currentTarget.closest(".qa-comparison")?.querySelector(".qa-graph")
                        requestAnimationFrame(() => graph?.scrollIntoView({ block: "start" }))
                      }
                    }}
                  >
                    <th>
                      <button
                        data-browse=""
                        aria-pressed={row === primary}
                        aria-description="上下方向键切换方案"
                      >
                        <i style={{ background: shades[row.key] }} />
                        {title(row)}
                      </button>
                    </th>
                    {simple ? (
                      <>
                        <td>{money(t.ending, "CNY", 0)}</td>
                        <td className={tone(t.return_pct)}>{percent(t.return_pct)}</td>
                        <td>{percent(t.max_drawdown)}</td>
                      </>
                    ) : metric === "压力" ? (
                      <>
                        <td>{num(t.turnover_year, 2)} 倍</td>
                        <td>{money(t.trade_cost)}</td>
                        <td>{percent(row.stress.return_pct)}</td>
                        <td>{bp(row.stress.return_pct - t.return_pct)}</td>
                      </>
                    ) : metric === "风险" ? (
                      <>
                        <td>{percent(t.cagr)}</td>
                        <td>{pct(t.volatility)}</td>
                        <td>{num(t.sharpe, 2)}</td>
                        <td>{percent(t.worst_month)}</td>
                      </>
                    ) : (
                      <>
                        <td
                          className={
                            (split === "validation" ? "qa-active-num " : "") + tone(validation.return_pct)
                          }
                        >
                          {percent(validation.return_pct)}
                        </td>
                        {hold && (
                          <td
                            className={(split === "holdout" ? "qa-active-num " : "") + tone(hold.return_pct)}
                          >
                            {percent(hold.return_pct)}
                          </td>
                        )}
                        <td>{percent(t.max_drawdown)}</td>
                        <td>{money(t.ending, "CNY", 0)}</td>
                      </>
                    )}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
        {simple ? (
          <div className="os-flex qa-explain">
            <span>点选一行，更新走势。</span>
            <Button
              tone="link"
              onClick={() => {
                expand(!more)
                if (more && !shortList.includes(primary.key)) compare("four_etfs")
              }}
            >
              {more ? "收起" : "再看其余 " + (rows.length - view.length) + " 种"}
              <ChevronDown />
            </Button>
          </div>
        ) : (
          <p className="os-small qa-explain">
            <Info />
            {metric === "压力"
              ? "压力测试把佣金、最低佣金和滑点加倍，税率不变。重新按交易单位撮合，成交股数和路径可能改变。"
              : "两段各自从相同本金起步，收益不拼接。除分段收益外均为" +
                phases[split] +
                "数据，选一行查看持仓和走势。"}
          </p>
        )}
      </section>
      <section className="os-box qa-graph">
        <div className="os-flex">
          {simple ? (
            <label className="qa-primary-label">
              模拟方案
              <select
                aria-label="选择要看的模拟方案"
                value={primary.key}
                onChange={(e) => compare(e.target.value as Strategy)}
              >
                {rows.map((x) => (
                  <option key={x.key} value={x.key}>
                    {title(x)}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <h2>{title(primary)}</h2>
          )}
          <div className="os-actions">
            <label>
              对比
              <select
                aria-label="对比方案"
                value={ref.key}
                onChange={(e) => change({ chosen: primary.key, other: e.target.value as Strategy })}
              >
                {rows
                  .filter((x) => x !== primary)
                  .map((x) => (
                    <option key={x.key} value={x.key}>
                      {title(x)}
                    </option>
                  ))}
              </select>
            </label>
            {!simple && (
              <>
                <Button tone="link" title="导出各方案净值" onClick={() => curvesCsv(report, split)}>
                  <Download />
                  净值
                </Button>
                <Button tone="soft" onClick={() => replay?.(primary.study)}>
                  载入回测
                  <ArrowRight />
                </Button>
              </>
            )}
          </div>
        </div>
        <div className="qa-metrics">
          {stats.map(([key, val, sub]) => (
            <div key={key}>
              <span>{key}</span>
              <b>{val}</b>
              <small>{sub}</small>
            </div>
          ))}
        </div>
        <div className="qa-pair">
          <CurveChart lines={lines} simple={simple} compact={!simple} />
          {simple && <Panel x={primary} simple />}
        </div>
        {simple && (
          <p className="qa-narration">
            这段历史中，{title(primary)}
            {r.ending === ref.result.ending
              ? "与对比组合期末金额相同"
              : "比" +
                title(ref) +
                (r.ending > ref.result.ending ? "多" : "少") +
                money(Math.abs(r.ending - ref.result.ending), "CNY", 0)}
            。从高点到低点，跌幅
            {r.max_drawdown === ref.result.max_drawdown
              ? "相同"
              : (r.max_drawdown > ref.result.max_drawdown ? "小" : "大") +
                "了 " +
                fmt(Math.abs(r.max_drawdown - ref.result.max_drawdown)) +
                " 个百分点"}
            。换个时间段，结果可能变化。
          </p>
        )}
      </section>
      {!simple && assets && (
        <div className="qa-breakdown">
          <Panel x={primary} simple={false} />
          <Drill
            key={primary.key + split}
            row={primary}
            assets={assets}
            reference={ref}
            pairs={report.pairs[split] ?? []}
          />
        </div>
      )}
    </div>
  )
}
