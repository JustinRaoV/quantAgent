import type { ResearchDialog } from "./app/panels"
import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react"
import { useInspector } from "./Inspector"
import {
  ArrowUp,
  BookOpenCheck,
  ChartPie,
  ChartNoAxesCombined,
  SlidersHorizontal,
  BellRing,
  BookMarked,
  CalendarDays,
  Check,
  ChevronDown,
  CircleAlert,
  Download,
  Globe2,
  LoaderCircle,
  MessageSquareText,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from "lucide-react"
import { active, categories, modes, states, type Report, type Result, type Run, type Task } from "./data"
import { api, err, saveBlob } from "./core/http"
import { form, money, pct, time } from "./core/format"
import {
  Amount,
  Button,
  Empty,
  ErrorLine,
  External,
  Field,
  Header,
  Hint,
  IconButton,
  Inputs,
  Modal,
  Submit,
  useAction,
  useDesk,
} from "./ui"

function StrategyLabel({ id = "main" }: { id?: string }) {
  const { data } = useDesk()
  const target = data.strategies.find((s) => s.id === id)
  if (!target) return null
  return (
    <span className="strategy-label">
      {target.name}
      {target.archived ? "（已归档）" : ""} ·{" "}
    </span>
  )
}

function Selector({
  value,
  change,
  single = false,
}: {
  value: string[]
  change: (v: string[]) => void
  single?: boolean
}) {
  const { data, open } = useDesk()
  return (
    <div className="row symbols">
      {value.map((s) => (
        <button className="symbol" key={s} type="button" onClick={() => change(value.filter((k) => k !== s))}>
          {s}
          <X />
        </button>
      ))}
      {(!value.length || (!single && value.length < 8)) && (
        <select value="" aria-label="选择研究标的" onChange={(e) => change([...value, e.target.value])}>
          <option value="" disabled>
            {value.length ? "再选标的" : "选择研究标的"}
          </option>
          {data.assets
            .filter((a) => !value.includes(a.symbol))
            .map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.name} · {a.symbol}
              </option>
            ))}
        </select>
      )}
      <IconButton title="添加研究标的" onClick={() => open({ name: "newAsset" })}>
        <Plus />
      </IconButton>
    </div>
  )
}
export type ResearchDraft = { question: string; symbols: string[] }
type DraftState = [ResearchDraft, Dispatch<SetStateAction<ResearchDraft>>]
function Question({ parent, draft }: { parent?: Run; draft?: DraftState }) {
  const { data, ask, open } = useDesk()
  const [symbols, setSymbols] = useState<string[]>(parent?.request.symbols ?? draft?.[0].symbols ?? [])
  const experiment = parent?.request.experiment
  const etf = parent?.request.mode === "etf"
  const stock = parent?.request.mode === "stock"
  const [question, setQuestion] = useState(draft?.[0].question ?? "")
  const [online, setOnline] = useState(false)
  const { busy, run, error } = useAction()
  const presets = [
    { mode: "ask", text: "分析本月调仓偏差", hint: "核对目标权重与执行限制", icon: SlidersHorizontal },
    { mode: "risk", text: "检查持仓风险", hint: "检查集中度、回撤和储备", icon: ShieldCheck },
    { mode: "brief", text: "生成组合简报", hint: "汇总总账资产与收益", icon: ChartPie },
    { mode: "review", text: "复盘历史决定", hint: "追溯决策理由和最新报价", icon: BookOpenCheck },
  ]
  function submit(mode: string, q: string) {
    void run(async () => {
      if (mode === "ask" && !q.trim()) throw new Error("请先输入问题")
      if (experiment) await ask({ question: q, mode: "backtest", experiment, parent: parent?.id })
      else if (etf) await ask({ question: q, mode: "etf", symbols, online: false, parent: parent?.id })
      else if (stock) await ask({ question: q, mode: "stock", symbols, online: false, parent: parent?.id })
      else await ask({ question: q, mode, symbols, online, parent: parent?.id })
      // Send permissions are intentionally scoped to this one request.
      setOnline(false)
      if (draft && q === question)
        draft[1]((prev) => (prev === draft[0] ? { question: "", symbols: [] } : prev))
    })
  }
  return (
    <div className={parent ? "stack follow-up" : "stack"}>
      {!parent && (
        <>
          <div className="research-heading">
            <h2>
              <Sparkles />
              研究助理
            </h2>
            <p>
              {data.strategies.length > 0 && <>调仓使用「{data.strategy.name}」。</>}
              持仓和风险覆盖全部账户。回测复核从策略结果发起。
            </p>
          </div>
          <div className="research-actions">
            {presets.map(({ mode, text, hint, icon: Icon }) => (
              <button key={mode} disabled={busy} type="button" onClick={() => submit(mode, text)}>
                <Icon />
                <span>
                  <b>{text}</b>
                  <small>{hint}</small>
                </span>
              </button>
            ))}
          </div>
          <div className="row spread">
            <h3>自定义研究</h3>
            <Button tone="link" onClick={() => open({ name: "scenario" })}>
              <ChartNoAxesCombined />
              压力测试
            </Button>
          </div>
        </>
      )}
      {stock && (
        <div className="row wrapline etf-prompts" role="group" aria-label="股票研究方向">
          {["比较单季净利和去年同季", "核对同行市盈率与 ROE", "查看回撤和波动"].map((q) => (
            <Button key={q} tone="soft" disabled={busy} onClick={() => submit("stock", q)}>
              {q}
            </Button>
          ))}
        </div>
      )}
      {etf && (
        <div className="row wrapline etf-prompts" role="group" aria-label="继续核对公开资料">
          {[
            "核对折溢价和公告",
            "比较收益与回撤",
            "查看估值分位",
            "核对具体费率和规模",
            "对照基金分红与指数股息率",
            "比较基金重仓与持股重合度",
          ].map((q) => (
            <Button key={q} tone="soft" disabled={busy} onClick={() => submit("etf", q)}>
              {q}
            </Button>
          ))}
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          submit("ask", question)
        }}
      >
        <textarea
          rows={parent ? 2 : 3}
          aria-label={parent ? "追问" : "研究问题"}
          value={question}
          maxLength={1400}
          onChange={(e) => {
            setQuestion(e.target.value)
            draft?.[1]({ question: e.target.value, symbols })
          }}
          placeholder={parent ? "继续追问这次研究…" : "例如，哪项资产偏离目标最多？账户之间有哪些资金限制？"}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              if (!busy) e.currentTarget.form?.requestSubmit()
            }
          }}
        />
        {!experiment && !etf && !stock && (
          <Selector
            value={symbols}
            change={(next) => {
              setSymbols(next)
              draft?.[1]({ question, symbols: next })
            }}
          />
        )}
        <div className="row spread">
          {stock ? (
            <small>只读取所选 {symbols.length} 只股票和同行的最新本机公开资料。</small>
          ) : etf ? (
            <small>读取当时已选 {symbols.length} 只 ETF 的最新本机资料，不联网、不下单。</small>
          ) : experiment ? (
            <small>仅用本次回测 · 可追问建仓偏差、持有对照、滑点或持仓重叠</small>
          ) : (
            <label className="check">
              <input type="checkbox" checked={online} onChange={(e) => setOnline(e.target.checked)} />
              <Globe2 />
              允许本次查公开数据
            </label>
          )}
          <Button
            type="submit"
            tone="solid"
            busy={busy}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            title="按 ⌘ 或 Ctrl 加回车提交研究"
          >
            <ArrowUp />
            {parent ? "追问" : "开始研究"}
          </Button>
        </div>
      </form>
      {online && (
        <small>
          向公开行情或资料源查询所选代码，未指定时使用持仓范围。账户名称、数量、余额、问题和笔记保留在本机。
        </small>
      )}
      <ErrorLine error={error} />
      {!parent && symbols.length > 0 && (
        <Button
          tone="soft"
          disabled={busy}
          onClick={() => submit("research", "核对 " + symbols.join("、") + " 的行情与披露资料")}
        >
          研究所选标的
        </Button>
      )}
      <p className="small model-name">
        <ShieldCheck />
        {data.status.model
          ? data.status.model + " · 在本机推理"
          : "本地规则模式 · 仅汇总工具结果，无模型解读"}
      </p>
    </div>
  )
}
function saveReport(report: Report) {
  const text = [
    "# " + report.title,
    report.asof,
    "",
    ...report.sections.flatMap((s) => ["## " + s.label, s.text + " (" + s.refs.join(", ") + ")", ""]),
    ...report.warnings.map((s) => "- 待核对 · " + s),
    "",
    "## 依据",
    ...report.facts.map(
      (f) => "- " + f.id + " " + f.text + " — " + f.source + " · " + f.day + (f.url ? " " + f.url : ""),
    ),
  ].join("\n")
  saveBlob(new Blob([text], { type: "text/plain;charset=utf-8" }), "研究-" + report.asof + ".txt")
}
function Evidence({ report }: { report: Report }) {
  const { data } = useDesk()
  return (
    <>
      {report.warnings.length > 0 && (
        <Hint kind="warn">
          {report.warnings.map((w) => (
            <p key={w}>{w}</p>
          ))}
        </Hint>
      )}
      {report.calculated && (
        <p className="small model-name">
          <ShieldCheck />
          {report.tools.includes("etf_quote") || report.tools.includes("stock_prices")
            ? "公开资料复核 · 研究标的不代表实际持仓"
            : report.tools.includes("replay")
              ? "根据本机历史行情重算，与实际持仓分开"
              : "方向和金额由账本直接计算"}
        </p>
      )}
      {report.sections.length > 0 && (
        <div className="interpretations">
          {report.sections.map((s) => (
            <section key={s.kind}>
              <h3>{s.label}</h3>
              <p className="pre">
                {s.text}{" "}
                {s.refs.map((r) => (
                  <button
                    key={r}
                    className="cite"
                    onClick={() => {
                      const node = document.getElementById("fact-" + r)
                      node?.scrollIntoView({ block: "center" })
                      node?.focus({ preventScroll: true })
                    }}
                  >
                    {r}
                  </button>
                ))}
              </p>
            </section>
          ))}
        </div>
      )}
      {!report.sections.length && report.model_used && <p className="small">本次只展示可核对的工具结果。</p>}
      {report.facts.length > 0 && (
        <section className="sources">
          <h3>
            研究依据 <span className="count">{report.facts.length}</span>
          </h3>
          {report.facts.map((f) => (
            <article
              id={"fact-" + f.id}
              key={f.id}
              tabIndex={-1}
              className={"fact " + (f.level !== "info" ? "flag" : "")}
            >
              <span>{f.id}</span>
              <div>
                <p>{f.text}</p>
                <small>
                  {data.tools[f.tool] ||
                    ({ memory: "投资记录", scope: "研究范围", sync: "更新行情" } as Record<string, string>)[
                      f.tool
                    ]}{" "}
                  · {f.url ? <External href={f.url}>{f.source}</External> : f.source} · {f.day}
                  {f.fetched ? " · " + time(f.fetched) + " 采集" : ""}
                </small>
              </div>
            </article>
          ))}
        </section>
      )}
    </>
  )
}

