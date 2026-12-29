import { useState } from "react"
import { useInspector } from "../Inspector"
import { BellRing, CalendarDays, MessageSquareText, Plus } from "lucide-react"
import { modes, states, type Run } from "../data"
import { api } from "../core/http"
import { time } from "../core/format"
import { Button, ErrorLine, Header, useAction, useDesk } from "../ui"
import { StrategyLabel, type DraftState, Question } from "./Question"
import { RunDetails } from "./Report"
import { TaskRow } from "./Tasks"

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
