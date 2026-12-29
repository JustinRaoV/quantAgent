import { useState } from "react"
import { Archive, ArrowRight, BookOpenCheck, ClipboardList, FileText, Heart } from "lucide-react"
import { api } from "../core/http"
import { form, pct, time } from "../core/format"
import { type Note } from "../data"
import {
  Button,
  ErrorLine,
  External,
  Field,
  Hint,
  IconButton,
  Modal,
  Submit,
  useAction,
  useDesk,
} from "../ui"

export const labels: Record<string, string> = {
  decision: "投资决定",
  preference: "投资偏好",
  evidence: "研究资料",
  archive: "旧版记录",
}

export function NoteCard({ note: n }: { note: Note }) {
  const { data, open, viewRun, refresh, notify } = useDesk()
  const linked = data.months.find(
    (m) =>
      m.plan.month === n.context.month &&
      (m.plan.strategy_id || "main") === (n.context.strategy_id || "main"),
  )
  const { busy, run, error } = useAction()
  const [archiving, setArchiving] = useState(false)
  const Icon = n.kind === "decision" ? ClipboardList : n.kind === "preference" ? Heart : FileText
  return (
    <article className="note">
      <div className="row spread wrapline">
        <span className="row">
          <Icon />
          <strong>{labels[n.kind]}</strong>
          {n.symbol && <span className="pill">{n.symbol}</span>}
          {n.context.strategy_name && <span className="pill">{n.context.strategy_name}</span>}
        </span>
        <small>{n.context.source_day || n.created.slice(0, 4) + "-" + time(n.created)}</small>
      </div>
      <p className="pre">{n.content}</p>
      {n.context.url && <External href={n.context.url}>查看原始资料</External>}
      {n.outcome ? (
        <Hint kind="good">
          <strong>已复核 · {time(n.closed)}</strong>
          <p className="pre">{n.outcome}</p>
        </Hint>
      ) : n.review ? (
        <span className={"pill " + (n.due ? "warn" : "")}>
          {n.review} {n.due ? "待复核" : "复核"}
        </span>
      ) : null}
      {n.context.price_change != null && (
        <p className="small">记录以来的报价变化 {pct(n.context.price_change)}，未含分红、费用和个人交易。</p>
      )}
      <div className="actions">
        {linked && (
          <Button tone="link" onClick={() => open({ name: "month", item: linked })}>
            {linked.plan.month} 调仓清单
            <ArrowRight />
          </Button>
        )}
        {n.run_id && (
          <Button tone="link" onClick={() => viewRun(n.run_id)}>
            关联研究
            <ArrowRight />
          </Button>
        )}
        {n.kind === "decision" && !n.closed && (
          <Button tone="soft" onClick={() => open({ name: "reviewNote", note: n })}>
            <BookOpenCheck />
            记录复核
          </Button>
        )}
        {archiving ? (
          <>
            <Button tone="quiet" onClick={() => setArchiving(false)}>
              取消
            </Button>
            <Button
              busy={busy}
              onClick={() =>
                void run(async () => {
                  await api("notes/" + n.id + "/archive", {})
                  await refresh()
                  notify("已归档，不再用于后续研究")
                })
              }
            >
              确认归档并停止引用
            </Button>
          </>
        ) : (
          <IconButton title="归档此记录" onClick={() => setArchiving(true)}>
            <Archive />
          </IconButton>
        )}
      </div>
      <ErrorLine error={error} />
    </article>
  )
}

export function NoteForm({
  id,
  symbol,
  content,
  defaultKind,
}: {
  id?: string
  symbol?: string
  content?: string
  defaultKind?: string
}) {
  const { data } = useDesk()
  const [kind, setKind] = useState(defaultKind ?? (content ? "evidence" : "decision"))
  const { busy, error, save } = useAction()
  return (
    <Modal
      title="新增投资记录"
      subtitle={id ? "将关联当前研究，之后可以回看原始依据" : "只保存你确认的内容，在本机研究时按相关性引用"}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          const f = form(e)
          void save(
            "notes",
            {
              kind,
              content: f.content,
              symbol: f.symbol || null,
              review: f.review || null,
              source_day: f.source_day || null,
              url: f.url || null,
              run_id: id || null,
            },
            "记录已保存",
          )
        }}
      >
        <div className="segments">
          {["decision", "preference", "evidence"].map((k) => (
            <button type="button" key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>
              {labels[k]}
            </button>
          ))}
        </div>
        <Field label="内容">
          <textarea
            name="content"
            defaultValue={content}
            required
            maxLength={3000}
            rows={5}
            placeholder={
              kind === "decision"
                ? "我决定怎样做，基于什么证据，什么情况会让我改变判断？"
                : kind === "preference"
                  ? "投资期限、现金需求或风险偏好"
                  : "摘录事实并注明来源"
            }
          />
        </Field>
        <Field label="关联标的（可选）">
          <select name="symbol" defaultValue={symbol || ""}>
            <option value="">整个组合</option>
            {data.assets.map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.name} · {a.symbol}
              </option>
            ))}
          </select>
        </Field>
        {kind === "decision" && (
          <Field label="复核日（可选）">
            <input type="date" name="review" />
          </Field>
        )}
        {kind === "evidence" && (
          <>
            <Field label="资料日期">
              <input type="date" required name="source_day" max={data.today} defaultValue={data.today} />
            </Field>
            <Field label="原文链接（可选）">
              <input type="url" name="url" placeholder="https://" />
            </Field>
          </>
        )}
        <Submit busy={busy} error={error}>
          保存记录
        </Submit>
      </form>
    </Modal>
  )
}

export function ReviewForm({ note }: { note: Note }) {
  const { busy, error, save } = useAction()
  return (
    <Modal title="复核投资决定">
      <form
        className="stack"
        onSubmit={(e) => void save("notes/" + note.id + "/review", form(e), "已保存复核结论")}
      >
        <p className="panel-surface pre">{note.content}</p>
        <Field label="复核结论">
          <textarea
            name="outcome"
            rows={5}
            maxLength={2400}
            required
            placeholder="哪些预期成立，哪些需要修正？"
          />
        </Field>
        <Submit busy={busy} error={error}>
          完成复核
        </Submit>
      </form>
    </Modal>
  )
}
