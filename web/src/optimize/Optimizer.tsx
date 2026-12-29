import { useState } from "react"
import {
  ArrowRight,
  ChevronRight,
  Database,
  Eye,
  FileDown,
  FlaskConical,
  LoaderCircle,
  LockKeyhole,
  RotateCcw,
  SlidersHorizontal,
} from "lucide-react"
import { err, saveBlob } from "../core/http"
import { fmt, time } from "../core/format"
import { Button, ErrorLine, Modal } from "../ui"
import { controls, type Assets, type Edition, type Feature, type Study } from "../equity/model"
import {
  initialSelection,
  type StudyView,
  scopes,
  phases,
  range,
  type Design,
  type Report,
  type Slot,
  type Split,
} from "./model"
import { useReport } from "./useReport"
import { Experiment } from "./Experiment"
import { Comparison } from "./Comparison"
import { Signals } from "./Signals"
import { Weights } from "./Weights"
import { Forward } from "./Forward"
import { Method } from "./Method"
import "./optimize.css"

const smallTabs = ["组合", "因子", "权重", "逐年", "方法"] as const
const tabs = ["组合实测", "因子筛选", "权重与相关性", "逐年验证", "数据与方法"] as const
type Tab = (typeof tabs)[number]
type Props = {
  initial?: StudyView
  edition: Edition
  visible: boolean
  busy: boolean
  assets: Assets
  study: Study
  dirty: boolean
  sync: () => void
  examine: (k: Feature) => void
  replay: (s: Study) => void
}
function slotParam(): Slot {
  const s = new URLSearchParams(location.search).get("pool")
  return s === "all" || s === "custom" ? s : "main"
}
function preset(s: Slot, standard: Design) {
  return s === "main" ? { ...standard, boards: standard.boards.slice(0, 2) } : standard
}
function facts(r: Report) {
  const d = r.design
  return [
    fmt(d.capital / 10000, 2, 0) + " 万元",
    "月调仓",
    d.stock_count + " 只股票",
    controls[d.control],
    "训练 " + r.fit.months + " 个月",
    "验证 " + r.phases.validation.months + " 个月",
    r.revealed ? "留出 " + r.phases.holdout?.months + " 个月" : "留出未查看",
  ]
}
function shareDesign(r: Report) {
  const item = {
    design: r.design,
    id: r.id,
    version: r.version,
    fingerprint: r.fingerprint,
    protocol: r.protocol,
    industry_sha: r.industry_sha,
    trained_through: r.fit.through,
    selected: r.fit.fields,
    weights: r.fit.shrunk,
    frozen: r.frozen,
    revealed: r.revealed,
  }
  saveBlob(
    new Blob([JSON.stringify(item, null, 2)], { type: "application/json" }),
    "QuantAgent_实验参数_" + r.id.slice(0, 10) + ".json",
  )
}
export default function Optimizer({
  initial,
  edition,
  visible,
  busy,
  assets,
  study,
  dirty,
  sync,
  examine,
  replay,
}: Props) {
  const [slot, scope] = useState<Slot>(slotParam)
  const [tab, show] = useState<Tab>("组合实测")
  const [split, setStage] = useState<Split>(initial?.split ?? "holdout")
  const [selection, selectPair] = useState(initial?.selection ?? initialSelection)
  const [focus, pick] = useState<Feature>()
  const [editing, settings] = useState(false)
  const [ask, guard] = useState<"reveal" | "replace" | "refresh">()
  const [toRun, choose] = useState<Study>()
  const [error, fail] = useState("")

  const {
    info,
    report,
    problem,
    refresh,
    loading,
    job,
    run,
    cancel,
    busy: waiting,
    reveal,
  } = useReport(slot, visible)
  const current = !!job?.running && job.slot === slot
  const canRun = !!edition.financial && !busy && !job?.running && !waiting
  const version = info?.cache[slot]
  const wrong = report && report.fingerprint !== edition.fingerprint
  const r = wrong ? undefined : report
  const stage = r?.revealed ? split : "validation"
  const config = info && (version?.design ?? preset(slot, info.standard))
  const limit =
    edition.financial && edition.financial.through < edition.last ? edition.financial.through : edition.last
  function change(s: Slot) {
    fail("")
    scope(s)
    pick(undefined)
    setStage("holdout")
    const url = new URL(location.href)
    url.searchParams.set("pool", s)
    history.replaceState(null, "", url)
  }
  async function submit(d: Design) {
    fail("")
    const j = await run(d, edition.fingerprint)
    if (!j?.slot || j.slot === "allocation" || j.slot === "cycles") return
    settings(false)
    guard(undefined)
    change(j.slot)
    show("组合实测")
  }
  function recalc() {
    if (!config) return
    void submit(config).catch((e) => {
      fail(err(e))
      guard(undefined)
    })
  }
  function inspect(k: Feature) {
    pick(k)
    show("因子筛选")
  }
  function load(s: Study) {
    if (dirty) {
      choose(s)
      guard("replace")
    } else replay(s)
  }
  const issue =
    problem ||
    error ||
    (job?.slot === slot ? job?.error : "") ||
    (wrong ? "回测数据已更新，请重新计算。" : "")
  return (
    <div className="os">
      <section className="os-command">
        <div className="os-flex">
          <div className="os-flex os-pools">
            <div className="os-select" role="group" aria-label="实验范围">
              {(Object.keys(scopes) as Slot[]).map((k) => (
                <button key={k} aria-pressed={k === slot} onClick={() => change(k)}>
                  {scopes[k]}
                  {k === "custom" && info?.cache.custom?.id && !info.cache.custom.revealed && <LockKeyhole />}
                </button>
              ))}
            </div>
            {r && (
              <span className="os-small">
                {slot === "custom"
                  ? "探索实验 · 累计 " + r.attempts + " 次"
                  : slot === "all"
                    ? "含创业板、科创板"
                    : "不含创业板、科创板"}
              </span>
            )}
          </div>
          <div className="os-actions">
            {r && (
              <>
                <Button tone="quiet" title="导出实验参数" onClick={() => shareDesign(r)}>
                  <FileDown />
                  参数
                </Button>
                <Button tone="quiet" disabled={!canRun} onClick={() => guard("refresh")}>
                  <RotateCcw />
                  复算
                </Button>
              </>
            )}
            {edition.financial ? (
              <Button tone="solid" onClick={() => settings(true)} disabled={!canRun || !info}>
                <SlidersHorizontal />
                自定义实验
              </Button>
            ) : (
              <Button tone="solid" onClick={sync}>
                <Database />
                准备财报
              </Button>
            )}
          </div>
        </div>
        {r && (
          <div className="os-facts">
            <div>
              {facts(r).map((v) => (
                <span key={v}>{v}</span>
              ))}
            </div>
            <span>模拟 · 数据至 {r.design.end}</span>
          </div>
        )}
      </section>
      {job?.running &&
        (job.slot === "allocation" || job.slot === "cycles" ? (
          <div className="os-progress" role="status">
            <LoaderCircle className="spin" />
            <span>
              {job.slot === "cycles" ? "长周期研究" : "资产配置研究"} · {job.phase}。可在资产配置页查看。
            </span>
          </div>
        ) : (
          <div className="os-progress" role="status">
            <LoaderCircle className="spin" />
            <span>
              {job.compare_controls ? "跨口径复核" : scopes[job.slot!]} · {job.phase}
            </span>
            <progress aria-label="研究进度" max={100} value={job.progress} />
            <b>{job.progress}%</b>
            <Button tone="link" onClick={() => void cancel()} disabled={waiting}>
              停止计算
            </Button>
          </div>
        ))}
      {issue && (
        <div className="os-flex os-error">
          <ErrorLine error={issue} />
          <Button onClick={refresh}>重新读取</Button>
        </div>
      )}
      {loading && !issue && !r && !current && (
        <div className="os-empty">
          <LoaderCircle className="spin" /> 正在核对本机研究结果
        </div>
      )}
      {!r && info && (!loading || issue || current) && (
        <section className="os-box os-empty">
          <FlaskConical />
          <h2>
            {current
              ? "本机计算中"
              : !edition.financial
                ? "先准备历史财报"
                : slot === "custom"
                  ? "建立自己的实验"
                  : "检验 60 项因子和 7 组策略"}
          </h2>
          <p>
            {current
              ? "可切到其他页面，计算完成后回到策略优化查看。"
              : !edition.financial
                ? "先在历史库同步财报与股本，再运行因子检验。"
                : slot === "custom"
                  ? "设置股票池、组合约束和评估日期。训练和验证完成后，再决定是否打开留出期。"
                  : "从 10 万元起，按月调仓。历史模拟只读取本机行情、财报和行业档案。"}
          </p>
          {!current &&
            (edition.financial ? (
              <Button
                tone="solid"
                disabled={!canRun}
                onClick={() => (slot === "custom" ? settings(true) : recalc())}
              >
                {slot === "custom" ? "设置实验" : "运行" + scopes[slot] + "预设"}
                <ArrowRight />
              </Button>
            ) : (
              <Button onClick={sync}>进入历史库</Button>
            ))}
        </section>
      )}
      {r && (
        <div key={r.slot + r.id} className="os-sections">
          {current && !job?.compare_controls && (
            <p className="os-warn">正在计算新结果，下方仍是上次完成的版本。</p>
          )}
          <div className="os-flex os-menu">
            <div className="os-tabs" role="group" aria-label="策略优化内容">
              {tabs.map((k, index) => (
                <button
                  key={k}
                  aria-label={k}
                  aria-pressed={tab === k}
                  onClick={() => {
                    pick(undefined)
                    show(k)
                  }}
                >
                  <span>{k}</span>
                  <span>{smallTabs[index]}</span>
                </button>
              ))}
            </div>
            {(tab === "组合实测" || tab === "因子筛选") && (
              <div className="os-select os-split">
                {(["validation", "holdout"] as Split[]).map((k) => {
                  const p = r.phases[k]
                  return p ? (
                    <button key={k} aria-pressed={k === stage} onClick={() => setStage(k)}>
                      {phases[k]} <small>{range(p.from_day, p.through)}</small>
                    </button>
                  ) : (
                    <button key={k} disabled={current || waiting} onClick={() => guard("reveal")}>
                      <LockKeyhole />
                      查看留出期
                    </button>
                  )
                })}
              </div>
            )}
          </div>
          {!r.revealed && (
            <div className="os-blind">
              <LockKeyhole />
              <span>
                已隐藏 {r.design.holdout} 之后的收益、因子检验和逐年结果。此前已查看 {r.views} 次自定义留出。
              </span>
              <Button tone="link" disabled={current || waiting} onClick={() => guard("reveal")}>
                查看留出期
                <ChevronRight />
              </Button>
            </div>
          )}
          {r.slot === "custom" && r.revealed && (
            <p className="os-warn">
              本实验的留出期已查看。此前共查看 {r.views} 次自定义留出。继续据此调参会产生选择偏差。
            </p>
          )}
          {(r.design.control === "none" || r.design.stock_pct === 100) && (
            <p className="os-small">与已有对照完全相同的方案已合并。</p>
          )}
          {r.fit.fields.length < 2 && (
            <p className="os-warn">训练通过的因子不足两项。仅回放对照，没有自动放宽筛选阈值。</p>
          )}
          {tab === "组合实测" && (
            <Comparison
              report={r}
              selection={selection}
              change={selectPair}
              split={stage}
              assets={assets}
              replay={load}
            />
          )}
          {tab === "因子筛选" && (
            <Signals
              report={r}
              split={stage}
              examine={examine}
              initial={focus}
              canRun={canRun}
              compareControls={() => void run(r.design, edition.fingerprint, true).catch((e) => fail(err(e)))}
            />
          )}
          {tab === "权重与相关性" && <Weights report={r} inspect={inspect} replay={load} />}
          {tab === "逐年验证" && <Forward report={r} />}
          {tab === "数据与方法" && <Method r={r} edition={edition} sync={sync} />}
          <div className="os-flex os-foot">
            <span>历史研究，不能据此预测未来。每次调整参数都是一次新尝试。</span>
            <button onClick={() => show("数据与方法")}>
              {time(r.as_of)} · 实验 {r.id.slice(0, 10)} <ChevronRight />
            </button>
          </div>
        </div>
      )}
      {editing && config && info && (
        <Experiment
          initial={config}
          standard={info.standard}
          draft={study}
          previous={info.cache.custom?.attempts}
          busy={waiting}
          start={submit}
          close={() => settings(false)}
          last={limit}
        />
      )}
      {ask === "replace" && toRun && (
        <Modal title="替换当前回测草稿？" onDismiss={() => guard(undefined)}>
          <p>当前有未保存的修改。载入「{toRun.name}」会替换草稿并重放成交，方案库和月度计划保持原样。</p>
          <div className="modal-footer">
            <Button onClick={() => guard(undefined)}>保留草稿</Button>
            <Button tone="solid" onClick={() => replay(toRun)}>
              替换并回测
            </Button>
          </div>
        </Modal>
      )}
      {ask === "refresh" && (
        <Modal title="按原参数重新计算？" onDismiss={() => guard(undefined)}>
          <p>使用当前历史库，成功后更新当前范围的结果。已经查看的留出记录会保留。</p>
          <div className="modal-footer">
            <Button onClick={() => guard(undefined)}>取消</Button>
            <Button tone="solid" busy={waiting} onClick={recalc}>
              确认复算
            </Button>
          </div>
        </Modal>
      )}
      {ask === "reveal" && r && (
        <Modal title="查看留出结果？" onDismiss={() => guard(undefined)}>
          <p>
            从 {r.design.holdout} 到 {r.design.end}{" "}
            的结果将对本次实验持续可见。根据这段表现再改参数，会削弱样本外证据。已查看的历史无法恢复为未知数据。
          </p>
          <div className="modal-footer">
            <Button onClick={() => guard(undefined)}>暂不查看</Button>
            <Button
              tone="solid"
              busy={waiting}
              onClick={async () => {
                await reveal(r.id)
                guard(undefined)
                setStage("holdout")
              }}
            >
              <Eye />
              确认查看
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
