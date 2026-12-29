import { useState } from "react"
import { Pause, Play, Trash2 } from "lucide-react"
import { modes, type Task } from "../data"
import { api } from "../core/http"
import { form, time } from "../core/format"
import {
  Amount,
  Button,
  ErrorLine,
  Field,
  Hint,
  IconButton,
  Inputs,
  Modal,
  Submit,
  useAction,
  useDesk,
} from "../ui"
import { StrategyLabel, Selector } from "./Question"

const frequencies: Record<string, string> = {
  weekdays: "每周一至五",
  daily: "每天",
  weekly: "每周",
  hourly: "每小时",
}

export function TaskRow({ task }: { task: Task }) {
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

export function TaskForm() {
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
