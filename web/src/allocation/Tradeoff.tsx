import { useState } from "react"
import { ArrowLeft, ArrowRight } from "lucide-react"
import { pct } from "../core/format"
import { Button, IconButton } from "../ui"
import { gain, groups, label, weight, yuan, cadence, type Strategy } from "./model"
import type { TableProps } from "./Compare"

const inks = {
  core: "line",
  mix: "cyan",
  cadence: "red",
  basket: "rose",
  risk: "good",
  trend: "purple",
  stock: "gold",
  control: "muted",
}
const axis = (low: number, high: number, count = 5) =>
  Array.from({ length: count + 1 }, (_, k) => low + (k * (high - low)) / count)

export function Tradeoff({ data, span, id, other, choose, compare }: TableProps) {
  const [period, change] = useState("")
  const [cap, limit] = useState("")
  const [cost, budget] = useState("")
  const [active, pin] = useState(id)
  const { rows } = data.report
  const cohort = data.catalog.filter((r) => !period || r.frequency === period)
  const focus = cohort.filter((item) => {
    const a = rows[item.id][span]
    return (cap === "" || Math.abs(a.max_drawdown) <= +cap) && (cost === "" || a.trade_cost <= +cost)
  })
  const pick = focus.find((v) => v.id === active) ?? focus.find((v) => v.id === id) ?? focus[0]
  const index = focus.indexOf(pick)
  const selected = new Set(focus.map((v) => v.id))
  const highX = Math.max(5, 5 * Math.ceil(Math.max(...cohort.map((x) => -rows[x.id][span].max_drawdown)) / 5))
  const results = cohort.map((x) => rows[x.id][span].cagr ?? 0)
  const highY = Math.max(5, Math.ceil(Math.max(...results) / 5) * 5)
  const lowY = Math.min(0, Math.floor(Math.min(...results) / 5) * 5)
  const left = (v: number) => (100 * v) / highX + "%"
  const bottom = (v: number) => (100 * (v - lowY)) / (highY - lowY) + "%"
  function move(n: number) {
    if (focus.length) pin(focus[(index + n + focus.length) % focus.length].id)
  }
  function style(r: Strategy) {
    const x = rows[r.id][span]
    return {
      left: left(Math.abs(x.max_drawdown)),
      bottom: bottom(x.cagr ?? 0),
      background: "var(--" + inks[r.group] + ")",
    }
  }
  const item = pick ? rows[pick.id][span] : null
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>历史回撤与年化收益</h3>
          <small>每个点是一套 10 万元方案，点选查看。超出筛选范围的点变浅。</small>
        </div>
        <div className="aa-caps">
          <select value={period} aria-label="按调仓周期过滤" onChange={(e) => change(e.target.value)}>
            <option value="">全部周期</option>
            {Object.entries(cadence).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
            <option value="once">只建仓</option>
          </select>
          <label>
            最大跌幅
            <input
              aria-label="最大跌幅上限（%）"
              type="number"
              inputMode="decimal"
              min={0}
              max={100}
              step={0.5}
              placeholder="不限"
              value={cap}
              onChange={(e) => limit(e.target.value)}
            />
            %
          </label>
          <label>
            成本
            <input
              aria-label="成本上限（元）"
              type="number"
              inputMode="numeric"
              min={0}
              step={100}
              placeholder="不限"
              value={cost}
              onChange={(e) => budget(e.target.value)}
            />
            元
          </label>
          <Button
            tone="link"
            onClick={() => {
              limit("")
              budget("")
              change("")
            }}
            disabled={!cap && !cost && !period}
          >
            清除
          </Button>
        </div>
      </div>
      <div className="aa-map">
        <div className="aa-axes">
          <small>年化收益</small>
          <div className="aa-cloud" aria-hidden="true">
            {axis(0, highX).map((t) => (
              <div className="vertical" key={t} style={{ left: left(t) }}>
                <span>{weight(t)}</span>
              </div>
            ))}
            {axis(lowY, highY).map((t) => (
              <div className="horizontal" key={t} style={{ bottom: bottom(t) }}>
                <span>{weight(t)}</span>
              </div>
            ))}
            {cap && +cap >= 0 && +cap < highX && <div className="aa-ceiling" style={{ left: left(+cap) }} />}
            {cohort.map((x) => (
              <i
                key={x.id}
                style={style(x)}
                onClick={() => selected.has(x.id) && pin(x.id)}
                title={label(x)}
                className={!selected.has(x.id) ? "dim" : x === pick ? "active" : ""}
              />
            ))}
          </div>
          <small>最大跌幅 →</small>
        </div>
        <div className="aa-probe">
          <div className="aa-heading">
            <b aria-live="polite">
              {focus.length} / {cohort.length} 个方案
            </b>
            <div>
              <IconButton title="上一个候选" disabled={!pick} onClick={() => move(-1)}>
                <ArrowLeft />
              </IconButton>
              <IconButton title="下一个候选" disabled={!pick} onClick={() => move(1)}>
                <ArrowRight />
              </IconButton>
            </div>
          </div>
          {pick && item ? (
            <>
              <select aria-label="查看通过筛选的方案" value={pick.id} onChange={(e) => pin(e.target.value)}>
                {focus.map((v) => (
                  <option value={v.id} key={v.id}>
                    {label(v)}
                  </option>
                ))}
              </select>
              <div key={pick.id} aria-live="polite">
                <span>{groups[pick.group]}</span>
                <p>
                  年化收益<b>{gain(item.cagr)}</b>
                </p>
                <p>
                  最大回撤<b>{pct(item.max_drawdown)}</b>
                </p>
                <p>
                  回撤期间损失<b>{yuan(Math.abs(item.risk.decline))}</b>
                </p>
                <p>
                  累计成本<b>{yuan(item.trade_cost)}</b>
                </p>
                <p>
                  前段 / 后段收益
                  <b>
                    {gain(rows[pick.id].early.return_pct)} / {gain(rows[pick.id].late.return_pct)}
                  </b>
                </p>
              </div>
              <div className="aa-heading">
                <Button tone="solid" disabled={pick.id === id} onClick={() => choose(pick.id)}>
                  {pick.id === id ? "主方案" : "设为主方案"}
                </Button>
                <Button disabled={pick.id === other || pick.id === id} onClick={() => compare(pick.id)}>
                  {pick.id === other ? "对照中" : "设为对照"}
                </Button>
              </div>
            </>
          ) : (
            <p>没有符合条件的方案，请放宽筛选范围。</p>
          )}
        </div>
      </div>
      <div className="aa-cloud-key">
        {Object.entries(groups).map(([k, v]) => (
          <span key={k}>
            <i style={{ background: "var(--" + inks[k as keyof typeof inks] + ")" }} />
            {v}
          </span>
        ))}
      </div>
      <p className="aa-note">
        筛选依据是当前区间的历史数据。未来可能出现更大跌幅。右侧或下方可逐项查看重叠的点，候选按研究预设顺序列出。
      </p>
    </>
  )
}
