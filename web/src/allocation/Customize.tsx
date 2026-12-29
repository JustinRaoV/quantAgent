import { useInspector } from "../Inspector"
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react"
import {
  ArrowLeft,
  ArrowUpRight,
  Layers3,
  LoaderCircle,
  LockKeyhole,
  Play,
  RotateCcw,
  Save as SaveIcon,
} from "lucide-react"
import { api, err } from "../core/http"
import { fmt, money } from "../core/format"
import { Button, ErrorLine, Modal, useAction, useDesk } from "../ui"
import { root as equity, validate, frequencies, policyNames, type Catalog } from "../equity/model"
import { basketIssue } from "../equity/basket"
import { PlanBridge } from "./PlanBridge"
import { PolicyTable } from "../equity/PolicyTable"
import { Save } from "../equity/Dialogs"
import { useOpenStudy, ConfirmWatch } from "./Actions"
import { Accounting, MonthGrid } from "./Compare"
import { Detach } from "../DetachedChart"
import { Performance } from "./Chart"
import { Exposure } from "./Exposure"
import { BlendWeights, Weights } from "./Weights"
import {
  anchor,
  isBasket,
  label,
  root,
  title,
  weight,
  type AllocationData,
  type Recipe,
  type Recorded,
  type Replay,
  type Run,
} from "./model"
import "../equity/equity.css"
import "../equity/factors.css"

