import { useEffect, useState } from "react"
import { ArrowRight, Check, Copy, LoaderCircle, LockKeyhole } from "lucide-react"
import { deployment, err, signIn, signInIssue } from "../core/http"
import mark from "../mark.svg"
import "./access.css"

export function TerminalCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false)
  const [failed, fail] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied(true)
      fail(false)
    } catch {
      fail(true)
    }
  }
  useEffect(() => {
    if (!copied) return
    const id = window.setTimeout(() => setCopied(false), 1800)
    return () => clearTimeout(id)
  }, [copied])
  return (
    <div className="access-command">
      <code>{command}</code>
      <button
        type="button"
        title={copied ? "已复制" : "复制命令"}
        aria-label={copied ? "已复制" : "复制命令"}
        onClick={copy}
      >
        {copied ? <Check /> : <Copy />}
      </button>
      {failed && <small role="status">请选中命令后手动复制。</small>}
    </div>
  )
}

function SignIn({ refresh }: { refresh: () => Promise<void> }) {
  const [message, show] = useState(signInIssue)
  const [busy, working] = useState(false)
  const [container, detect] = useState<boolean>()
  useEffect(() => {
    const abort = new AbortController()
    deployment(abort.signal)
      .then((info) => detect(info.container === true))
      .catch(() => {
        if (!abort.signal.aborted) show("本机服务未响应，请检查是否已启动。")
      })
    return () => abort.abort()
  }, [])
  async function login(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    working(true)
    show("")
    const form = event.currentTarget
    try {
      await signIn("password", String(new FormData(form).get("password") ?? ""))
      form.reset()
      await refresh()
    } catch (error) {
      show(err(error))
    } finally {
      working(false)
    }
  }
  return (
    <div className="unlock-body">
      <h2>打开个人工作台</h2>
      <p>请从本机启动器进入</p>
      {container ? (
        <>
          <p>在部署目录中运行下面的命令，打开终端显示的一次性链接。链接有效期为 5 分钟。</p>
          <TerminalCommand command="docker compose exec -T app quantagent link" />
        </>
      ) : (
        <p>重新运行启动命令即可打开已解锁的页面。直接访问网址无法读取你的个人账本。</p>
      )}
      <form onSubmit={login} method="post">
        <label htmlFor="workbench-key">已设口令？也可以直接解锁</label>
        <div>
          <LockKeyhole aria-hidden="true" />
          <input
            type="password"
            id="workbench-key"
            name="password"
            autoComplete="current-password"
            placeholder="输入个人口令"
            maxLength={128}
            required
          />
          <button type="submit" aria-label="解锁工作台" disabled={busy}>
            {busy ? <LoaderCircle className="spin" /> : <ArrowRight />}
          </button>
        </div>
      </form>
      {message && <p role="alert">{message}</p>}
      <small>仅限本机使用 · 请勿转发登录链接</small>
    </div>
  )
}

export function Access({
  locked,
  problem,
  refresh,
}: {
  locked: boolean
  problem: string
  refresh: () => Promise<void>
}) {
  return (
    <main className="lock-screen">
      <section aria-labelledby="app-title" className={locked || problem ? "unlock-card" : ""}>
        <h1 id="app-title">
          <img src={mark} alt="" width="44" height="44" />
          QuantAgent
        </h1>
        {locked ? (
          <SignIn refresh={refresh} />
        ) : problem ? (
          <div className="unlock-body">
            <p role="alert">{problem}</p>
            <button type="button" className="retry-start" onClick={() => void refresh()}>
              重新连接
            </button>
          </div>
        ) : (
          <LoaderCircle aria-label="正在读取本地账本" className="spin" />
        )}
      </section>
    </main>
  )
}
