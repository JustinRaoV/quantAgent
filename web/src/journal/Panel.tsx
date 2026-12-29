import type { JournalDialog } from "../app/panels"
import { Bell, Check, ChevronRight } from "lucide-react"
import { api } from "../core/http"
import { form, time } from "../core/format"
import { Amount, Button, Empty, ErrorLine, Field, Modal, Submit, useAction, useDesk } from "../ui"
import { NoteForm, ReviewForm } from "./Notes"
import { Settings } from "../app/Settings"
import { AuditLog } from "./AuditLog"

function PolicyForm() {
  const { data } = useDesk()
  const { busy, error, save } = useAction()
  const p = data.portfolio.policy
  return (
    <Modal title="目标与风险提醒" subtitle="应用于整个账本。月度调仓只使用各参与账户指定的可用资金。">
      <form
        className="stack"
        onSubmit={(e) => {
          const f = form(e)
          void save(
            "policy",
            {
              ...p,
              ...f,
              goal: f.goal || null,
              deadline: f.deadline || null,
              cap: f.cap || null,
              reserve: f.reserve || null,
              drawdown: f.drawdown || null,
            },
            "已保存个人目标",
            "PUT",
          )
        }}
      >
        <Field label="目标名称">
          <input defaultValue={p.label} name="label" maxLength={60} placeholder="可选" />
        </Field>
        <div className="form-grid">
          <Amount
            name="goal"
            label="目标金额 (¥)"
            value={p.goal}
            required={false}
            positive
            placeholder="未设置"
          />
          <Field label="目标日期">
            <input type="date" name="deadline" defaultValue={p.deadline || ""} />
          </Field>
          <Amount name="cap" label="单一标的上限 (%)" value={p.cap} required={false} placeholder="未设置" />
          <Amount
            name="drawdown"
            label="回撤提醒阈值 (%)"
            value={p.drawdown}
            required={false}
            placeholder="未设置"
          />
        </div>
        <Amount
          name="reserve"
          label="现金储备提醒线 (¥)"
          value={p.reserve}
          required={false}
          placeholder="未设置"
          hint="仅提醒。要预留现金，请在核对持仓时从纳入的可用现金中扣除。"
        />
        <Field label="投资期限">
          <input name="horizon" defaultValue={p.horizon} maxLength={150} />
        </Field>
        <Field label="风险偏好与个人约束">
          <textarea name="risk" defaultValue={p.risk} maxLength={250} rows={3} />
        </Field>
        <Submit busy={busy} error={error}>
          保存目标
        </Submit>
      </form>
    </Modal>
  )
}

function Alerts() {
  const { data, viewRun, navigate, refresh, switchStrategy } = useDesk()
  const { error, run, busy } = useAction()
  return (
    <Modal title="提醒" subtitle="仅保留仍需关注的情况，条件解除后自动收起">
      {data.alerts.length ? (
        <div className="stack">
          {data.alerts.map((x) => (
            <div className="alert" key={x.id}>
              <div className="row spread">
                <h3 className="row">
                  <Bell />
                  {x.title}
                </h3>
                {!x.seen && <span className="pill warn">未读</span>}
              </div>
              <p>{x.body}</p>
              <div className="row spread">
                <small>{time(x.updated)}</small>
                <div className="actions">
                  {!x.seen && (
                    <Button
                      tone="quiet"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api("alerts/" + x.id + "/seen", {})
                          await refresh()
                        })
                      }
                    >
                      <Check />
                      已读
                    </Button>
                  )}
                  <Button
                    tone="link"
                    onClick={() =>
                      x.run_id
                        ? viewRun(x.run_id)
                        : x.key.startsWith("month:")
                          ? void switchStrategy(x.key.split(":").length === 3 ? x.key.split(":")[1] : "main")
                          : navigate(x.key.startsWith("review:") ? "投资记录" : "账户持仓")
                    }
                  >
                    查看
                    <ChevronRight />
                  </Button>
                </div>
              </div>
            </div>
          ))}
          <ErrorLine error={error} />
        </div>
      ) : (
        <Empty title="暂无待处理提醒" />
      )}
    </Modal>
  )
}

export function GeneralPanel({ panel: p }: { panel: JournalDialog }) {
  switch (p.name) {
    case "alerts":
      return <Alerts />
    case "note":
      return <NoteForm id={p.run} symbol={p.symbol} content={p.content} defaultKind={p.kind} />
    case "reviewNote":
      return <ReviewForm note={p.note} />
    case "policy":
      return <PolicyForm />
    case "settings":
      return <Settings initial={p.section} />
    case "log":
      return <AuditLog />
  }
}