function Log({ record, data }: { record: Run; data: AllocationData }) {
  const [n, choose] = useState(record.cycles.length - 1)
  const c = record.cycles[n]
  if (!c) return null
  const p = c.policy
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>调仓依据</h3>
          <small>
            信号 {c.signal} · 首个执行日 {c.day} · 成交 {c.filled} 笔 · 跳过 {c.skipped} 笔 · {money(c.cost)}
          </small>
        </div>
        <select aria-label="查看信号日" value={n} onChange={(e) => choose(+e.target.value)}>
          {record.cycles.map((v, i) => (
            <option key={i} value={i}>
              {v.signal}
            </option>
          ))}
        </select>
      </div>
      {p ? (
        <PolicyTable p={p} identify={(v) => title(data, v)} />
      ) : (
        <div className="aa-targets">
          {c.targets.map((v) => (
            <span key={v.symbol}>
              {title(data, v.symbol)} <b>{weight(v.weight)}</b>
            </span>
          ))}
        </div>
      )}
    </>
  )
}
function Results({
  data,
  run,
  stale,
  readonly,
  bridge,
}: {
  data: Recorded
  run: Replay
  stale: boolean
  readonly: boolean
  bridge?: React.ReactNode
}) {
  const { candidate: a, baseline: b } = run
  const [page, show] = useState("资金归因")
  const transfer = useOpenStudy(data)
  const same = a.study.name === b?.study.name
  const options = ["资金归因", "月度收益", ...(a.cycles.length ? ["调仓依据"] : [])]
  return (
    <div className={"aa-results" + (stale ? " stale" : "")}>
      {stale && (
        <div className="aa-notice" role="status">
          参数已修改，以下为上次结果。请重新回测。
        </div>
      )}
      <section className="aa-detail">
        <Performance
          Detach={Detach}
          candidate={{ ...a, name: same ? "自定义" : a.study.name }}
          baseline={b ? { ...b, name: b.study.name } : undefined}
          dates={a.calendar}
          controls={
            <div className="aa-heading aa-result-title">
              <h2>{readonly ? "前瞻模拟" : "回测结果"}</h2>
              <small>
                {a.calendar[0]} 至 {a.calendar.at(-1)} · {money(a.result.initial)}
              </small>
            </div>
          }
        />
        {run.issue && <p className="aa-note">无法显示对照。{run.issue}</p>}
      </section>
      <section className="aa-detail">
        <div className="aa-detail-head">
          <div className="aa-nav">
            {options.map((k) => (
              <button key={k} aria-pressed={k === page} onClick={() => show(k)}>
                {k}
              </button>
            ))}
          </div>
          {!readonly && (
            <Button tone="link" disabled={stale} onClick={() => transfer(a.study)}>
              逐笔复核
              <ArrowUpRight />
            </Button>
          )}
        </div>
        {page === "资金归因" && <Accounting data={data} result={a.result} />}
        {page === "月度收益" && <MonthGrid s={a.result} />}
        {page === "调仓依据" && <Log data={data} record={a} />}
      </section>
      {bridge}
    </div>
  )
}
type Props = {
  initial: Recipe
  initialControl: string
  data: Recorded
  goBack: () => void
  watch?: Replay
  locked: () => void
}
export default function Customize({
  initial: seed,
  initialControl: baseline,
  data,
  goBack,
  watch,
  locked,
}: Props) {
  const { notify } = useDesk()
  const transfer = useOpenStudy(data)
  const [{ initial, initialControl }] = useState(() => ({ initial: seed, initialControl: baseline }))
  const [s, setDraft] = useState(initial)
  const pane = useInspector({
    id: "recipe",
    label: "配置参数",
    main: 520,
    min: 340,
    max: 520,
    initial: 384,
    breakpoint: 980,
  })
  const [showResult, toggle] = useState(false)
  const [alias, rename] = useState("")
  function set(draft: Recipe) {
    const part = isBasket(draft)
      ? "策略组合"
      : (draft.rule ? policyNames[draft.rule.method] : "配置") +
        (draft.selector ? " + 选股" : "") +
        " · " +
        frequencies[draft.frequency]
    setDraft({ ...draft, name: alias || "自定义" + part })
  }
  const [control, compare] = useState(initialControl)
  const [catalog, receive] = useState<Catalog>()
  const [snapshot, result] = useState<Replay | undefined>(watch)
  const [key, confirm] = useState("")
  const [modal, open] = useState<"save" | "lock" | "back" | "reset">()
  const { busy, run, error, setError } = useAction()
  const [saved, persist] = useState(JSON.stringify(initial))
  const started = useRef(false)
  const { summary: e, assets: list } = catalog ?? {}
  const assets = useMemo(() => new Map(list?.map((x) => [x.symbol, x])), [list])
  const validation = !e ? "" : isBasket(s) ? basketIssue(s, e, assets) : validate(s, e, assets)
  const serialized = JSON.stringify(s)
  const current = serialized + control
  const stale = !!snapshot && (key !== current || snapshot.fingerprint !== data.market?.fingerprint) && !watch
  const dirty = saved !== serialized && !watch
  const dismiss = () => {
    setError("")
    open(undefined)
  }
  const aside = useRef<HTMLElement>(null)
  function execute(auto = false) {
    if (!e || validation || busy) return
    const payload = {
      study: s,
      fingerprint: e.fingerprint,
      control: control === anchor ? null : data.templates[control],
    }
    void run(async () => {
      const tested = await api<Replay>(root + "/replay", payload)
      result(tested)
      confirm(current)
      if (!auto) {
        toggle(true)
        window.scrollTo({ top: 0 })
      }
    })
  }
  useEffect(() => {
    if (watch) return
    let ok = true
    api<Catalog>(equity)
      .then((v) => {
        if (ok) {
          receive(v)
          if (!v.summary) setError(v.error ?? "未读取到行情")
        }
      })
      .catch((e) => {
        if (ok) setError(err(e))
      })
    return () => {
      ok = false
    }
  }, [data.market?.fingerprint, watch, setError])
  const startReplay = useEffectEvent(() => execute(true))
  useEffect(() => {
    if (e && !watch && !started.current) {
      started.current = true
      startReplay()
    }
  }, [e, watch])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  const ready = !!snapshot && !stale && !busy && !validation
  const change = (part: Partial<Pick<Recipe, "capital" | "end" | "start">>) => set({ ...s, ...part })
  const shown = watch?.candidate.study ?? s
  return (
    <>
      <div className="aa-header">
        <div className="aa-back">
          <Button tone="quiet" onClick={() => (dirty ? open("back") : goBack())}>
            <ArrowLeft />
            配置研究
          </Button>
          <h1>{watch ? "前瞻观察" : "自定义配置"}</h1>
        </div>
        {!watch && (
          <div className="aa-utilities">
            <Button tone="quiet" disabled={!ready} onClick={() => open("lock")}>
              <LockKeyhole />
              前瞻观察
            </Button>
            <Button
              disabled={!ready}
              onClick={() => {
                setError("")
                open("save")
              }}
            >
              <SaveIcon />
              保存方案
            </Button>
            <Button disabled={!ready} onClick={() => transfer(s, true)}>
              <Layers3 />
              {isBasket(s) ? "编辑组合" : "加入策略组合"}
            </Button>
            {snapshot && pane.toggle}
          </div>
        )}
      </div>
      {!watch && (
        <div className="segments aa-switch" role="group" aria-label="配置视图">
          <button aria-pressed={!showResult} onClick={() => toggle(false)}>
            编辑参数
          </button>
          <button aria-pressed={showResult} disabled={!snapshot} onClick={() => toggle(true)}>
            回测结果{stale ? " · 已修改" : ""}
          </button>
        </div>
      )}
      <div
        className={"aa-custom" + (watch ? " readonly" : showResult ? " show-result" : " show-editor")}
        {...(snapshot && !watch ? pane.layout : {})}
      >
        {snapshot ? (
          <Results
            key={snapshot.candidate.result.run_id}
            data={data}
            run={snapshot}
            stale={stale}
            readonly={!!watch}
            bridge={!watch && ready && <PlanBridge study={snapshot.candidate.study} assets={assets} />}
          />
        ) : (
          <div className="aa-empty card">
            {busy && <LoaderCircle className="spin" />}
            <h2>{busy ? "正在按整手重放交易" : "核对参数后运行回测"}</h2>
            <span>仅使用已同步的本机行情</span>
          </div>
        )}
        {!watch && snapshot && pane.divider}
        {watch ? (
          <div className="aa-detail">
            <Exposure data={data} result={watch.candidate.result} />
            <p className="aa-note">
              {watch.complete ? "计划观察期已结束。" : "观察进行中，未满完整周期。"}
              使用锁定的本金和参数计算，观察结果与真实账户分开。后续数据修订可能改变历史信号。
            </p>
          </div>
        ) : (
          <aside className="aa-config" ref={aside} role="region" aria-label="自定义模拟参数" tabIndex={0}>
            <div className="aa-fields">
              <div className="aa-heading">
                <h2>配置参数</h2>
                <Button tone="link" onClick={() => open("reset")}>
                  <RotateCcw />
                  还原
                </Button>
              </div>
              <label>
                模拟本金（元）
                <input
                  type="number"
                  min=".01"
                  max={100000000}
                  step=".01"
                  value={s.capital}
                  onChange={(e) => change({ capital: e.target.value })}
                />
              </label>
              <div className="aa-two">
                <label>
                  开始日期
                  <input
                    type="date"
                    min={e?.first}
                    max={e?.last}
                    value={s.start}
                    onChange={(e) => change({ start: e.target.value })}
                  />
                </label>
                <label>
                  结束日期
                  <input
                    type="date"
                    min={s.start}
                    max={e?.last}
                    value={s.end}
                    onChange={(e) => change({ end: e.target.value })}
                  />
                </label>
              </div>
              <label>
                同区间对照
                <select aria-label="同区间对照" value={control} onChange={(e) => compare(e.target.value)}>
                  {data.catalog.map((x) => (
                    <option key={x.id} value={x.id}>
                      {label(x)}
                    </option>
                  ))}
                </select>
              </label>
              {catalog &&
                (isBasket(s) ? (
                  <BlendWeights s={s} update={set} />
                ) : (
                  <Weights s={s} data={data} catalog={catalog} update={set} />
                ))}
              <small>
                对照也按 {fmt(+shown.capital, 2, 0)} 元重算。
                {control === anchor && !isBasket(s)
                  ? "同步当前成交费用和参与上限，按月调仓。"
                  : "使用对照自身的费用与成交设置。"}
                反复尝试只用于探索，不纳入预设检验。
              </small>
            </div>
            <div className="aa-run">
              <ErrorLine error={validation || (!modal ? error : "")} />
              <Button tone="solid" busy={busy} disabled={!e || !!validation} onClick={() => execute()}>
                <Play />
                {busy ? "计算中…" : "运行回测"}
              </Button>
            </div>
          </aside>
        )}
      </div>
      {modal === "save" && (
        <Save
          study={s}
          close={dismiss}
          busy={busy}
          error={error}
          save={(v) =>
            run(async () => {
              await api(equity + "/studies", v)
              rename(v.name)
              setDraft(v)
              persist(JSON.stringify(v))
              dismiss()
              notify(isBasket(v) ? "已存入组合库" : "已存入策略工作台方案库")
              if (v.name !== s.name && e) {
                result(
                  await api<Replay>(root + "/replay", {
                    study: v,
                    fingerprint: e.fingerprint,
                    control: control === anchor ? null : data.templates[control],
                  }),
                )
                confirm(JSON.stringify(v) + control)
              }
            })
          }
        />
      )}
      {modal === "lock" && <ConfirmWatch study={s} data={data} close={dismiss} done={locked} />}
      {(modal === "back" || modal === "reset") && (
        <Modal title={modal === "back" ? "离开自定义配置？" : "还原配置？"} onDismiss={dismiss}>
          <p>{dirty ? "本次尚未保存的修改将丢失。" : "恢复最初的参数与对照方案。"}</p>
          <div className="modal-footer">
            <Button onClick={dismiss}>取消</Button>
            <Button
              tone="danger"
              onClick={() => {
                if (modal === "back") goBack()
                else {
                  rename("")
                  setDraft(initial)
                  compare(initialControl)
                  persist(JSON.stringify(initial))
                  dismiss()
                  aside.current?.scrollTo(0, 0)
                }
              }}
            >
              {modal === "back" ? "放弃修改" : "还原"}
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
