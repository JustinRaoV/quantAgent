import { useRef, useEffect, useState } from "react"
import {
  ArrowRight,
  CheckCircle2,
  Download,
  FileText,
  HardDriveDownload,
  Import,
  LoaderCircle,
} from "lucide-react"
import { api, checkBackup, download, err } from "../core/http"
import { bytes, time } from "../core/format"
import { Button, ErrorLine, useAction, useDesk } from "../ui"

type Status = { empty: boolean; changes: number | null; limit: number }
type Summary = {
  revision: string
  restored: boolean
  accounts: number
  entries: number
  last_entry: string | null
  tasks: number
  notes: number
  plans: number
  unfinished: number
}
function Migration({ status }: { status: Status }) {
  const { run, busy, error, setError } = useAction()
  const { refresh, navigate } = useDesk()
  const [review, show] = useState<{ file: File; summary: Summary }>()
  const filePicker = useRef<HTMLInputElement>(null)
  const [restored, complete] = useState<Summary>()
  function inspect(input: HTMLInputElement) {
    const file = input.files?.[0]
    if (!file) return
    input.value = ""
    show(undefined)
    if (!file.size || file.size > status.limit) {
      setError("请选择有效的 SQLite 备份。超过 " + bytes(status.limit) + " 的文件请用终端恢复到新目录。")
      return
    }
    void run(async () => {
      const summary = await checkBackup<Summary>(file)
      show({ file, summary })
    })
  }
  function restore() {
    if (!review) return
    void run(async () => {
      const result = await checkBackup<Summary>(review.file, review.summary.revision)
      if (!result.restored) throw Error("未完成恢复，请核对账本状态。")
      show(undefined)
      complete(result)
      await refresh()
    })
  }
  if (restored)
    return (
      <section className="settings-confirm stack tight" role="status">
        <h3>
          <CheckCircle2 aria-hidden />
          已恢复 {restored.accounts} 个账户、{restored.entries} 条有效流水
        </h3>
        <p>请先核对账户与持仓。月度清单和后台任务的自动执行已暂停。行情与历史库可按需重新获取。</p>
        <Button tone="solid" onClick={() => navigate("账户持仓")}>
          核对恢复的持仓 <ArrowRight aria-hidden />
        </Button>
      </section>
    )
  const summary = review?.summary
  return (
    <section className="stack tight">
      <h3 className="row">
        <Import aria-hidden />
        从备份恢复
      </h3>
      {!status.empty ? (
        <p>当前账本已有记录。为避免覆盖，请在空白工作台中恢复。两份账本无法合并。</p>
      ) : (
        <>
          <p>只选自己从工作台下载的 SQLite 文件。先在本机校验，确认后才写入这个空账本。登录口令单独保存。</p>
          <div className="actions">
            <input
              ref={filePicker}
              hidden
              type="file"
              aria-label="选择备份文件"
              accept=".sqlite3,.sqlite"
              disabled={busy}
              onChange={(e) => inspect(e.currentTarget)}
            />
            <Button tone="soft" disabled={busy} onClick={() => filePicker.current?.click()}>
              <Import aria-hidden />
              {review ? "重新选择备份" : "选择备份文件"}
            </Button>
            <small>最多 {bytes(status.limit)}</small>
          </div>
          {busy && !review && <span role="status">正在核对完整性和流水…</span>}
          {review && summary && (
            <div className="settings-confirm stack tight">
              <b>核验通过 · 尚未写入</b>
              <p>
                {review.file.name} · {bytes(review.file.size)}
              </p>
              <dl className="backup-summary">
                {[
                  ["账户", summary.accounts],
                  ["有效流水", summary.entries],
                  ["最近流水", summary.last_entry || "暂无"],
                  ["月度计划", summary.plans],
                  ["投资记录", summary.notes],
                  ["后台任务", summary.tasks],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <p>
                恢复后暂停月度自动清单和周期任务。
                {summary.unfinished > 0 ? "有 " + summary.unfinished + " 项未完成的运行将取消。" : ""}
                不会触发行情下载、下单或转账。
              </p>
              <div className="actions">
                <Button tone="solid" busy={busy} onClick={restore}>
                  确认恢复到空账本
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    show(undefined)
                    setError("")
                  }}
                >
                  取消
                </Button>
              </div>
            </div>
          )}
          <ErrorLine error={error} />
        </>
      )}
    </section>
  )
}

export function Backups() {
  const { data, open, refresh } = useDesk()
  const { busy, error, run } = useAction()
  const [status, set] = useState<Status>()
  const [done, confirm] = useState(false)
  const [failure, fail] = useState("")
  const [reload, retry] = useState(0)
  const s = data.status
  useEffect(() => {
    let current = true
    fail("")
    api<Status>("backup/status")
      .then((v) => {
        if (current) set(v)
      })
      .catch((e) => {
        if (current) fail(err(e))
      })
    return () => {
      current = false
    }
  }, [reload, s.revision, s.backup])
  const changes = status?.changes
  return (
    <div className="settings-content">
      <section className="stack tight">
        <h3 className="row">
          <HardDriveDownload aria-hidden />
          账本备份
        </h3>
        <p>
          包含账户、持仓、流水、调仓计划、策略和个人记录。公开行情、历史库和登录口令不随账本迁移。文件未单独加密，请妥善保管。
        </p>
        {status?.empty ? (
          <p>添加记录后，可以在这里下载备份。</p>
        ) : (
          status && (
            <div className="settings-highlight">
              <strong>
                {!s.backup
                  ? "还没有生成过备份"
                  : changes
                    ? "上次备份后有 " + changes + " 条变更记录"
                    : "最近生成于 " + s.backup.slice(0, 4) + "-" + time(s.backup)}
              </strong>
              <div className="actions">
                <Button
                  tone="solid"
                  busy={busy}
                  onClick={() =>
                    void run(async () => {
                      await download("backup", "QuantAgent-" + data.today + ".sqlite3")
                      confirm(true)
                      await refresh()
                      retry((n) => n + 1)
                    })
                  }
                >
                  <Download aria-hidden />
                  下载完整备份
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => void run(() => download("export", "流水-" + data.today + ".csv"))}
                >
                  导出流水
                </Button>
              </div>
              {done && <p role="status">已生成备份，请确认文件保存完成。</p>}
              <ErrorLine error={error} />
            </div>
          )
        )}
        <details className="settings-path">
          <summary>账本位置与导入</summary>
          <p className="selectable">{s.directory}</p>
          <Button tone="link" onClick={() => open({ name: "import" })}>
            <FileText aria-hidden />
            导入 CSV 数据
          </Button>
        </details>
      </section>
      {s.preview ? (
        <p>开发预览不接收个人备份。</p>
      ) : status ? (
        <Migration status={status} />
      ) : failure ? (
        <div>
          <ErrorLine error={failure} />
          <Button onClick={() => retry((n) => n + 1)}>重试</Button>
        </div>
      ) : (
        <LoaderCircle className="spin" aria-label="正在核对账本" />
      )}
    </div>
  )
}
