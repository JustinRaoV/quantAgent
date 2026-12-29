import { useDeferredValue, useEffect, useMemo, useState } from "react"
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  ListFilter,
  LoaderCircle,
  Search,
} from "lucide-react"
import { api, err, fmt, money, pct } from "../data"
import { Button, ErrorLine, IconButton, Modal } from "../ui"
import { encode, saveCsv } from "../csv"
import {
  costLabels,
  fundamental,
  labelBound,
  type Feature,
  features,
  name,
  percent,
  root,
  shown,
  tone,
  type Assets,
  type Catalog,
  type Cycle,
  type Order,
  type PickRow,
  type Filing,
  type Rejection,
  type Selection,
  type Selector,
  type Snapshot,
} from "./model"
import { PolicyTable } from "./PolicyTable"
import type { AuditTab } from "./Dashboard"
import { Diagnostics } from "./Diagnostics"
import { Evidence, dateNumber } from "./Evidence"
import { closingRows, controls } from "./model"
import { HoldingFactors } from "./HoldingFactors"
import type { BasketSnapshot } from "./basket"

function Security({ assets, symbol }: { assets: Assets; symbol: string }) {
  const current = assets.get(symbol)
  return (
    <span className="eq-security" title="简称仅供查找，来自本版目录，不用于历史打分">
      <b>{current?.name || symbol}</b>
      <small>
        {symbol}
        {current?.previous?.symbol === symbol ? " · 原代码" : ""}
      </small>
    </span>
  )
}
function Attribution({
  p,
  fingerprint,
  s,
  assets,
  signal,
  close,
}: {
  p: PickRow
  fingerprint: string
  s: Selector
  assets: Assets
  signal: string
  close: () => void
}) {
  const sum = s.factors.reduce((v, f) => v + Number(f.weight), 0)
  const status = p.kept ? "留仓" : p.selected ? "新入选" : "未入选"
  const [evidence, inspect] = useState<Feature>()
  return (
    <Modal
      title={name(assets, p.symbol) + " · 评分明细"}
      subtitle={p.symbol + "　" + signal + " 收盘，按该期合格股票计算"}
      onDismiss={close}
    >
      <div className="eq-modal-content">
        <div className="eq-mini">
          <div>
            <small>总分</small>
            <b>{fmt(p.score, 2)}</b>
          </div>
          <div>
            <small>排名</small>
            <b>{fmt(p.rank, 0)}</b>
          </div>
          <div>
            <small>目标占比</small>
            <b>{pct(p.weight)}</b>
          </div>
          <div>
            <small>本期</small>
            <b>{status}</b>
          </div>
        </div>
        {s.neutralize && s.neutralize !== "none" && (
          <p className="eq-note">
            {controls[s.neutralize]} · 分位得分按去极值和回归后的残差计算。下方原始值保留原单位。
          </p>
        )}
        {p.industry_code != null && (
          <p className="eq-note">
            当期行业大类 {String(p.industry_code).padStart(2, "0")}
            {s.max_per_industry ? " · 同行业目标上限 " + s.max_per_industry + " 只" : ""}
          </p>
        )}
        {p.filing && (
          <div className="fl-ref">
            <span>报告期 {dateNumber(p.filing.period)}</span>
            <span>
              {p.filing.confirmed ? "实际披露" : "来源公告"} {dateNumber(p.filing.published)}
            </span>
            <span>版本 {dateNumber(p.filing.known)}</span>
          </div>
        )}
        {s.bounds?.map((b, i) => (
          <div className="eq-between fl-filtered" key={b.field}>
            <small>
              {features[b.field][0]} {labelBound(b)} · 达标
            </small>
            {p.filtered && (
              <button disabled={!fundamental(b.field)} onClick={() => inspect(b.field)}>
                原值 {shown(b.field, p.filtered[i])}
                {p.quantiles?.[b.field] != null ? " · " + fmt(p.quantiles[b.field]!) + "分位" : ""}
                {fundamental(b.field) ? " ↗" : ""}
              </button>
            )}
          </div>
        ))}
        {s.factors.map((f, i) => {
          const weight = Number(f.weight) / sum,
            contribution = weight * p.percentiles[i]
          return (
            <div className="eq-factor-detail" key={f.field}>
              <div className="eq-between">
                <b>
                  {features[f.field][0]} · {shown(f.field, p.values[i])}
                  {fundamental(f.field) && (
                    <button className="fl-link" onClick={() => inspect(f.field)}>
                      查财报
                    </button>
                  )}
                </b>
                <strong>{fmt(contribution, 2)} 分</strong>
              </div>
              <div className="eq-percent-track">
                <i style={{ width: p.percentiles[i] + "%" }} />
              </div>
              <div className="eq-between">
                <small>
                  {f.direction === "high" ? "高" : "低"}值优先 · 得分百分位 {fmt(p.percentiles[i])}
                </small>
                <small>权重 {pct(weight * 100)}</small>
              </div>
            </div>
          )
        })}
        <p className="eq-note">
          综合分为方向调整后的百分位加权平均。计划选 {s.count} 只，
          {s.buffer
            ? "原持仓在前 " + (s.count + s.buffer) + " 名优先保留，余下按排名补齐。"
            : "按综合分降序选择。"}
          {p.selected
            ? "最终持仓请核对本期执行记录。"
            : p.rank <= s.count
              ? "本期已有持仓占用缓冲名额。"
              : "未排入可用名额。"}
        </p>
        <small>
          收盘 {money(p.price)}　近 20 日均成交额 {fmt(p.amount, 0)} 万元
        </small>
        {evidence && (
          <Evidence
            fingerprint={fingerprint}
            field={evidence}
            title={name(assets, p.symbol)}
            symbol={p.symbol}
            signal={signal}
            maxAge={s.max_report_days}
            requireCalendar={s.require_calendar}
            close={() => inspect(undefined)}
          />
        )}
      </div>
    </Modal>
  )
}
function ScoreTable({
  rows,
  fingerprint,
  s,
  assets,
  scores,
  signal,
}: {
  rows: PickRow[]
  fingerprint: string
  s: Selector
  assets: Assets
  scores: boolean
  signal: string
}) {
  const [focus, select] = useState<PickRow>()
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="因子排名">
        <table className="eq-table eq-ranking">
          <thead>
            <tr>
              <th>排名</th>
              <th>证券</th>
              <th>总分</th>
              {s.factors.map((f) => (
                <th key={f.field} title={features[f.field][2]}>
                  {features[f.field][0]} {f.direction === "high" ? "↑" : "↓"}
                </th>
              ))}
              <th>目标占比</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.symbol}>
                <td>
                  <span className={"eq-rank " + (p.selected ? "on" : "")}>{p.rank}</span>
                </td>
                <td>
                  <Security symbol={p.symbol} assets={assets} />
                </td>
                <td>
                  <button
                    type="button"
                    title="查看每个因子的得分与贡献"
                    aria-label={fmt(p.score, 2) + " 分 · " + p.symbol + " 评分明细"}
                    onClick={() => select(p)}
                    className="eq-score"
                    style={{ backgroundSize: p.score + "% 3px" }}
                  >
                    {fmt(p.score, 2)}
                  </button>
                </td>
                {s.factors.map((f, k) => (
                  <td
                    key={f.field}
                    title={scores ? "原值 " + shown(f.field, p.values[k]) : "百分位 " + fmt(p.percentiles[k])}
                  >
                    {scores ? fmt(p.percentiles[k]) : shown(f.field, p.values[k])}
                  </td>
                ))}
                <td>
                  {p.selected ? (
                    <>
                      <span className="eq-picked">{p.kept ? "留仓" : "入选"}</span> {pct(p.weight)}
                    </>
                  ) : (
                    "未入选"
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {focus && (
        <Attribution
          fingerprint={fingerprint}
          p={focus}
          s={s}
          assets={assets}
          signal={signal}
          close={() => select(undefined)}
        />
      )}
    </>
  )
}
function ScoresToggle({ scores, set }: { scores: boolean; set: (v: boolean) => void }) {
  return (
    <div className="segments">
      <button aria-pressed={!scores} onClick={() => set(false)}>
        原值
      </button>
      <button aria-pressed={scores} onClick={() => set(true)}>
        百分位
      </button>
    </div>
  )
}
export function FullScreen({
  snapshot,
  cycle,
  catalog,
  assets,
  close,
  initial = "",
  preview = false,
}: {
  preview?: boolean
  snapshot: Pick<Snapshot, "study"> & { result: Pick<Snapshot["result"], "fingerprint"> }
  cycle: Pick<Cycle, "signal" | "prior">
  catalog: Catalog
  assets: Assets
  close: () => void
  initial?: string
}) {
  const [res, set] = useState<Selection>()
  const [evidence, inspect] = useState<{ symbol: string; field: Feature }>()
  const [error, fail] = useState("")
  const [q, search] = useState(initial),
    [mode, filter] = useState("rank"),
    [size, more] = useState(35)
  const [scores, show] = useState(false)
  const query = useDeferredValue(q).trim().toUpperCase()
  const study = snapshot.study
  const model = study.selector!
  useEffect(() => {
    let active = true
    void api<Selection>(root + "/signal", {
      study,
      signal: cycle.signal,
      prior: cycle.prior,
      fingerprint: snapshot.result.fingerprint,
    })
      .then((value) => {
        if (active) set(value)
      })
      .catch((e) => {
        if (active) fail(err(e))
      })
    return () => {
      active = false
    }
  }, [study, cycle, snapshot.result.fingerprint])
  const test = (symbol: string) =>
    !query || (symbol + " " + name(assets, symbol)).toUpperCase().includes(query)
  const excluded = res
    ? Object.entries(res.removed ?? {})
        .flatMap(([reason, idx]) =>
          idx.map((id) => {
            const item = catalog.assets[id]
            const symbol =
              item.previous && cycle.signal < item.previous.until ? item.previous.symbol : item.symbol
            return { reason, symbol, issue: res.issues?.[id] }
          }),
        )
        .filter((x) => test(x.symbol))
    : []
  const data = res?.rows.filter((x) => test(x.symbol)) ?? []
  const choices = excluded.filter((x) => mode === "all" || x.reason === mode)
  function detail(reason: string, issue?: Rejection) {
    if (!issue) return catalog.reasons[reason]
    const k = issue.field,
      b = model.bounds?.find((v) => v.field === k)
    return reason === "bounds" && b && issue.value != null
      ? features[k][0] +
          " " +
          shown(k, issue.value) +
          (b.scale === "percentile" && issue.metric != null ? "（" + fmt(issue.metric) + "分位）" : "") +
          "，需 " +
          labelBound(b)
      : features[k][0] + " · " + catalog.reasons[reason]
  }
  function rejection({ reason, symbol, issue }: (typeof excluded)[number]) {
    return (
      <div className="eq-between" key={symbol}>
        <Security assets={assets} symbol={symbol} />
        <div className="fl-reason">
          <span>{detail(reason, issue)}</span>
          {issue && fundamental(issue.field) && (
            <button className="fl-link" onClick={() => inspect({ symbol, field: issue.field })}>
              查财报 ↗
            </button>
          )}
        </div>
      </div>
    )
  }
  function download() {
    if (!res) return
    const stamp = (r?: Filing | null) =>
      r
        ? [
            dateNumber(r.period),
            dateNumber(r.published),
            dateNumber(r.known),
            r.confirmed ? "披露日历" : "来源公告",
          ]
        : ["", "", "", ""]
    const bounds = model.bounds ?? []
    const lines = [
      encode([
        "信号日",
        "代码",
        "目录简称",
        "结果",
        "排名",
        "总分",
        "计划权重%",
        "当日收盘",
        "20日均额万元",
        "最近报告期",
        "公告日",
        "版本日",
        "日期依据",
        "历史库指纹",
        ...bounds.flatMap((b) => [features[b.field][0] + " 门槛 " + labelBound(b) + " 原值", "基础池百分位"]),
        ...model.factors.flatMap((f) => [features[f.field][0] + features[f.field][3], "方向调整后百分位"]),
      ]),
    ]
    for (const p of res.rows)
      lines.push(
        encode([
          cycle.signal,
          p.symbol,
          name(assets, p.symbol),
          p.selected ? (p.kept ? "留仓" : "入选") : "未入选",
          p.rank,
          p.score,
          p.weight,
          p.price,
          p.amount,
          ...stamp(p.filing),
          snapshot.result.fingerprint,
          ...bounds.flatMap((b, i) => [p.filtered?.[i], p.quantiles?.[b.field]]),
          ...p.values.flatMap((v, k) => [v, p.percentiles[k]]),
        ]),
      )
    for (const [reason, idx] of Object.entries(res.removed ?? {}))
      for (const id of idx) {
        const a = catalog.assets[id],
          symbol = a.previous && cycle.signal < a.previous.until ? a.previous.symbol : a.symbol
        const issue = res.issues?.[id]
        lines.push(
          encode([
            cycle.signal,
            symbol,
            a.name,
            detail(reason, issue),
            "",
            "",
            "",
            "",
            "",
            ...stamp(issue?.filing),
            snapshot.result.fingerprint,
            ...bounds.flatMap((b) =>
              issue?.field === b.field
                ? [issue.value, b.scale === "percentile" ? issue.metric : null]
                : [null, null],
            ),
            ...model.factors.flatMap((f) => (issue?.field === f.field ? [issue.value, null] : [null, null])),
          ]),
        )
      }
    saveCsv(lines, "选股截面-" + cycle.signal + ".csv")
  }
  return (
    <Modal
      wide
      title={"历史选股截面 · " + cycle.signal}
      subtitle={
        preview
          ? "草稿按当日收盘模拟首次建仓，未应用原仓缓冲或成交约束。可搜索股票查看第一条未通过的条件。"
          : "按当日上市区间与板块确定股票池。输入代码可查排名或第一项未通过的条件。"
      }
      onDismiss={close}
    >
      {error ? (
        <ErrorLine error={error} />
      ) : !res ? (
        <div className="eq-loading">
          <LoaderCircle className="spin" />
          重算当期股票池…
        </div>
      ) : (
        <div className="eq-modal-content">
          <div className="eq-search">
            <Search />
            <input
              type="search"
              autoFocus
              aria-label="查排名或落选原因"
              value={q}
              onChange={(e) => {
                search(e.currentTarget.value)
                more(35)
              }}
              placeholder="输入代码或简称，查排名或落选原因"
            />
          </div>
          <div className="eq-between eq-wrap">
            <div className="eq-menu">
              <select
                aria-label="排名或过滤原因"
                value={mode}
                onChange={(e) => {
                  filter(e.currentTarget.value)
                  more(35)
                }}
              >
                <option value="rank">参与排名 · {fmt(data.length, 0)}</option>
                <option value="all">被过滤 · {fmt(excluded.length, 0)}</option>
                {Object.entries(res.excluded)
                  .filter(([, n]) => n)
                  .map(([k, n]) => (
                    <option value={k} key={k}>
                      {catalog.reasons[k]} · {n}
                    </option>
                  ))}
              </select>
              {mode === "rank" && <ScoresToggle scores={scores} set={show} />}
            </div>
            <Button onClick={download}>
              <Download />
              导出全池
            </Button>
          </div>
          {mode === "rank" && data.length > 0 ? (
            <ScoreTable
              fingerprint={snapshot.result.fingerprint}
              signal={cycle.signal}
              s={model}
              rows={data.slice(0, size)}
              assets={assets}
              scores={scores}
            />
          ) : mode !== "rank" && choices.length > 0 ? (
            <div className="eq-excluded">{choices.slice(0, size).map(rejection)}</div>
          ) : (
            !(query && mode === "rank" && excluded.length) && <div className="eq-empty">没有匹配结果</div>
          )}
          {query && mode === "rank" && excluded.length > 0 && (
            <div className="eq-excluded">{excluded.slice(0, 8).map(rejection)}</div>
          )}
          {evidence && (
            <Evidence
              {...evidence}
              fingerprint={snapshot.result.fingerprint}
              title={name(assets, evidence.symbol)}
              signal={cycle.signal}
              maxAge={model.max_report_days}
              requireCalendar={model.require_calendar}
              close={() => inspect(undefined)}
            />
          )}
          {query && mode === "rank" && !excluded.length && !data.length && (
            <p className="eq-note">
              只有当日已上市、尚未退市且板块符合设置的股票会出现在这里。股票简称为本版目录名。
            </p>
          )}
          {(mode === "rank" ? data : choices).length > size && (
            <Button onClick={() => more(size + 60)}>再显示 60 条</Button>
          )}
          <p className="eq-note">
            ↑ 偏好高值，↓
            偏好低值。方向调整后的百分位乘以相对权重再求和。并列值取平均，综合同分按当时代码升序。留仓缓冲{" "}
            {model.buffer} 名。简称按当前或最后一次目录显示。
            {res?.industry && (
              <span>
                {" "}
                使用{" "}
                <a href={res.industry.page} target="_blank" rel="noreferrer">
                  {res.industry.quarter} 行业大类
                </a>
                ，公告距信号 {res.industry.age} 天。
                {model.max_per_industry ? "同行业目标上限 " + model.max_per_industry + " 只。" : ""}
              </span>
            )}
          </p>
        </div>
      )}
    </Modal>
  )
}

