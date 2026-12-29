import { Download, LoaderCircle, Search } from "lucide-react"
import { useDeferredValue, useEffect, useState } from "react"
import { fmt, money, pct } from "../core/format"
import { api, err } from "../core/http"
import { encode, saveCsv } from "../csv"
import { Button, ErrorLine, Modal } from "../ui"
import { dateNumber, Evidence } from "./Evidence"
import {
  controls,
  features,
  fundamental,
  labelBound,
  name,
  root,
  shown,
  type Assets,
  type Catalog,
  type Cycle,
  type Feature,
  type Filing,
  type PickRow,
  type Rejection,
  type Selection,
  type Selector,
  type Snapshot,
} from "./model"

export function Security({ assets, symbol }: { assets: Assets; symbol: string }) {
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

export function ScoreTable({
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

export function ScoresToggle({ scores, set }: { scores: boolean; set: (v: boolean) => void }) {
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
