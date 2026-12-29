import { useCallback, useEffect, useRef, useState } from "react"
import { Check, Database, FileChartColumn, Globe2, LoaderCircle, ShieldCheck } from "lucide-react"
import { api, err } from "../../core/http"
import { root as market, type Job as Sync } from "../../equity/model"
import { Button, ErrorLine, useAction } from "../../ui"
import { root, type Job } from "../model"
import "./run.css"

const endpoint = root + "/cycles/job"
type Mode = "download" | "replay" | "verify"
interface Preparation {
  inputs: { market: boolean | null; funds: boolean; sealed: boolean; partial: boolean }
  sync: Sync
  job: Job & { mode?: Mode; stopping?: boolean; report_id?: string }
}

// Visiting the page only checks local files. Each network step requires a click.
export function Run({ report, refresh }: { report?: string; refresh: () => void }) {
  const [state, setState] = useState<Preparation>()
  const [issue, fail] = useState("")
  const [attempt, retry] = useState(0)
  const { run, error, busy, setError } = useAction()
  const seen = useRef("")
  const reload = useCallback(() => {
    setError("")
    retry((n) => n + 1)
  }, [setError])

  useEffect(() => {
    if (busy) return
    let active = true
    let timer = 0
    async function read() {
      try {
        const next = await api<Preparation>(endpoint)
        if (!active) return
        setState(next)
        fail("")
        const { job, sync } = next
        if (job.running || sync.running) {
          timer = window.setTimeout(read, 1600)
        } else if (!report && job.slot === "cycles" && job.report_id && job.report_id !== seen.current) {
          seen.current = job.report_id
          refresh()
        }
      } catch (e) {
        if (active) fail(err(e))
      }
    }
    void read()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [attempt, busy, report, refresh])

  if (issue)
    return (
      <div className="cy-operation">
        <ErrorLine error={issue} />
        <Button onClick={reload}>重试</Button>
      </div>
    )
  if (!state) return <p role="status">正在核对本机资料…</p>
  const { inputs, sync, job } = state
  const cycle = job.slot === "cycles"
  const ready = inputs.funds || inputs.market
  const verified = cycle && job.mode === "verify" && job.report_id === report && !!report
  const mode = report ? "verify" : inputs.sealed ? "replay" : "download"
  const needsMarket = !report && !ready
  const label = needsMarket
    ? "同步沪深历史库"
    : report
      ? "离线复核报告"
      : inputs.sealed
        ? "用本机资料生成"
        : inputs.partial
          ? "继续下载并生成"
          : "下载公开资料并生成"
  const failed = error || (cycle && job.error) || (needsMarket && sync.error)
  function submit() {
    void run(async () => {
      if (needsMarket) await api(market + "/sync", {})
      else await api(endpoint, { mode })
      seen.current = ""
      reload()
    })
  }
  function cancel() {
    void run(async () => {
      await api(endpoint, {}, "DELETE")
      reload()
    })
  }
  return (
    <div className="cy-preparation">
      {!report && (
        <ol>
          {[
            {
              icon: Database,
              done: ready,
              title: "沪深回测历史库",
              text: inputs.funds
                ? "已提取 9 只 ETF 的独立快照，后续行情更新不改变这份样本。"
                : ready
                  ? "已检测到历史库。计算前会核对交易日、分红及 9 只场内 ETF 的覆盖。"
                  : "首次下载约 1 GB，需约 5 GB 临时空间。核对 2015 年 1 月至 2026 年 11 月的基金记录。",
            },
            {
              icon: Globe2,
              done: inputs.sealed,
              title: "指数、汇率与宏观资料",
              text: inputs.sealed
                ? "已封存公开资料，复算时不联网。"
                : "用于研究 ETF 上市前的时期。仅发送公开数据查询，中断后可继续下载。",
            },
            {
              icon: FileChartColumn,
              done: false,
              title: "生成长周期报告",
              text: "按 10 万元试算四等份、全天候和永久组合，分开列示指数代理与基金实测。不会改动持仓。",
            },
          ].map(({ icon: Icon, done, title, text }) => (
            <li key={title} className={done ? "ready" : ""}>
              <i>{done ? <Check aria-hidden /> : <Icon aria-hidden />}</i>
              <div>
                <h3>
                  {title}
                  {done && <span>已准备</span>}
                </h3>
                <p>{text}</p>
              </div>
            </li>
          ))}
        </ol>
      )}
      <div className="cy-operation">
        {sync.running || job.running ? (
          <>
            <span role="status">
              <LoaderCircle className="spin" aria-hidden />
              {sync.running
                ? [sync.phase, sync.progress == null ? "" : sync.progress + "%"].filter(Boolean).join(" · ")
                : !cycle
                  ? "其他研究正在计算，完成后可继续"
                  : job.stopping
                    ? "完成当前步骤后停止…"
                    : job.phase}
            </span>
            {job.running && cycle && (
              <Button tone="link" disabled={job.stopping} busy={busy} onClick={cancel}>
                停止计算
              </Button>
            )}
            {sync.running && !sync.financial && (
              <Button
                tone="link"
                busy={busy}
                onClick={() =>
                  void run(async () => {
                    await api(market + "/sync", {}, "DELETE")
                    reload()
                  })
                }
              >
                停止同步
              </Button>
            )}
          </>
        ) : (
          <>
            <Button tone={report ? "soft" : "solid"} busy={busy} onClick={submit}>
              {report && !busy && <ShieldCheck aria-hidden />}
              {label}
            </Button>
            {!report && (
              <Button
                tone="link"
                disabled={busy}
                onClick={() => {
                  reload()
                  refresh()
                }}
              >
                重新读取
              </Button>
            )}
            {verified && <span role="status">复算结果与这份报告一致</span>}
            {cycle && job.cancelled && <span role="status">已停止，已保存的资料仍可使用。</span>}
          </>
        )}
      </div>
      {failed && <ErrorLine error={failed} />}
    </div>
  )
}