function OrderTable({ rows, assets }: { rows: Order[]; assets: Assets }) {
  const [item, show] = useState<Order>()
  if (!rows.length) return <p className="eq-empty">本期没有符合条件的调整。</p>
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="模拟委托明细">
        <table className="eq-table">
          <thead>
            <tr>
              <th>检查日</th>
              <th>证券</th>
              <th>方向</th>
              <th>计划数量</th>
              <th>成交价</th>
              <th>费用</th>
              <th>结果与依据</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t, i) => (
              <tr key={t.symbol + t.day + i}>
                <td>{t.day}</td>
                <td>
                  <Security symbol={t.symbol} assets={assets} />
                </td>
                <td className={t.side === "buy" ? "positive" : "negative"}>
                  {t.side === "buy" ? "买入" : "卖出"}
                </td>
                <td>{fmt(t.quantity, 0)}</td>
                <td>{t.reason ? "—" : fmt(t.open, 3, 2)}</td>
                <td>{money(t.cost)}</td>
                <td>
                  <button className={"eq-table-link " + (t.reason ? "muted" : "")} onClick={() => show(t)}>
                    {t.reason || "已成交"}
                    <ChevronRight />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {item && (
        <Modal
          title={(item.side === "buy" ? "买入" : "卖出") + " · " + name(assets, item.symbol)}
          subtitle={item.symbol + " · " + (item.reason || "模拟成交")}
          onDismiss={() => show(undefined)}
        >
          <div className="eq-receipt">
            {[
              ["选股与权重截止", item.cycle],
              ["定量日收盘", item.placed + " · " + fmt(item.reference, 3, 2)],
              ["事前计划", fmt(item.quantity, 0) + " 股 / 份"],
              ["成交量上限", fmt(item.volume_cap, 0) + " 股 / 份"],
              ["买入限价", money(item.limit, "CNY", 3)],
              ["预留金额", money(item.reserved)],
              ["下一交易日", item.day],
              ["开盘价", money(item.open, "CNY", 3)],
              ["跌停 / 涨停", fmt(item.down, 3, 2) + " / " + fmt(item.up, 3, 2)],
              ["模拟成交额", money(item.value)],
              ...Object.entries(costLabels).map(([k, label]) => [
                label,
                money(item.fees?.[k as keyof typeof costLabels]),
              ]),
              ["成交后现金", money(item.cash)],
              ...(item.day_volume
                ? [
                    ["全天成交量 · 事后", fmt(item.day_volume, 0)],
                    ["模拟成交占全天", pct(item.volume_pct, 4)],
                  ]
                : []),
            ].map(([k, v]) => (
              <div className="eq-between" key={k}>
                <span>{k}</span>
                <b>{v}</b>
              </div>
            ))}
          </div>
          <p className="eq-note">
            在定量日收盘后冻结数量。未执行的调整不收费，不换入后面排名的股票。滑点单独计费。
          </p>
        </Modal>
      )}
    </>
  )
}
function Targets({ cycle, assets }: { cycle: Cycle; assets: Assets }) {
  const c = cycle.closing
  const positions = closingRows(cycle)
  const cashGoal = Math.max(0, 100 - positions.reduce((a, t) => a + t.weight, 0))
  const gap = (v: number | null) =>
    v == null ? "—" : (v >= 0.005 ? "+" : "") + fmt(Math.abs(v) < 0.005 ? 0 : v)
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="目标与调仓前持仓">
        <table className="eq-table eq-targets">
          <thead>
            <tr>
              <th>证券</th>
              <th>目标权重</th>
              <th>执行后仓位</th>
              <th>
                偏差<span>（百分点）</span>
              </th>
              <th>持有股 / 份</th>
              <th>调仓前市值</th>
            </tr>
          </thead>
          <tbody>
            {positions.map((x) => (
              <tr key={x.symbol}>
                <td>
                  <Security symbol={x.code} assets={assets} />
                </td>
                <td>
                  {pct(x.weight)}
                  <small>{money(x.target)}</small>
                </td>
                <td>
                  <b>{pct(x.actual)}</b>
                  <small>{money(x.after)}</small>
                </td>
                <td className={Math.abs(x.deviation ?? 0) >= 1 ? "eq-drift" : ""}>{gap(x.deviation)}</td>
                <td>
                  {fmt(x.held, 0)}
                  {(x.reason || x.locked || x.code !== x.symbol) && (
                    <small>{x.locked ? "换股等待上市" : x.reason || "原 " + x.symbol}</small>
                  )}
                </td>
                <td>{money(x.before)}</td>
              </tr>
            ))}
            <tr>
              <td>现金及应收</td>
              <td>
                {pct(cashGoal)}
                <small>{money((+cycle.nav * cashGoal) / 100)}</small>
              </td>
              <td>
                <b>{pct(c.liquid_weight)}</b>
                <small>{money(+c.cash + +c.receivable)}</small>
              </td>
              <td>{gap(c.liquid_weight == null ? null : c.liquid_weight - cashGoal)}</td>
              <td>—</td>
              <td>{money(+cycle.nav - positions.reduce((v, t) => v + +t.before, 0))}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="eq-note">
        {cycle.signal} 收盘资产 {money(cycle.nav)}，按目标权重计算金额。{c.day} 收盘资产 {money(c.nav)}
        ，其中可用现金 {money(c.cash)}，应收 {money(c.receivable)}
        。偏差单位为百分点，包含成交限制、成本和价格变化。{cycle.pending ? "区间结束时仍有买单待执行。" : ""}
      </p>
    </>
  )
}
function CycleView({
  cycle,
  assets,
  catalog,
  snapshot,
  change,
  index,
}: {
  cycle: Cycle
  index: number
  change: (k: number) => void
  assets: Assets
  catalog: Catalog
  snapshot: Snapshot
}) {
  const [full, show] = useState(false),
    [scores, mark] = useState(false),
    [extra, extend] = useState(false)
  const [pane, switchPane] = useState(cycle.screen ? "选股" : cycle.policy ? "配置" : "目标")
  const { result: r, study: s } = snapshot
  const p = cycle.screen
  const picks = p?.rows.filter((row) => row.selected || extra) ?? []
  return (
    <>
      <div className="eq-cycle-head eq-between">
        <div className="eq-menu">
          <IconButton title="上一期" disabled={index === 0} onClick={() => change(index - 1)}>
            <ChevronLeft />
          </IconButton>
          <select
            aria-label="选择调仓期"
            value={index}
            onChange={(e) => change(Number(e.currentTarget.value))}
          >
            {r.cycles.map((c, i) => (
              <option key={c.signal} value={i}>
                {c.first} · 第 {i + 1} 期
              </option>
            ))}
          </select>
          <IconButton
            title="下一期"
            disabled={index === r.cycles.length - 1}
            onClick={() => change(index + 1)}
          >
            <ChevronRight />
          </IconButton>
        </div>
        <div className="segments">
          {[...(p ? ["选股"] : []), ...(cycle.policy ? ["配置"] : []), "目标", "执行"].map((v) => (
            <button key={v} aria-pressed={v === pane} onClick={() => switchPane(v)}>
              {v}
            </button>
          ))}
        </div>
      </div>
      <div className="eq-path">
        <span>{cycle.signal} 收盘决策</span>
        <ArrowRight />
        <span>
          {cycle.first.slice(5)} {cycle.deferred ? "检查卖单" : "检查委托"}
        </span>
        {cycle.deferred && (
          <>
            <ArrowRight />
            <span>{cycle.buy_day?.slice(5) ?? (cycle.pending ? "期末待执行" : "无")} 买单</span>
          </>
        )}
        <span className="eq-path-cost">
          {cycle.filled} 笔成交 · {cycle.skipped} 项未执行
        </span>
      </div>
      {cycle.superseded && <p className="eq-warn">已被下一期信号替换的买单有 {cycle.superseded} 项。</p>}
      {cycle.policy && pane === "配置" && (
        <PolicyTable p={cycle.policy} identify={(key) => name(assets, key)} />
      )}
      {p && pane === "选股" && (
        <>
          <div className="eq-funnel">
            <div>
              <small>在市</small>
              <b>{fmt(p.pool, 0)}</b>
            </div>
            <ChevronRight />
            <div>
              <small>合格</small>
              <b>{fmt(p.eligible, 0)}</b>
            </div>
            <ChevronRight />
            <div>
              <small>入选</small>
              <b>
                {p.selected} / {p.slots}
              </b>
            </div>
            <button onClick={() => show(true)}>
              <ListFilter />
              查全池
            </button>
            <ScoresToggle scores={scores} set={mark} />
          </div>
          {p.selected < p.slots && (
            <p className="eq-warn">有 {p.slots - p.selected} 个空缺，保留对应金额为现金。</p>
          )}
          {!!picks.length && (
            <ScoreTable
              fingerprint={r.fingerprint}
              signal={cycle.signal}
              s={s.selector!}
              rows={picks}
              assets={assets}
              scores={scores}
            />
          )}
          <div className="eq-between eq-aftertable">
            <small>点击总分查看因子贡献 · 简称为本版目录名</small>
            {p.rows.length > p.selected && (
              <Button tone="link" onClick={() => extend(!extra)}>
                {extra ? "只看入选" : "查看临界落选"}
              </Button>
            )}
          </div>
        </>
      )}
      {pane === "目标" && <Targets cycle={cycle} assets={assets} />}
      {pane === "执行" && (
        <OrderTable rows={r.orders.filter((o) => o.cycle === cycle.signal)} assets={assets} />
      )}
      {full && (
        <FullScreen
          snapshot={snapshot}
          cycle={cycle}
          catalog={catalog}
          assets={assets}
          close={() => show(false)}
        />
      )}
    </>
  )
}