function RunDetails({ id }: { id: string }) {
  const { ask, open, viewRun, refresh, navigate, market } = useDesk()
  const [result, setResult] = useState<Result | null>(null),
    [issue, setIssue] = useState("")
  const { run, busy, error } = useAction()
  const refreshOnce = useRef(false)
  useEffect(() => {
    let live = true,
      timer: number | undefined
    async function fetchRun() {
      try {
        const res = await api<Result>("runs/" + id)
        if (!live) return
        setResult(res)
        setIssue("")
        if (active(res.state)) {
          timer = window.setTimeout(fetchRun, 1300)
        } else if (!refreshOnce.current) {
          refreshOnce.current = true
          await refresh()
        }
      } catch (e) {
        if (live) {
          setIssue(err(e))
          timer = window.setTimeout(fetchRun, 4000)
        }
      }
    }
    void fetchRun()
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [id, refresh])
  if (!result) return issue ? <ErrorLine error={issue} /> : <LoaderCircle className="spin" />
  const ongoing = active(result.state)
  const report = result.report
  const experiment = result.request.experiment
  return (
    <article className="stack report">
      <div className="row spread wrapline">
        <span className={"pill " + (ongoing ? "live" : "")}>
          {ongoing && <LoaderCircle className="spin" />}
          {states[result.state]}
        </span>
        <div className="actions">
          {result.request.mode === "etf" && (
            <Button tone="quiet" onClick={() => market(result.request.symbols?.[0], result.request.symbols)}>
              <ChartNoAxesCombined />
              查看行情
            </Button>
          )}
          {experiment && !ongoing && (
            <Button
              tone="quiet"
              onClick={() => {
                navigate(
                  "sleeves" in experiment.study ||
                    ("parts" in experiment.study && experiment.study.parts.length > 1)
                    ? "策略组合"
                    : "策略工作台",
                )
                open({ name: "revisit", experiment })
              }}
            >
              <ChartNoAxesCombined />
              打开回测参数
            </Button>
          )}
          {result.parent && (
            <Button tone="quiet" onClick={() => viewRun(result.parent)}>
              查看前文
            </Button>
          )}
          {ongoing ? (
            <Button
              disabled={result.state === "cancelling"}
              busy={busy}
              onClick={() =>
                void run(async () => {
                  await api("runs/" + id + "/cancel", {})
                  await refresh()
                })
              }
            >
              <Square />
              停止
            </Button>
          ) : (
            <Button tone="quiet" busy={busy} onClick={() => void run(() => ask(result.request))}>
              <RefreshCw />
              重新运行
            </Button>
          )}
          {report && (
            <>
              <IconButton title="导出研究报告" onClick={() => saveReport(report)}>
                <Download />
              </IconButton>
              <Button tone="soft" onClick={() => open({ name: "note", run: id })}>
                <BookMarked />
                记决定
              </Button>
            </>
          )}
        </div>
      </div>
      <ErrorLine error={issue || error} />
      <div className="stack tight">
        <h2>{result.request.question || modes[result.request.mode]}</h2>
        <p className="small">
          {result.request.mode === "stock" ? (
            "股票研究 · "
          ) : result.request.mode === "etf" ? (
            "ETF 研究 · "
          ) : result.request.experiment ? (
            "历史模拟 · "
          ) : (
            <StrategyLabel id={result.request.strategy_id} />
          )}
          {time(result.created)} · {result.engine === "rules" ? "本地工具" : result.engine || "等待执行"} ·{" "}
          {result.request.online ? "允许查公开数据" : "离线"}
          {report ? " · " + report.calls + " 批公开查询" : ""}
        </p>
      </div>
      {result.error && <Hint kind="warn">{result.error}</Hint>}
      <details key={ongoing ? "live" : "ended"} className="steps" open={ongoing}>
        <summary>
          执行过程 · {result.steps.length} 步 <ChevronDown />
        </summary>
        {!result.steps.length && <p className="small">任务已加入本地队列</p>}
        {result.steps.map((s) => (
          <div key={s.id} className="step">
            {s.state === "done" ? (
              <Check />
            ) : s.state === "running" ? (
              <LoaderCircle className="spin" />
            ) : (
              <CircleAlert />
            )}
            {s.label}
            <small>
              {states[s.state]}
              {s.result?.count !== undefined ? " · " + s.result.count + " 条" : ""}
            </small>
          </div>
        ))}
      </details>
      {report && (
        <>
          {report.has_model_summary && (
            <p className="small">
              {["etf", "stock"].includes(result.request.mode)
                ? "数据来自本机公开资料，助理选取核查方向。研究标的不代表实际持仓。"
                : "助理选取证据和核查方向。下列事实直接来自研究工具或你的记录。"}
            </p>
          )}
          <Evidence report={report} />
          <Question parent={result} />
        </>
      )}
    </article>
  )
}

const frequencies: Record<string, string> = {
  weekdays: "每周一至五",
  daily: "每天",
  weekly: "每周",
  hourly: "每小时",
}
function TaskRow({ task }: { task: Task }) {
  const { viewRun, refresh } = useDesk()
  const { run, busy, error } = useAction()
  const [confirm, setConfirm] = useState(false)
  function change(action: string) {
    void run(async () => {
      const res = await api<{ id: string | null }>("tasks/" + task.id + "/" + action, {})
      await refresh()
      if (res.id) viewRun(res.id)
    })
  }
  return (
    <article className="task-row">
      <h3>{task.title}</h3>
      <small>
        {task.request.mode === "etf" ? "折溢价 · " : <StrategyLabel id={task.request.strategy_id} />}
        {frequencies[task.schedule.frequency]} · {task.request.online ? "查公开数据" : "仅本机"} ·{" "}
        {task.enabled ? "下次 " + time(task.next_run) : "已暂停"}
      </small>
      <div className="row">
        <Button tone="link" busy={busy} onClick={() => change("run")}>
          立即运行
        </Button>
        <IconButton
          title={task.enabled ? "暂停任务" : "恢复任务"}
          disabled={busy}
          onClick={() => change(task.enabled ? "pause" : "resume")}
        >
          {task.enabled ? <Pause /> : <Play />}
        </IconButton>
        {confirm ? (
          <Button tone="danger" disabled={busy} onClick={() => change("archive")}>
            确认移除
          </Button>
        ) : (
          <IconButton title="移除任务" onClick={() => setConfirm(true)}>
            <Trash2 />
          </IconButton>
        )}
      </div>
      <ErrorLine error={error} />
    </article>
  )
}
export function Research({ draft }: { draft: DraftState }) {
  const pane = useInspector({
    id: "research",
    label: "任务与研究历史",
    main: 536,
    min: 290,
    max: 520,
    initial: 342,
    breakpoint: 980,
  })
  const [scope, show] = useState("全部")
  const { data, open, viewRun, selectedRun } = useDesk()
  const [history, setHistory] = useState<Run[]>([])
  const { run, error, busy } = useAction()
  const [filter, setFilter] = useState("")
  const [end, setEnd] = useState(false)
  const all = [...data.runs, ...history.filter((r) => !data.runs.some((t) => t.id === r.id))]
  const items = all.filter(
    (r) =>
      (scope === "全部" || (scope === "定时" ? !!r.task_id : !r.task_id)) &&
      [r.request.question, modes[r.request.mode], r.request.symbols?.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
  )
  return (
    <div>
      <Header title="投资研究">
        <Button
          onClick={() => {
            if (pane.available && !pane.open) pane.show(true)
            open({ name: "task" })
          }}
        >
          <BellRing />
          添加监控
        </Button>
        {selectedRun && (
          <Button tone="solid" onClick={() => viewRun(null)}>
            <Plus />
            {draft[0].question.trim() || draft[0].symbols.length ? "继续草稿" : "新研究"}
          </Button>
        )}
        {pane.toggle}
      </Header>
      <div className="research-grid" {...pane.layout}>
        <section className="card workspace">
          {selectedRun ? <RunDetails key={selectedRun} id={selectedRun} /> : <Question draft={draft} />}
        </section>
        {pane.divider}
        <aside className="stack desk-companion" aria-label="任务与研究历史">
          <section className="card side-panel">
            <h2>
              <CalendarDays />
              持续任务
              {data.tasks.length > 0 && (
                <small className="desk-count">{data.tasks.filter((t) => t.enabled).length} 项启用</small>
              )}
            </h2>
            {data.tasks.length ? (
              data.tasks.map((t) => <TaskRow key={t.id} task={t} />)
            ) : (
              <>
                <p className="small">定期检查风险、更新行情或跟踪价格。各计划的清单在「月度调仓」管理。</p>
              </>
            )}
          </section>
          <section className="card side-panel">
            <h2>
              <MessageSquareText />
              研究历史
              {all.length > 0 && <small className="desk-count">{items.length} 项</small>}
            </h2>
            {!all.length ? (
              <p className="small">完成的研究和可追问的记录会保存在这里。</p>
            ) : (
              <div className="runs">
                {(scope !== "全部" || all.some((r) => r.task_id)) && (
                  <div className="segments run-scope" role="group" aria-label="研究来源">
                    {["全部", "手动", "定时"].map((s) => (
                      <button key={s} aria-pressed={scope === s} onClick={() => show(s)}>
                        {s}
                      </button>
                    ))}
                  </div>
                )}
                {all.length > 3 && (
                  <input
                    type="search"
                    value={filter}
                    onChange={(e) => setFilter(e.target.value)}
                    aria-label="搜索研究历史"
                    placeholder="搜索问题、类型或代码"
                  />
                )}
                {!items.length && <small>已加载的研究中没有匹配项。</small>}
                {items.map((r) => (
                  <button
                    className="run-link"
                    aria-pressed={selectedRun === r.id}
                    key={r.id}
                    onClick={() => viewRun(r.id)}
                  >
                    <span>
                      {r.request.question || modes[r.request.mode]}{" "}
                      {r.request.mode === "watch" && r.request.symbols?.join(" ")}
                    </span>
                    <small>
                      {r.request.mode === "stock" ? (
                        "股票研究 · "
                      ) : r.request.mode === "etf" ? (
                        "ETF 研究 · "
                      ) : r.request.mode === "backtest" ? (
                        "历史模拟 · "
                      ) : (
                        <StrategyLabel id={r.request.strategy_id} />
                      )}
                      {time(r.created)} · {states[r.state]}
                      {r.task_id ? " · 定时" : ""}
                    </small>
                  </button>
                ))}
                {!end && all.length >= 60 && (
                  <Button
                    tone="quiet"
                    busy={busy}
                    onClick={() =>
                      void run(async () => {
                        const next = await api<Run[]>("runs?offset=" + all.length)
                        setHistory([...history, ...next])
                        setEnd(next.length < 60)
                      })
                    }
                  >
                    更早的研究
                  </Button>
                )}
                <ErrorLine error={error} />
              </div>
            )}
          </section>
        </aside>
      </div>
    </div>
  )
}
function TaskForm() {
  const { data } = useDesk()
  const { busy, save, error } = useAction()
  const [mode, setMode] = useState("risk"),
    [frequency, setFrequency] = useState("weekdays")
  const [symbols, setSymbols] = useState<string[]>([])
  const [online, setOnline] = useState(false)
  return (
    <Modal
      title="添加监控任务"
      subtitle={
        data.strategies.length
          ? "关联「" + data.strategy.name + "」 · 按北京时间检查，独立于策略月检运行"
          : "按北京时间检查，未关联月度计划"
      }
    >
      <form
        className="stack"
        onSubmit={(e) => {
          const f = form(e)
          const request = {
            strategy_id: data.strategy.id,
            mode,
            symbols,
            online,
            question: f.question || "",
            trigger: f.trigger,
            threshold: f.threshold,
          }
          void save(
            "tasks",
            {
              title: f.title,
              request,
              schedule: { frequency, time: f.time, weekday: Number(f.weekday || 0) },
            },
            "已保存监控任务",
          )
        }}
      >
        <Field label="任务名称">
          <input name="title" required maxLength={60} placeholder="例如，每周持仓风险检查" />
        </Field>
        <div className="form-grid">
          <Field label="任务内容">
            <select
              value={mode}
              onChange={(e) => {
                setMode(e.target.value)
                setSymbols([])
                setOnline(false)
              }}
            >
              <Inputs
                items={Object.fromEntries(
                  Object.entries(modes).filter(([mode]) => !["stock", "etf", "backtest"].includes(mode)),
                )}
              />
            </select>
          </Field>
          <Field label="执行频率">
            <select value={frequency} onChange={(e) => setFrequency(e.target.value)}>
              <Inputs items={frequencies} />
            </select>
          </Field>
          {frequency === "weekly" && (
            <Field label="执行日">
              <select name="weekday">
                {"一二三四五六日".split("").map((s, i) => (
                  <option key={s} value={i}>
                    星期{s}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label={frequency === "hourly" ? "每小时仅取分钟数" : "执行时间"}>
            <input type="time" name="time" required defaultValue="18:30" />
          </Field>
        </div>
        {mode === "ask" && (
          <Field label="每次研究的问题">
            <textarea rows={3} name="question" required maxLength={1400} />
          </Field>
        )}
        {mode !== "brief" && <Selector value={symbols} change={setSymbols} single={mode === "watch"} />}
        {mode === "watch" && (
          <div className="form-grid">
            <Field label="条件">
              <select name="trigger">
                <option value="above">达到或高于</option>
                <option value="below">达到或低于</option>
              </select>
            </Field>
            <Amount positive precision={8} label="价格（原币）" name="threshold" />
          </div>
        )}
        <label className="check">
          <input
            type="checkbox"
            checked={online}
            required={mode === "sync"}
            onChange={(e) => setOnline(e.target.checked)}
          />
          允许每次查询公开数据{mode === "sync" ? "（行情更新必选）" : ""}
        </label>
        {mode === "sync" && (
          <small>将更新外币参考汇率。未选择代码时，查询月度标的、持仓和报价跟踪列表的公开报价。</small>
        )}
        <Hint>
          任务结果保存在研究历史，异常在工作台提醒。关机或服务停止后，下次启动合并补跑一次。行情为公开参考价，盘中价格触发和交易所休市未做保证。
        </Hint>
        <Submit error={error} busy={busy}>
          保存任务
        </Submit>
      </form>
    </Modal>
  )
}

type Simulation = { value: string; change: string; change_pct: string; cash: string; estimated: boolean }
function ScenarioForm() {
  const { data, ask } = useDesk()
  const { run, busy, error } = useAction()
  const [result, setResult] = useState<Simulation | null>(null)
  const p = data.portfolio
  const kinds = [...new Set(p.positions.map((a) => a.category))]
  const [value, setValue] = useState<{ shocks: Record<string, string>; fx: string; contribution: string }>()
  return (
    <Modal title="压力测试" subtitle="一次性假设，按当前账面价值估算，不写入流水">
      {!p.count ? (
        <Empty title="先完成首次核对">有持仓或现金后即可试算市场波动。</Empty>
      ) : (
        <form
          className="stack"
          onChange={() => setResult(null)}
          onSubmit={(e) => {
            const { fx, contribution, ...shocks } = form(e)
            const input = { shocks, fx, contribution }
            void run(async () => {
              setResult(await api<Simulation>("scenario", input))
              setValue(input)
            })
          }}
        >
          <div className="form-grid">
            {kinds.map((k) => (
              <Field key={k} label={categories[k] + " 涨跌 (%)"}>
                <input name={k} type="number" min="-100" max="300" step=".01" defaultValue="0" required />
              </Field>
            ))}
            <Field label="外币兑人民币变化 (%)">
              <input name="fx" type="number" min="-100" max="300" step=".01" defaultValue="0" required />
            </Field>
            <Amount name="contribution" label="新增人民币 (¥)" value="0" />
          </div>
          <ErrorLine error={error} />
          <Button type="submit" tone="solid" busy={busy}>
            <ScanLine />
            计算情景
          </Button>
          {result && (
            <>
              <Hint kind={result.estimated ? "warn" : "info"}>
                情景总资产 {money(result.value)} · 市场影响 {money(result.change)} ({pct(result.change_pct)}
                )。{result.estimated ? "含非独立或过期估值。" : ""}
                假设按资产类别统一变动，不拆解基金内的汇率敞口。
              </Hint>
              <Button
                onClick={() =>
                  void run(() =>
                    ask({ mode: "risk", scenario: value, question: "解读这次压力测试和当前持仓风险" }),
                  )
                }
              >
                交给助理分析
              </Button>
            </>
          )}
        </form>
      )}
    </Modal>
  )
}
export function ResearchPanel({ panel: p }: { panel: ResearchDialog }) {
  return p.name === "task" ? <TaskForm /> : <ScenarioForm />
}
