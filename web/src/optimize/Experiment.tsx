import { useRef, useState } from "react"
import { Check, Upload, Plus, RotateCcw, X } from "lucide-react"
import { Button, ErrorLine, Modal } from "../ui"
import { api, err } from "../core/http"
import { fmt } from "../core/format"
import {
  boards,
  controls,
  featureKeys,
  features,
  factor,
  type Factor,
  type Feature,
  type Study,
} from "../equity/model"
import { categories, family, match } from "../equity/FactorControls"
import { checkConfig, endpoint, label, ndays, type Design } from "./model"

function lastDate(month: string) {
  if (!month) return ""
  const [y, m] = month.split("-").map(Number)
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)
}
function Factors({
  value,
  update,
  draft,
}: {
  value: Factor[]
  update: (items: Factor[]) => void
  draft: Study
}) {
  const total = value.reduce((a, f) => a + Number(f.weight), 0)
  const chosen = draft.selector?.factors
  return (
    <div>
      <div className="os-flex">
        <h3>
          固定对照组<small>{value.length} / 8</small>
        </h3>
        {chosen && (
          <Button tone="link" onClick={() => update(chosen.map((f) => ({ ...f })))}>
            使用回测草稿中的因子
          </Button>
        )}
      </div>
      <p>同一组分别按原始值和处理后得分回测。权重按比例归一，方向可改。不会导入草稿的筛选门槛和持仓。</p>
      {value.map((f, i) => {
        const change = (v: Partial<Factor>) => update(value.map((x, j) => (i === j ? { ...x, ...v } : x)))
        return (
          <div className="os-reference" key={f.field}>
            <b>{label(f.field)}</b>
            <select
              aria-label={label(f.field) + " 对照方向"}
              value={f.direction}
              onChange={(e) => change({ direction: e.target.value as "high" | "low" })}
            >
              <option value="high">偏高</option>
              <option value="low">偏低</option>
            </select>
            <input
              type="number"
              required
              min=".01"
              max="100"
              step=".01"
              aria-label={label(f.field) + " 对照权重"}
              value={f.weight}
              onChange={(e) => change({ weight: e.target.value })}
            />
            <span>{fmt((100 * +f.weight) / (total || 1), 1)}%</span>
            <button
              type="button"
              aria-label={"移除对照 " + label(f.field)}
              disabled={value.length === 1}
              onClick={() => update(value.filter((x) => x !== f))}
            >
              <X />
            </button>
          </div>
        )
      })}
      {value.length < 8 && (
        <label className="os-add">
          <Plus />
          加入对照因子
          <select
            value=""
            aria-label="加入对照因子"
            onChange={(e) => {
              if (e.target.value) update([...value, factor(e.target.value as Feature, 25)])
            }}
          >
            <option value="">请选择</option>
            {featureKeys
              .filter((k) => !value.some((f) => f.field === k))
              .map((k) => (
                <option key={k} value={k}>
                  {label(k)}
                </option>
              ))}
          </select>
        </label>
      )}
    </div>
  )
}
type Props = {
  initial: Design
  standard: Design
  draft: Study
  last: string
  previous?: number
  start: (d: Design) => Promise<void>
  close: () => void
  busy: boolean
}
export function Experiment({ initial, standard, draft, last, previous, start, close, busy }: Props) {
  const [d, apply] = useState<Design>(initial)
  const [term, search] = useState("")
  const [error, fail] = useState("")
  const [ack, acknowledge] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const [reading, read] = useState(false)
  const [origin, source] = useState("")
  const [fileError, reject] = useState("")
  // Empty API candidate list means the complete library. Keep an explicit list while editing.
  const [keys, include] = useState<Feature[]>(initial.candidates.length ? initial.candidates : featureKeys)
  function restore(value: Design) {
    apply(value)
    include(value.candidates.length ? value.candidates : featureKeys)
    fail("")
    search("")
    acknowledge(false)
    reject("")
    source("")
  }
  async function load(input: File) {
    if (busy || reading) return
    read(true)
    reject("")
    try {
      if (input.size > 65536) throw Error("参数文件超过 64 KB。请使用工作台的「参数」导出。")
      const saved = JSON.parse(await input.text())
      if (typeof saved?.id !== "string" || !/^[0-9a-f]{64}$/.test(saved.id) || !saved.design)
        throw Error("请选择工作台导出的实验参数 JSON。")
      // Rebuild and validate the input on the local server. Never accept weights or performance as results.
      const check = await api<{ design: Design; id: string }>(endpoint + "/design", saved.design)
      restore(check.design)
      source(
        "已载入 " +
          saved.id.slice(0, 10) +
          (check.id === saved.id
            ? " 的参数。载入时数据和版本相符。"
            : " 的参数。当前数据、版本或参数已变化，无法按原编号复现。") +
          "仅带入规则，未开始实验。",
      )
    } catch (e) {
      reject(e instanceof SyntaxError ? "无法解析 JSON，请使用「参数」导出的文件。" : err(e))
    } finally {
      read(false)
    }
  }
  const set = (p: Partial<Design>) => {
    fail("")
    apply({ ...d, ...p })
  }
  const edited = { ...d, candidates: keys.length === featureKeys.length ? [] : keys }
  const [a, b, c, z] = ndays(d)
  const issue = keys.length < 2 ? "请至少保留两个候选因子。" : checkConfig(edited, last)
  const year = +last.slice(0, 4)
  const numeric = (text: string, k: keyof Design, min: number, max: number, step = 1) => (
    <label>
      {text}
      <input
        type="number"
        value={Number.isFinite(d[k]) ? (d[k] as number) : ""}
        min={min}
        max={max}
        step={step}
        required
        onChange={(e) => set({ [k]: e.target.valueAsNumber })}
      />
    </label>
  )
  const years = (text: string, k: "validation" | "holdout", offset: number) => (
    <label>
      {text}
      <select value={d[k]} onChange={(e) => set({ [k]: e.target.value })}>
        {Array.from({ length: Math.max(1, year - 2019 - offset) }, (_, n) => n + 2020 + offset).map((y) => (
          <option key={y} value={y + "-01-01"}>
            {y} 年 1 月
          </option>
        ))}
      </select>
    </label>
  )
  const toggle = (group: Feature[]) =>
    include(
      keys.filter((k) => group.includes(k)).length === group.length
        ? keys.filter((k) => !group.includes(k))
        : [...new Set([...keys, ...group])],
    )
  return (
    <Modal
      wide
      title="自定义实验"
      subtitle="先定范围和规则，再看验证期。新实验只保存最近一份，不修改方案库或真实账户。"
      onDismiss={close}
    >
      <form
        className="os-form"
        onSubmit={(e) => {
          e.preventDefault()
          if (!busy && !reading && !issue && (!previous || ack))
            void start(edited).catch((ex) => fail(err(ex)))
        }}
      >
        <section>
          <div className="os-flex">
            <h3>投资范围</h3>
            <div className="os-actions">
              <input
                type="file"
                hidden
                accept="application/json,.json"
                aria-label="选择实验参数文件"
                ref={file}
                onChange={(e) => {
                  const input = e.target.files?.[0]
                  e.target.value = ""
                  if (input) void load(input)
                }}
              />
              <Button tone="link" onClick={() => file.current?.click()} disabled={busy} busy={reading}>
                <Upload /> 导入参数
              </Button>
              <Button tone="link" onClick={() => restore(standard)} disabled={reading || busy}>
                <RotateCcw />
                恢复全市场预设
              </Button>
            </div>
          </div>
          {fileError ? <ErrorLine error={fileError} /> : origin && <p role="status">{origin}</p>}
          <div className="os-boards">
            {boards.map((k) => (
              <button
                type="button"
                key={k}
                aria-pressed={d.boards.includes(k)}
                onClick={() =>
                  set({ boards: d.boards.includes(k) ? d.boards.filter((x) => x !== k) : [...d.boards, k] })
                }
              >
                {d.boards.includes(k) && <Check />}
                {k}
              </button>
            ))}
          </div>
          <div className="os-fields">
            {numeric("初始资金（元）", "capital", 10000, 100000000)}
            {numeric("20 日均成交额下限（万）", "min_amount", 0, 1000000)}
            <label>
              评分处理
              <select
                value={d.control}
                onChange={(e) => set({ control: e.target.value as Design["control"] })}
              >
                {Object.entries(controls).map(([k, t]) => (
                  <option key={k} value={k}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="os-check">
            <input
              type="checkbox"
              checked={d.require_calendar}
              onChange={(e) => set({ require_calendar: e.target.checked })}
            />
            只使用披露日历可核对的财报
          </label>
          <p>剔除 ST，要求上市满 253 个交易日。默认在披露日历缺失时采用上游公告日，均从其后交易日起可用。</p>
        </section>
        <section>
          <h3>时间切分</h3>
          <div className="os-fields os-four">
            <label>
              训练开始
              <input
                type="month"
                required
                min="2016-02"
                max={last.slice(0, 7)}
                value={d.start.slice(0, 7)}
                onChange={(e) => set({ start: e.target.value ? e.target.value + "-01" : "" })}
              />
            </label>
            {years("验证开始", "validation", 0)}
            {years("留出开始", "holdout", 1)}
            <label>
              截止月份
              <input
                type="month"
                required
                min="2021-12"
                max={last.slice(0, 7)}
                value={d.end.slice(0, 7)}
                onChange={(e) => set({ end: lastDate(e.target.value) })}
              />
            </label>
          </div>
          <p>
            {!issue &&
              "训练 " + (b - a - 1) + " 个月，验证 " + (c - b - 1) + " 个月，留出 " + (z - c + 1) + " 个月。"}
            每次切分前排除一个月。自定义历史区间的结果只能做探索。
          </p>
        </section>
        <section>
          <h3>训练筛选与去重</h3>
          <div className="os-fields os-four">
            {numeric("最低月均 IC", "min_ic", 0, 0.2, 0.001)}
            {numeric("最低覆盖率 %", "coverage", 1, 100)}
            {numeric("去重阈值 |ρ|", "correlation", 0.15, 0.95, 0.01)}
            {numeric("最多入选项", "factor_count", 2, 8)}
          </div>
          <p>有效月 ≥ 36 且不少于 80%，正 IC 年份 ≥ 60%，最高减最低组收益为正。每类最多两项。</p>
          <details className="os-candidates">
            <summary>
              候选因子　{keys.length} / {featureKeys.length}　·　按类别或逐项调整
            </summary>
            <div className="os-flex">
              <input
                type="search"
                aria-label="搜索实验候选"
                placeholder="名称或公式"
                value={term}
                onChange={(e) => search(e.target.value)}
              />
              <Button tone="link" onClick={() => include(featureKeys)}>
                全选
              </Button>
              <Button tone="link" onClick={() => include([])}>
                清空
              </Button>
            </div>
            {categories.map((g) => {
              const group = featureKeys.filter((k) => family(k) === g && match(k, term))
              if (!group.length) return null
              return (
                <div key={g}>
                  <button type="button" onClick={() => toggle(group)}>
                    {g} · {group.filter((k) => keys.includes(k)).length} / {group.length}
                  </button>
                  <div>
                    {group.map((k) => (
                      <label key={k} title={features[k][2]}>
                        <input type="checkbox" checked={keys.includes(k)} onChange={() => toggle([k])} />
                        {label(k)}
                      </label>
                    ))}
                  </div>
                </div>
              )
            })}
            <p>只改变训练入选范围。统计检验仍对完整 60 项校正，不因缩小名单而放宽。</p>
          </details>
        </section>
        <section>
          <h3>组合与成本</h3>
          <div className="os-fields os-four">
            {numeric("目标持股只数", "stock_count", 2, 30)}
            {numeric("排名缓冲（名）", "buffer", 0, 100)}
            {numeric("同行业上限（只）", "max_per_industry", 0, 30)}
            {numeric("混合组股票占比 %", "stock_pct", 10, 100)}
          </div>
          <p>每月调仓。行业上限为 0 时不限制只数。混合组其余仓位均分给纳指、黄金和国内国债 ETF。</p>
          <div className="os-fields">
            {numeric("佣金（基点）", "fee_bps", 0, 30, 0.01)}
            {numeric("最低佣金（元）", "min_fee", 0, 50, 0.01)}
            {numeric("单边滑点（基点）", "slippage_bps", 0, 40, 0.01)}
          </div>
          <p>1 基点 = 0.01%。佣金和滑点另做翻倍回放。保留按交易日计算的税费与整手限制。</p>
        </section>
        <section>
          <Factors value={d.reference} update={(reference) => set({ reference })} draft={draft} />
        </section>
        {!!previous && (
          <label className="os-check">
            <input type="checkbox" checked={ack} onChange={(e) => acknowledge(e.target.checked)} />
            已保存过 {previous} 次实验，完成后替换上一份自定义结果。两个预设不受影响。
          </label>
        )}
        <div className="modal-footer">
          {issue || error ? <ErrorLine error={issue || error} /> : <span>自定义结果默认隐藏留出期</span>}
          <Button onClick={close}>取消</Button>
          <Button
            tone="solid"
            busy={busy}
            type="submit"
            disabled={reading || !!issue || (!!previous && !ack)}
          >
            开始实验
          </Button>
        </div>
      </form>
    </Modal>
  )
}
