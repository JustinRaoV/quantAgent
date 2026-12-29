import { browseRows } from "../keys"
import { Fragment, useState, type CSSProperties } from "react"
import { ArrowRight, ArrowUpDown, Check, Download, Search } from "lucide-react"
import { fmt, pct } from "../core/format"
import { Button } from "../ui"
import { categories, family, match } from "../equity/FactorControls"
import { controls, features, percent, type Feature } from "../equity/model"
import { checksCsv, factorsCsv, monthsCsv } from "./export"
import {
  bp,
  evidence,
  label,
  num,
  phases,
  prob,
  reasonText,
  stageKeys,
  type Mode,
  type N,
  type Phase,
  type Report,
  type Split,
  type Test,
} from "./model"

type Sort =
  "name" | "ic" | "ir" | "q" | "spread" | "coverage" | "positive" | "priority" | "weighted" | "weighted_q"
type Filter =
  "跨口径通过" | "全部因子" | "训练入选" | "通过 BH" | "BY 也通过" | "IC 为负" | "证据不足" | "加权组差通过"
type Inspect = { report: Report; field: Feature; mode: Mode; stage: Phase }
function History({ report: r, mode, field, stage }: Inspect) {
  const [at, move] = useState<number>()
  const rows = r.periods.filter((p) => p.phase === stage)
  const k = r.fields.indexOf(field)
  const adjusted = mode === "adjusted"
  const ic = rows.map((p) => (adjusted ? p.ic[k] : p.raw_ic[k]))
  const peak = Math.max(0.01, ...ic.map((v) => Math.abs(v ?? 0)))
  const i = Math.min(at ?? rows.length - 1, rows.length - 1)
  const p = rows[i]
  const series = adjusted ? p.spread : p.raw_spread
  const total = adjusted ? p.n[k] : p.raw_n[k]
  const describe = p.entry + "，排名 IC " + num(ic[i]) + "，样本 " + fmt(total, 0) + " 只"
  return (
    <div className="os-time">
      <div className="os-flex">
        <h3>月度 Rank IC</h3>
        <span>
          {p.entry.slice(0, 7)} <b>{num(ic[i])}</b>
        </span>
      </div>
      <div
        className="os-ic-bars"
        role="slider"
        aria-label="按月查看排名相关性"
        tabIndex={0}
        aria-valuemin={0}
        aria-valuemax={rows.length - 1}
        aria-valuenow={i}
        aria-valuetext={describe}
        onPointerMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          move(
            Math.max(
              0,
              Math.min(rows.length - 1, Math.floor(((e.clientX - rect.left) * rows.length) / rect.width)),
            ),
          )
        }}
        onPointerDown={(e) =>
          move(
            Math.max(
              0,
              Math.min(
                rows.length - 1,
                Math.floor(
                  ((e.clientX - e.currentTarget.getBoundingClientRect().left) * rows.length) /
                    e.currentTarget.clientWidth,
                ),
              ),
            ),
          )
        }
        onKeyDown={(e) => {
          const x: Record<string, number> = {
            ArrowRight: i + 1,
            ArrowLeft: i - 1,
            Home: 0,
            End: rows.length - 1,
          }
          if (e.key in x) {
            e.preventDefault()
            move(Math.max(0, Math.min(rows.length - 1, x[e.key])))
          }
        }}
      >
        {ic.map((v, j) => (
          <span key={j} className={j === i ? "hover" : ""}>
            <i
              style={{
                height: Math.max(1, (48 * Math.abs(v ?? 0)) / peak) + "%",
                ...(v == null
                  ? { top: "48%", height: "5px", background: "var(--subtle)" }
                  : v >= 0
                    ? { bottom: "50%" }
                    : { top: "50%", background: "var(--gold)" }),
              }}
            />
          </span>
        ))}
      </div>
      <div className="os-flex os-small">
        <span>{rows[0].entry.slice(0, 7)}</span>滑动或按 ← →<span>{rows.at(-1)!.entry.slice(0, 7)}</span>
      </div>
      <p>
        信号 {p.signal} · {fmt(total, 0)} 只 · 分组差 {bp(series[k])} 个百分点
      </p>
      <p>
        当月基础池 {fmt(p.pool, 0)} 只，开盘未买入 {fmt(p.blocked, 0)} 只，收益缺失 {p.missing} 只。
      </p>
      <p>
        行业版次 {p.industry}，已公布 {p.age} 天。行业缺 {p.unknown_industry} 只，市值缺 {p.unknown_cap} 只。
      </p>
      {ic[i] == null && (
        <p className="os-warn">
          {p.pool > 0 && p.blocked === p.pool
            ? "全池都未通过开盘成交条件，收益无差异。"
            : "样本量、暴露或收益差异不足。"}
          当月不计入平均 IC。
        </p>
      )}
    </div>
  )
}
function Quintiles({ s }: { s: Test }) {
  const peak = Math.max(0.01, ...s.groups.map((v) => Math.abs(v ?? 0)))
  return (
    <div className="os-group">
      <div className="os-flex">
        <h3>按得分分五组</h3>
        <span>最高 − 最低 {bp(s.spread)} 个百分点</span>
      </div>
      <div className="os-quintiles">
        {s.groups.map((v, i) => (
          <div key={i}>
            <span>{percent(v)}</span>
            <div>
              <i
                style={{
                  height: Math.max(0, (Math.abs(v ?? 0) / peak) * 48) + "%",
                  ...(v && v < 0 ? { top: "50%", background: "var(--gold)" } : { bottom: "50%" }),
                }}
              />
            </div>
            <b>{["最低", "二", "三", "四", "最高"][i]}</b>
          </div>
        ))}
      </div>
      <p>
        各组月均毛收益，有效价差 {s.pairs} 个月。最高组平均换出 {pct(s.turnover, 1)}。组间差不等于可交易收益。
      </p>
    </div>
  )
}
function CheckRows({ r, k }: { r: Report; k: Feature }) {
  const checks = r.checks
  if (!checks) return null
  const j = checks.joint[k]
  return (
    <details className="os-cross">
      <summary>
        跨口径复核 <b>{j.passes} / 10 组通过</b>
      </summary>
      <p>
        留出期有 {j.n} 组可检验，{j.conservative} 组也通过 BY。以下各行都按原方向计算。
      </p>
      <div className="os-scroll" role="region" aria-label="跨口径因子复核" tabIndex={0}>
        <table className="os-grid">
          <thead>
            <tr>
              <th>股票池与处理</th>
              <th>留出 IC</th>
              <th>BH q</th>
              <th>方向及 BH</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(checks.rows).map(([name, cells]) => {
              const v = cells[k]
              return (
                <tr key={name}>
                  <th>{name.replace("沪深", "")}</th>
                  <td>{num(v.ic)}</td>
                  <td>{prob(v.q)}</td>
                  <td className={v.confirmed ? "os-good" : ""}>
                    {v.ic == null ? "—" : v.confirmed ? "通过" : "未通过"}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p>
        最大 p 来自{j.weakest}。取每项最大的 p 值，缺测记为 1，再对 60 项校正。 本项 BH q 为 {prob(j.q)}，BY q
        为 {prob(j.by)}。{j.sign ? "十组的三段 IC 和留出组差均正。" : "有方向不符或缺失的设置。"}
      </p>
      <Button tone="link" onClick={() => checksCsv(r)}>
        <Download />
        导出 600 项结果
      </Button>
    </details>
  )
}
function Detail({ report: r, field: k, mode, stage, examine }: { examine: (k: Feature) => void } & Inspect) {
  const p = r.phases[stage]!
  const s = p[mode][k]
  const why = r.fit.reasons[k]
  const excluded =
    k === "market_cap" && mode === "adjusted" && ["size", "industry_size"].includes(r.design.control)
  return (
    <aside className="os-box os-signal">
      <div className="os-flex">
        <h2>{label(k)}</h2>
        <Button tone="link" onClick={() => examine(k)}>
          单因子研究
          <ArrowRight />
        </Button>
      </div>
      <p>{features[k][2]}</p>
      <div className="os-tags">
        <span>{family(k)}</span>
        <span>{features[k][1] === "high" ? "高值优先" : "低值优先"}</span>
        <span>{mode === "raw" ? "原始排名" : controls[r.design.control]}</span>
      </div>
      <div className="os-why">
        <b>训练筛选</b> {reasonText(why)}
        {why.reason === "selected" && " · 占 " + pct(r.fit.shrunk[r.fit.fields.indexOf(k)])}
        <small>按预设处理后的训练样本决定，查看原始排名不改变筛选。</small>
      </div>
      {excluded ? (
        <p className="os-warn">总市值无法对自身做市值中性化。切换到原始排名可查看结果。</p>
      ) : (
        <>
          <div className="os-flex">
            <h3>{phases[stage]}证据</h3>
            <span>
              {s.valid} / {s.periods} 个有效月
            </span>
          </div>
          <div className="os-nums">
            <div>
              <b>{num(s.ic)}</b>月均 Rank IC
            </div>
            <div>
              <b>{num(s.ir, 2)}</b>月度 ICIR
            </div>
            <div>
              <b>{pct(s.positive, 0)}</b>正 IC 占比
            </div>
            <div>
              <b>{prob(s.p)}</b>双侧 p
            </div>
            <div>
              <b>{prob(s.q)}</b>BH 校正
            </div>
            <div>
              <b>{prob(s.by)}</b>BY 校正
            </div>
          </div>
          <p>
            95% 区间 [{num(s.low)}, {num(s.high)}] · 覆盖 {pct(s.coverage, 1)} · 月均 {num(s.average_n, 0)} 只
          </p>
          <CheckRows r={r} k={k} />
          <History key={stage + k + mode} report={r} field={k} mode={mode} stage={stage} />
          <Quintiles s={s} />
          <div className="os-robust">
            <h3>市值加权后还有差异吗</h3>
            {s.weighted != null ? (
              <>
                <div>
                  <span>最高 − 最低 · {s.weighted_n} 月</span>
                  <b>{bp(s.weighted)} 个百分点</b>
                </div>
                <p>
                  95% 区间 [{bp(s.weighted_low)}, {bp(s.weighted_high)}] · BH q {prob(s.weighted_q)}
                  。按沪深主板的 20% 和 80% 分位划组，组内按当时总市值加权。此项为追加检验。
                </p>
              </>
            ) : (
              <p>主板样本、组内数量或分数差异不足。</p>
            )}
          </div>
          <div className="os-robust">
            <h3>排名相关性复核</h3>
            {(
              [
                ["原始全样本", p.raw[k].ic],
                ["相同样本原始值", p.adjusted[k].matched],
                ["按实验处理", p.adjusted[k].ic],
                ["行业公告一年内 " + p.adjusted[k].recent_n + " 个月", p.adjusted[k].recent],
                ["处理后剔除小市值 30%", p.adjusted[k].ex_small],
                ["处理后只看可成交", p.adjusted[k].entered],
              ] as [string, N][]
            ).map(([a, v]) => (
              <div key={a}>
                <span>{a}</span>
                <b>{num(v)}</b>
              </div>
            ))}
            <p>后三项用来检查敏感度。可成交状态在开盘后才知道，不用于筛选。</p>
          </div>
        </>
      )}
      {excluded && <CheckRows r={r} k={k} />}
    </aside>
  )
}
export function Signals({
  report: r,
  split,
  examine,
  initial,
  canRun,
  compareControls,
}: {
  canRun: boolean
  compareControls: () => void
  report: Report
  split: Split
  examine: (k: Feature) => void
  initial?: Feature
}) {
  const [mode, setMode] = useState<Mode>("adjusted")
  const [train, training] = useState(false)
  const [field, select] = useState<Feature>(initial ?? r.fit.fields[0] ?? r.fields[0])
  const [group, filter] = useState("")
  const [term, search] = useState("")
  const [subset, show] = useState<Filter>("全部因子")
  const [sort, order] = useState<Sort>("priority")
  const [dir, asc] = useState(false)
  const stage = train ? "train" : split
  const table = r.phases[stage]![mode]
  const values = r.phases.holdout?.[mode]
  const choices: Filter[] = [
    "全部因子",
    "训练入选",
    ...(r.checks ? (["跨口径通过"] as const) : []),
    ...(values ? (["通过 BH", "BY 也通过", "加权组差通过"] as const) : []),
    "IC 为负",
    ...(values ? (["证据不足"] as const) : []),
  ]
  const matches = (k: Feature, f: Filter) => {
    const s = table[k],
      h = values?.[k]
    switch (f) {
      case "训练入选":
        return r.fit.fields.includes(k)
      case "跨口径通过":
        return r.checks?.joint[k].passes === 10
      case "通过 BH":
        return !!h?.confirmed
      case "BY 也通过":
        return h?.confirmed && h.by != null && h.by <= 0.1
      case "加权组差通过":
        return h && h.weighted_q != null && h.weighted_q <= 0.1 && (h.weighted ?? 0) > 0
      case "IC 为负":
        return s.ic != null && s.ic < 0
      case "证据不足":
        return h && !h.confirmed && h.ic != null
      default:
        return true
    }
  }
  const list = r.fields.filter((k) => match(k, term) && (!group || family(k) === group))
  const priority = (k: Feature) =>
    r.fit.fields.includes(k) ? 100 - r.fit.fields.indexOf(k) : (r.phases.train[mode][k].ir ?? -999)
  const rows = list
    .filter((k) => matches(k, subset))
    .sort((a, b) => {
      if (sort === "name") return (dir ? 1 : -1) * label(a).localeCompare(label(b), "zh-CN")
      const x = sort === "priority" ? priority(a) : table[a][sort],
        y = sort === "priority" ? priority(b) : table[b][sort]
      return x == null ? +(y != null) : y == null ? -1 : (dir ? 1 : -1) * (x - y)
    })
  const active = rows.includes(field) ? field : rows[0]
  function heading(text: string, key: Sort) {
    return (
      <th aria-sort={sort === key ? (dir ? "ascending" : "descending") : "none"}>
        <button
          onClick={() => {
            asc(key === sort ? !dir : ["name", "q", "weighted_q"].includes(key))
            order(key)
          }}
        >
          {text}
          {sort === key ? dir ? " ↑" : " ↓" : <ArrowUpDown />}
        </button>
      </th>
    )
  }
  function focus(k: Feature) {
    select(k)
    if (matchMedia("(max-width: 1079px)").matches)
      requestAnimationFrame(() =>
        document.querySelector(".os-signal")?.scrollIntoView({ behavior: "instant", block: "start" }),
      )
  }
  return (
    <div className="os-factor-layout">
      <section className="os-box os-factor-table">
        <div className="os-flex">
          <h2>
            因子筛选
            <small>
              {rows.length} / {r.fields.length}
            </small>
          </h2>
          <div className="os-actions">
            {r.design.control !== "none" && (
              <div className="os-select">
                <button aria-pressed={mode === "raw"} onClick={() => setMode("raw")}>
                  原始排名
                </button>
                <button aria-pressed={mode === "adjusted"} onClick={() => setMode("adjusted")}>
                  {controls[r.design.control]}
                </button>
              </div>
            )}
            <Button tone="link" onClick={() => factorsCsv(r)}>
              <Download /> 因子表
            </Button>
            <Button tone="link" onClick={() => monthsCsv(r)}>
              逐月 IC
            </Button>
          </div>
        </div>
        <div className="os-search">
          <label>
            <Search />
            <input
              aria-label="查找检验因子"
              type="search"
              value={term}
              placeholder="因子名称、代码、公式"
              onChange={(e) => search(e.target.value)}
            />
          </label>
          <select value={group} aria-label="因子类别" onChange={(e) => filter(e.target.value)}>
            <option value="">全部类别</option>
            {categories.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
          <div className="os-select">
            <button aria-pressed={train} onClick={() => training(true)}>
              训练期
            </button>
            <button aria-pressed={!train} onClick={() => training(false)}>
              {phases[split]}
            </button>
          </div>
        </div>
        <div className="os-filters">
          {choices.map((f) => (
            <button key={f} aria-pressed={subset === f} onClick={() => show(f)}>
              {f} <b>{list.filter((k) => matches(k, f)).length}</b>
            </button>
          ))}
        </div>
        <p className="os-small">
          IC 衡量排名与随后一个月收益的关系，正值表示符合预设方向。
          {values ? "通过情况按留出期检验，指标列显示" + phases[stage] + "。" : "留出期尚未查看。"}
        </p>
        {r.slot !== "custom" &&
          (r.checks ? (
            <div className="os-cross-note">
              <span>
                主板、全市场各 5 种处理 ·{" "}
                {r.fields.filter((k) => r.checks!.joint[k].conservative === 10).length} 项在十组中均通过
                BY。十组共用样本，属于追加复核。
              </span>
              <Button tone="link" onClick={() => checksCsv(r)}>
                跨口径表
              </Button>
            </div>
          ) : (
            <div className="os-cross-note">
              <span>追加检验两个股票池与五种处理。约需几分钟，不改变训练结果。</span>
              <Button tone="link" disabled={!canRun} onClick={compareControls}>
                跨口径复核
              </Button>
            </div>
          ))}
        <div className="os-scroll os-ranking">
          <table className="os-grid">
            <thead>
              <tr>
                {heading("因子", "name")}
                {heading("训练筛选", "priority")}
                {stageKeys.map((k) =>
                  r.phases[k] ? (
                    stage === k ? (
                      <Fragment key={k}>{heading(phases[k].slice(0, 2) + " IC", "ic")}</Fragment>
                    ) : (
                      <th key={k} className="os-secondary-period">
                        {phases[k].slice(0, 2)} IC
                      </th>
                    )
                  ) : null,
                )}
                {values && <th>留出证据</th>}
                {r.checks && <th>跨口径</th>}
                {heading("BH q", "q")}
                {heading("分组差", "spread")}
                {heading("覆盖", "coverage")}
                {heading("正 IC", "positive")}
                {heading("ICIR", "ir")}
                {heading("市值加权组差", "weighted")}
                {heading("加权 BH q", "weighted_q")}
              </tr>
            </thead>
            <tbody {...browseRows}>
              {rows.map((k) => {
                const t = table[k],
                  why = r.fit.reasons[k],
                  held = values?.[k]
                return (
                  <tr key={k} className={active === k ? "os-act" : ""} onClick={() => focus(k)}>
                    <th>
                      <button
                        data-browse=""
                        aria-description="上下方向键切换因子"
                        aria-pressed={active === k}
                        onClick={(e) => {
                          e.stopPropagation()
                          focus(k)
                        }}
                      >
                        {label(k)}
                        <small>
                          {family(k)} · {features[k][1] === "high" ? "高" : "低"}值优先
                        </small>
                      </button>
                    </th>
                    <td title={reasonText(why)}>
                      {why.reason === "selected" ? (
                        <span className="os-badge">
                          <Check /> {fmt(r.fit.shrunk[r.fit.fields.indexOf(k)], 1)}%
                        </span>
                      ) : why.peer ? (
                        "与" + label(why.peer) + "重合"
                      ) : (
                        reasonText(why)
                      )}
                    </td>
                    {stageKeys.map((p) => {
                      const s = r.phases[p]?.[mode][k]
                      return s ? (
                        <td key={p} className={p === stage ? "qa-active-num" : "os-secondary-period"}>
                          <span
                            className="os-ic"
                            style={
                              {
                                "--amount": Math.min(100, Math.abs(s.ic ?? 0) * 900) + "%",
                                "--tint-sign": (s.ic ?? 0) >= 0 ? "var(--selection)" : "var(--warn-bg)",
                              } as CSSProperties
                            }
                          >
                            {num(s.ic)}
                          </span>
                        </td>
                      ) : null
                    })}
                    {held && (
                      <td>
                        <span className={held.confirmed ? "os-good" : "os-small"}>{evidence(held)}</span>
                      </td>
                    )}
                    {r.checks && (
                      <td className={r.checks.joint[k].passes === 10 ? "os-good" : ""}>
                        {r.checks.joint[k].passes} / 10
                      </td>
                    )}
                    <td>{prob(t.q)}</td>
                    <td>{bp(t.spread)}</td>
                    <td>{pct(t.coverage, 0)}</td>
                    <td>{pct(t.positive, 0)}</td>
                    <td>{num(t.ir, 2)}</td>
                    <td>{bp(t.weighted)}</td>
                    <td>{prob(t.weighted_q)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {!active && (
            <div className="os-empty">
              没有符合条件的因子。
              <Button
                tone="link"
                onClick={() => {
                  show("全部因子")
                  search("")
                  filter("")
                }}
              >
                清空筛选
              </Button>
            </div>
          )}
        </div>
        <p className="os-small">
          先列训练入选项，其余按训练 ICIR 排列。通过 BH 要求三个阶段 IC 均为正、留出分组差为正且 BH q ≤
          0.10。BY 对相关性更保守。组差以百分点计。加权组差通过指留出期按市值加权的组差为正且其独立检验 BH q ≤
          0.10。
        </p>
      </section>
      {active && <Detail report={r} mode={mode} stage={stage} field={active} examine={examine} />}
    </div>
  )
}
