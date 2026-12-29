import { KeyRound, LockKeyhole } from "lucide-react"
import { useState } from "react"
import { api } from "../core/http"
import { Button, ErrorLine, useAction, useDesk } from "../ui"
import { TerminalCommand } from "./Access"

export function AccessSettings() {
  const {
    data: { status },
    refresh,
    lock,
  } = useDesk()
  const { run, busy, error } = useAction()
  const [editing, edit] = useState(false)
  const [saved, confirmSaved] = useState(false)
  const configured = status.password_set
  const title = configured ? "修改个人口令" : "设置个人口令"

  function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const input = new FormData(form)
    void run(async () => {
      const current = String(input.get("current") ?? "")
      const value = String(input.get("value") ?? "")
      if (value !== input.get("confirm")) throw Error("两次输入的口令不同。")
      await api("session/password", { current, value })
      form.reset()
      edit(false)
      confirmSaved(true)
      await refresh()
    })
  }

  return (
    <div className="access-settings">
      <div className="actions">
        <Button
          tone="link"
          disabled={busy}
          aria-expanded={editing}
          onClick={() => {
            confirmSaved(false)
            edit(!editing)
          }}
        >
          <KeyRound />
          {title}
        </Button>
        <Button
          disabled={busy}
          onClick={() => {
            if (window.confirm("锁定此标签页并放弃未保存的编辑？已保存的数据将保留，其他标签页仍可使用。"))
              lock()
          }}
        >
          <LockKeyhole />
          锁定此页
        </Button>
      </div>
      {saved ? (
        <p role="status">口令已保存。下次可从书签或已安装的网页直接解锁。</p>
      ) : (
        <p>将首页加入书签或安装为网页应用。服务运行时，可用个人口令解锁。</p>
      )}
      {editing && (
        <form method="post" onSubmit={save} className="stack tight">
          {configured && (
            <label>
              当前口令
              <input
                type="password"
                name="current"
                autoComplete="current-password"
                required
                maxLength={128}
              />
            </label>
          )}
          <label>
            新口令
            <input
              type="password"
              name="value"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
              placeholder="12 至 128 个字符"
            />
          </label>
          <label>
            再次输入新口令
            <input
              type="password"
              name="confirm"
              autoComplete="new-password"
              required
              minLength={12}
              maxLength={128}
            />
          </label>
          <p>仅用于打开工作台，不加密备份。已登录的窗口继续有效。</p>
          <ErrorLine error={error} />
          <div className="actions">
            <Button tone="solid" busy={busy} type="submit">
              保存口令
            </Button>
            <Button onClick={() => edit(false)} disabled={busy}>
              取消
            </Button>
          </div>
        </form>
      )}
      {configured && (
        <details>
          <summary>忘记口令</summary>
          {status.container ? (
            <TerminalCommand command="docker compose exec app quantagent password" />
          ) : (
            <p>
              在启动命令后追加 <code> password</code>，从本机终端重置。请勿把口令写在命令里。
            </p>
          )}
        </details>
      )}
    </div>
  )
}
