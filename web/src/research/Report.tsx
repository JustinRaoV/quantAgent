import { useEffect, useRef, useState } from "react"
import {
  ChartNoAxesCombined,
  BookMarked,
  Check,
  ChevronDown,
  CircleAlert,
  Download,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  Square,
} from "lucide-react"
import { active, modes, states, type Report, type Result } from "../data"
import { api, err, saveBlob } from "../core/http"
import { time } from "../core/format"
import { Button, ErrorLine, External, Hint, IconButton, useAction, useDesk } from "../ui"
import { StrategyLabel, Question } from "./Question"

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

export function RunDetails({ id }: { id: string }) {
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