export function Capacity({ stats }: { stats: Snapshot["result"]["stats"] }) {
  const p = stats.peak_participation
  if (!p) return null
  return (
    <p className="eq-note eq-capacity">
      <b>事后成交量核对</b>　{p.day} {p.symbol} 模拟{p.side === "buy" ? "买入" : "卖出"} {fmt(p.quantity, 0)}
      ，占当日总量 {fmt(p.volume, 0)} 的 <b>{pct(p.pct, 4)}</b>
      ，为本期最高。同日同证券按方向汇总。全天有成交不保证开盘能足额成交。
    </p>
  )
}

function CostPanel({ snapshot, assets }: { snapshot: Snapshot; assets: Assets }) {
  const r = snapshot.result
  const [q, search] = useState(""),
    [status, show] = useState("全部"),
    [size, more] = useState(35)
  const query = useDeferredValue(q).trim().toUpperCase()
  const rows = useMemo(
    () =>
      r.orders
        .filter(
          (t) =>
            (status === "全部" ||
              (status === "已成交" ? !t.reason : status === "未执行" ? !!t.reason : t.reason === status)) &&
            (!query || (t.symbol + " " + name(assets, t.symbol) + " " + t.day).toUpperCase().includes(query)),
        )
        .reverse(),
    [status, query, r, assets],
  )
  const counts = useMemo(() => {
    const m = new Map<string, number>()
    for (const t of r.orders) if (t.reason) m.set(t.reason, (m.get(t.reason) ?? 0) + 1)
    return [...m].sort((a, b) => b[1] - a[1])
  }, [r])
  return (
    <>
      <div className="eq-mini">
        {Object.entries(costLabels).map(([k, label]) => (
          <div key={k}>
            <small>{label}</small>
            <b>{money(r.stats.costs?.[k as keyof typeof costLabels] ?? 0)}</b>
          </div>
        ))}
      </div>
      <Capacity stats={r.stats} />
      <div className="eq-between eq-filters">
        <div className="eq-search">
          <Search />
          <input
            type="search"
            aria-label="筛选模拟委托"
            placeholder="代码、简称或日期"
            value={q}
            onChange={(e) => {
              search(e.currentTarget.value)
              more(35)
            }}
          />
        </div>
        <select
          aria-label="成交状态"
          value={status}
          onChange={(e) => {
            show(e.currentTarget.value)
            more(35)
          }}
        >
          <option>全部</option>
          <option>已成交</option>
          <option>未执行</option>
          {counts.map(([reason, n]) => (
            <option key={reason} value={reason}>
              {reason} · {n}
            </option>
          ))}
        </select>
        <small>{fmt(rows.length, 0)} 项</small>
      </div>
      <OrderTable rows={rows.slice(0, size)} assets={assets} />
      {rows.length > size && (
        <Button tone="link" onClick={() => more(size + 60)}>
          展开更多记录
        </Button>
      )}
      <p className="eq-note">
        双边成交额 {money(r.stats.turnover)}，总成本占初始本金{" "}
        {pct((+r.stats.trade_cost / +r.stats.initial) * 100)}
        。点击每笔结果查看计算依据。未执行项也包括不足交易单位的差额。
      </p>
    </>
  )
}
export function Portfolio({ snapshot, assets }: { snapshot: Snapshot | BasketSnapshot; assets: Assets }) {
  const r = snapshot.result
  const [tab, select] = useState<"end" | "exited" | "factors">("end")
  const all = tab === "exited",
    [size, more] = useState(40)
  const positions = all
    ? r.positions.filter((p) => !p.shares).sort((a, b) => +b.pnl - +a.pnl)
    : r.positions.filter((p) => p.shares)
  return (
    <>
      <div className="eq-between eq-wrap eq-filters">
        <div className="segments">
          <button aria-pressed={tab === "end"} onClick={() => select("end")}>
            期末持仓
          </button>
          <button aria-pressed={all} onClick={() => select("exited")}>
            已退出
          </button>
          {snapshot.summary.financial && (
            <button aria-pressed={tab === "factors"} onClick={() => select("factors")}>
              持仓因子
            </button>
          )}
        </div>
        <small>
          现金 {money(r.stats.cash)} · 应收 {money(r.stats.pending)}
        </small>
      </div>
      {tab === "factors" ? (
        <HoldingFactors snapshot={snapshot} assets={assets} />
      ) : (
        <>
          <div className="eq-scroll" tabIndex={0} role="region" aria-label="证券贡献">
            <table className="eq-table">
              <thead>
                <tr>
                  <th>证券</th>
                  <th>数量</th>
                  <th>期末市值</th>
                  <th>仓位</th>
                  <th>累计盈亏</th>
                  <th>收益贡献</th>
                </tr>
              </thead>
              <tbody>
                {positions.slice(0, size).map((p) => (
                  <tr key={p.key}>
                    <td>
                      <Security assets={assets} symbol={p.symbol} />
                    </td>
                    <td>
                      {p.frozen ? "待换股 · " : ""}
                      {fmt(p.shares, 0)}
                    </td>
                    <td>{money(p.value)}</td>
                    <td>{pct(p.weight)}</td>
                    <td className={tone(p.pnl)}>{money(p.pnl)}</td>
                    <td className={tone(p.pnl)}>{percent(p.contribution)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!positions.length && <p className="eq-empty">本组没有证券。</p>}
          {positions.length > size && (
            <Button tone="link" onClick={() => more(size + 60)}>
              展开更多记录
            </Button>
          )}
          <p className="eq-note">
            每只证券的期末市值加上历次交易净现金流与应收分红，再除以初始本金得到贡献。期末持仓与已退出标的合计盈亏为{" "}
            {money(r.stats.pnl)}。
          </p>
        </>
      )}
    </>
  )
}
function Events({ snapshot, assets }: { snapshot: Snapshot; assets: Assets }) {
  const r = snapshot.result
  const [size, more] = useState(40)
  const items = r.events.slice().reverse()
  return (
    <>
      <div className="eq-mini">
        <div>
          <small>税前分红</small>
          <b>{money(r.stats.distributions)}</b>
        </div>
        <div>
          <small>期末应收</small>
          <b>{money(r.stats.pending)}</b>
        </div>
        <div>
          <small>停牌或换股等待</small>
          <b>{r.stats.stale_days} 日</b>
        </div>
        <div>
          <small>合并换股 / 零回收</small>
          <b>
            {r.stats.exchanges} / {r.stats.delistings} 次
          </b>
        </div>
      </div>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="权益与退市记录">
        <table className="eq-table">
          <thead>
            <tr>
              <th>发生日</th>
              <th>证券</th>
              <th>事件</th>
              <th>持仓变化 / 单位权益</th>
              <th>涉及金额</th>
            </tr>
          </thead>
          <tbody>
            {items.slice(0, size).map((e, i) => (
              <tr key={i}>
                <td>{e.day}</td>
                <td>
                  <Security assets={assets} symbol={e.symbol} />
                </td>
                <td>
                  {e.kind}
                  {e.installment ? " · 第 " + e.installment + " 笔" : ""}
                  {e.source && (
                    <a
                      className="eq-pdf"
                      target="_blank"
                      rel="noopener noreferrer"
                      href={e.source}
                      title="权益实施公告"
                      aria-label={e.symbol + " 权益实施公告"}
                    >
                      <ExternalLink />
                    </a>
                  )}
                </td>
                <td>
                  {e.successor
                    ? fmt(e.shares, 0) + " 冻结 · 待转入 " + e.successor
                    : e.reset_nav
                      ? "复牌前净值 " + fmt(e.reset_nav, 4)
                      : e.per_share
                        ? fmt(e.per_share, 8, 0) +
                          (assets.get(e.symbol)?.kind === "etf" ? " 元 / 份" : " 元 / 股")
                        : e.after != null
                          ? (e.previous ? e.previous + " · " : "") +
                            fmt(e.shares, 0) +
                            " → " +
                            fmt(e.after, 0) +
                            (e.received ? " · " + e.units + " 换 " + e.received : "")
                          : e.offer != null
                            ? fmt(e.offer) + " 元认购价"
                            : (e.previous ?? (e.pay ? e.pay + " 应付" : fmt(e.shares, 0)))}
                </td>
                <td>{money(e.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!items.length && <p className="eq-empty">没有影响持仓的权益事件。</p>}
      {items.length > size && (
        <Button tone="link" onClick={() => more(size + 60)}>
          展开更多记录
        </Button>
      )}
      <p className="eq-note">
        除息日计入应收，支付日转为现金。配股不认购。换股等待期按旧股末价冻结，新股上市日收盘按整股入账。其他股票终止上市按零回收模拟。ETF
        清算款按公告分次计入，首笔发放时注销原份额。
        {+r.stats.frozen > 0 && "期末冻结市值 " + money(r.stats.frozen) + "。"}
      </p>
    </>
  )
}
export function Audit({
  snapshot,
  assets,
  catalog,
  index,
  tab,
  change,
  pick,
  select,
}: {
  snapshot: Snapshot
  assets: Assets
  catalog: Catalog
  index: number
  tab: AuditTab
  change: (k: number) => void
  pick: (t: AuditTab) => void
  select: (day: string) => void
}) {
  const { result: r } = snapshot
  const screens: AuditTab[] = ["选股与调仓", "持仓贡献", "月度收益", "成交与成本", "权益事件"]
  const [inspect, lookup] = useState<{ cycle: Cycle; symbol: string }>()
  if (snapshot.study.selector && snapshot.study.frequency !== "once") screens.splice(1, 0, "因子检验")
  if (r.preview) screens.push("期末试排")
  return (
    <section className="card eq-audit" id="eq-audit" aria-label="回测明细">
      <div role="group" aria-label="明细类型" className="eq-tabs">
        {screens.map((t) => (
          <button key={t} aria-pressed={tab === t} onClick={() => pick(t)}>
            {t === "选股与调仓" && !snapshot.study.selector ? "调仓记录" : t}
          </button>
        ))}
      </div>
      <div className="eq-audit-body">
        {tab === "选股与调仓" && (
          <CycleView
            cycle={r.cycles[index]}
            index={index}
            change={change}
            assets={assets}
            catalog={catalog}
            snapshot={snapshot}
          />
        )}
        {tab === "因子检验" && (
          <Diagnostics
            snapshot={snapshot}
            select={select}
            assets={assets}
            inspect={(entry, symbol) => {
              const cycle = r.cycles.find((c) => c.first === entry)
              if (cycle) lookup({ cycle, symbol })
            }}
          />
        )}
        {inspect && (
          <FullScreen
            cycle={inspect.cycle}
            snapshot={snapshot}
            catalog={catalog}
            assets={assets}
            initial={inspect.symbol}
            close={() => lookup(undefined)}
          />
        )}
        {tab === "持仓贡献" && <Portfolio snapshot={snapshot} assets={assets} />}
        {tab === "期末试排" && <Preview snapshot={snapshot} assets={assets} catalog={catalog} />}
        {tab === "成交与成本" && <CostPanel snapshot={snapshot} assets={assets} />}
        {tab === "权益事件" && <Events snapshot={snapshot} assets={assets} />}
        {tab === "月度收益" && <Months r={r} select={select} />}
      </div>
    </section>
  )
}

function Preview({ snapshot, assets, catalog }: { snapshot: Snapshot; assets: Assets; catalog: Catalog }) {
  const [all, show] = useState(false)
  const view = snapshot.result.preview!
  const planned = view.review
  const tickets = new Map(view.tickets?.map((t) => [t.symbol, t]))
  if (!planned)
    return (
      <>
        <h3>{view.day} 收盘 · 上期还有待检查买单</h3>
        <p className="eq-note">
          卖出检查后，按期末可用现金确定以下模拟数量。没有下一交易日的成交假设，不重设目标。若后续直接进入新调仓期，待处理买单会被新信号替换。
        </p>
        <div className="eq-scroll" tabIndex={0} role="region" aria-label="期末待执行模拟调整">
          <table className="eq-table">
            <thead>
              <tr>
                <th>证券</th>
                <th>模拟数量</th>
                <th>买入上限</th>
                <th>预留现金</th>
                <th>状态</th>
              </tr>
            </thead>
            <tbody>
              {view.pending?.map((p) => (
                <tr key={p.symbol}>
                  <td>
                    <Security symbol={p.symbol} assets={assets} />
                  </td>
                  <td>{fmt(p.quantity, 0)}</td>
                  <td>{money(p.limit, "CNY", 3)}</td>
                  <td>{money(p.reserved)}</td>
                  <td>{p.reason || "等待后续开盘"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    )
  const picks = new Map(planned.screen?.rows.filter((row) => row.selected).map((row) => [row.symbol, row]))
  const rows = planned.targets
    .map((t) => {
      const p = picks.get(t.symbol),
        diff = +t.target - +t.before,
        order = tickets.get(t.symbol)
      const reason = t.reason || order?.reason || ""
      const status =
        reason ||
        (planned.deferred && diff > 0 ? "待卖出后定量" : order?.quantity ? "待开盘检查" : "无需调整")
      return {
        ...t,
        diff,
        p,
        order,
        reason,
        status,
        label: p ? (p.kept ? "留仓" : "入选") : t.weight ? "固定" : "退出",
      }
    })
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
  const deficit = rows.filter((t) => t.diff > 0 && !t.reason).reduce((v, t) => v + t.diff, 0)
  const surplus = rows.filter((t) => t.diff < 0 && !t.reason).reduce((v, t) => v - t.diff, 0)
  function download() {
    const csv = [
      encode([
        "历史试排时间",
        "证券代码",
        "目录简称",
        "规则",
        "综合排名",
        "得分",
        "模拟市值",
        "目标权重%",
        "目标金额",
        "差额（未取整未扣费）",
        "状态",
        "方向",
        "模拟数量",
        "定量参考价",
        "买入限价",
        "预留现金",
        "流动性上限",
        "行情指纹",
      ]),
    ]
    for (const t of rows)
      csv.push(
        encode([
          view.day,
          t.symbol,
          name(assets, t.symbol),
          t.label,
          t.p?.rank,
          t.p?.score,
          t.before,
          t.weight,
          t.target,
          t.diff.toFixed(2),
          t.status,
          t.diff > 0 ? "买入" : t.diff < 0 ? "卖出" : "",
          t.order?.quantity,
          t.order?.reference,
          t.order?.limit,
          t.order?.reserved,
          t.order?.volume_cap,
          snapshot.result.fingerprint,
        ]),
      )
    saveCsv(csv, "历史试排-" + view.day + ".csv")
  }
  return (
    <div className="eq-preview">
      <div className="eq-between eq-wrap">
        <h3>{view.day} 收盘 · 假设此时重新调仓</h3>
        <div className="eq-tools">
          {planned.screen && (
            <Button onClick={() => show(true)}>
              <ListFilter />
              查期末全池
            </Button>
          )}
          <Button tone="quiet" onClick={download}>
            <Download />
            导出试排
          </Button>
        </div>
      </div>
      <p className="eq-note">
        仅使用这一天及之前的历史数据和模拟仓位。试排独立于调仓日历，不计入回测，也不代表当前持仓或交易指令。
      </p>
      <div className="eq-mini">
        <div>
          <small>期末模拟资产</small>
          <b>{money(planned.nav)}</b>
        </div>
        <div>
          <small>可用现金</small>
          <b>{money(planned.cash)}</b>
        </div>
        <div>
          <small>计划调低</small>
          <b>{money(surplus)}</b>
        </div>
        <div>
          <small>计划调高</small>
          <b>{money(deficit)}</b>
        </div>
      </div>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="期末模拟目标">
        <table className="eq-table eq-preview-table">
          <thead>
            <tr>
              <th>证券</th>
              <th>规则</th>
              <th>目标权重</th>
              <th>资金差额</th>
              <th>模拟数量</th>
              <th>买入上限</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => (
              <tr key={t.symbol}>
                <td>
                  <Security symbol={t.symbol} assets={assets} />
                </td>
                <td>
                  {t.label}
                  {t.p ? " · " + t.p.rank + " 名" : ""}
                </td>
                <td>
                  {pct(t.weight)}
                  <small>目标 {money(t.target)}</small>
                </td>
                <td>
                  <span className={t.reason ? "" : tone(t.diff)}>
                    {t.diff > 0 ? "+" : ""}
                    {money(t.diff)}
                  </span>
                  <small>现有 {money(t.before)}</small>
                </td>
                <td>
                  {t.order?.quantity ? (
                    <b>
                      {t.order.side === "buy" ? "买" : "卖"} {fmt(t.order.quantity, 0)}
                    </b>
                  ) : (
                    "—"
                  )}
                </td>
                <td>
                  {t.order?.limit ? money(t.order.limit, "CNY", 3) : "—"}
                  {Number(t.order?.reserved) > 0 && <small>预留 {money(t.order?.reserved)}</small>}
                </td>
                <td>{t.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && <p className="eq-empty">期末没有合格标的或模拟持仓。</p>}
      <p className="eq-note">
        差额为目标金额减期末市值。汇总剔除已知受限项，未取整、未扣费。模拟数量考虑交易单位、可用现金和流动性上限。
        {planned.deferred ? "先尝试卖出，收盘确认现金后才确定买入数量。" : "按买入限价和预计费用预留资金。"}
        后续开盘仍可能无法成交。
      </p>
      {all && (
        <FullScreen
          cycle={planned}
          catalog={catalog}
          snapshot={snapshot}
          assets={assets}
          close={() => show(false)}
        />
      )}
    </div>
  )
}

export function Months({
  r,
  select,
  basket,
}: {
  r: Pick<Snapshot["result"], "months" | "curve">
  select: (day: string) => void
  basket?: boolean
}) {
  const endOfMonth = new Map(r.curve.map((p) => [p.day.slice(0, 7), p.day]))
  return (
    <>
      <div className="eq-scroll" tabIndex={0} role="region" aria-label="月度收益热力图">
        <table className="eq-months">
          <thead>
            <tr>
              <th>年</th>
              {Array.from({ length: 12 }, (_, i) => (
                <th key={i}>{i + 1}月</th>
              ))}
              <th>合计</th>
            </tr>
          </thead>
          <tbody>
            {r.months.map((y) => (
              <tr key={y.year}>
                <th>{y.year}</th>
                {y.months.map((v, i) => (
                  <td key={i}>
                    {v == null ? (
                      "—"
                    ) : (
                      <button
                        title={
                          y.year +
                          " 年 " +
                          (i + 1) +
                          " 月 " +
                          percent(v) +
                          (basket ? "，查看月末子策略分配" : "，查看当月最后一次调仓依据")
                        }
                        onClick={() => select(endOfMonth.get(y.year + "-" + String(i + 1).padStart(2, "0"))!)}
                        style={{
                          background:
                            "color-mix(in srgb, var(--" +
                            (v > 0 ? "positive" : "negative") +
                            "-bg) " +
                            Math.min(95, Math.abs(v) * 8) +
                            "%, var(--surface))",
                        }}
                      >
                        {fmt(v, 1)}
                      </button>
                    )}
                  </td>
                ))}
                <td className={tone(y.total)}>{pct(y.total, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="eq-note">单位为 %，首尾月可能不足一个完整月。点击月份查看对应的月末记录。</p>
    </>
  )
}
