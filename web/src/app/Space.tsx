import { useEffect, useState } from "react"
import { HardDrive, RefreshCw, Trash2 } from "lucide-react"
import { api } from "../core/http"
import { bytes, color } from "../core/format"
import { Button, ErrorLine, IconButton, useAction, useDesk } from "../ui"

const groups = {
  ledger: "个人账本",
  quotes: "行情、估值与筛选",
  equity: "股票与 ETF 回测库",
  filings: "财报与下载进度",
  research: "配置与因子研究",
} as const

type Usage = {
  groups: Record<keyof typeof groups, number>
  total: number
  free: number
  pending: number
  revision: string | null
  syncing: boolean
}
export function Space() {
  const { data } = useDesk()
  const [info, receive] = useState<Usage>()
  const { busy, error, run } = useAction()
  const [ask, review] = useState(false)
  const [removed, done] = useState(0)
  function read() {
    review(false)
    void run(async () => receive(await api<Usage>("storage")))
  }
  useEffect(() => {
    void run(async () => receive(await api<Usage>("storage")))
  }, [run])
  function discard() {
    if (!info?.revision || !ask || busy) return
    const revision = info.revision
    review(false)
    void run(async () => {
      try {
        const result = await api<{ removed: number }>("storage/discard", { revision, confirm: true })
        done(result.removed)
      } finally {
        receive(await api<Usage>("storage"))
      }
    })
  }
  const ids = Object.keys(groups) as (keyof typeof groups)[]
  return (
    <div className="settings-content">
      <section className="stack tight">
        <div className="row spread">
          <h3 className="row">
            <HardDrive aria-hidden />
            工作台数据
          </h3>
          <IconButton title="重新计算空间占用" disabled={busy} onClick={read}>
            <RefreshCw className={busy ? "spin" : ""} />
          </IconButton>
        </div>
        <ErrorLine error={error} />
        {info ? (
          <div className="storage-table">
            <div className="row spread">
              <strong>{bytes(info.total)}</strong>
              <span>
                {data.status.container ? "数据卷可用" : "所在磁盘可用"} {bytes(info.free)}
              </span>
            </div>
            <div className="storage-meter" aria-hidden="true">
              {ids.map((id, i) => (
                <div
                  key={id}
                  style={{
                    width: info.total ? (100 * info.groups[id]) / info.total + "%" : "0",
                    background: color(i),
                  }}
                />
              ))}
            </div>
            <dl>
              {ids.map((id, i) => (
                <div className="row spread" key={id}>
                  <dt>
                    <i style={{ background: color(i) }} />
                    {groups[id]}
                  </dt>
                  <dd>{bytes(info.groups[id])}</dd>
                </div>
              ))}
            </dl>
            <p>
              按数据文件大小统计。应用和下载到其他位置的备份另计。
              {data.status.container ? "Docker 卷的可用空间可能与宿主机不同。" : ""}
            </p>
          </div>
        ) : (
          busy && <p role="status">正在计算…</p>
        )}
      </section>
      {info && (
        <section className="stack tight">
          <h3>临时下载</h3>
          {removed > 0 && <p role="status">已删除 {bytes(removed)} 的下载进度。</p>}
          {info.syncing ? (
            <p>历史库正在同步。结束后可重新检查占用。</p>
          ) : info.pending > 0 ? (
            <div className="settings-confirm stack tight">
              <strong>可续传的财报文件 · {bytes(info.pending)}</strong>
              <p>放弃后需要重新下载。已完成的历史库、研究版本和个人账本都会保留。</p>
              {!data.status.preview && info.revision && (
                <div className="actions">
                  {ask ? (
                    <>
                      <Button tone="danger" disabled={busy} onClick={discard}>
                        确认删除下载进度
                      </Button>
                      <Button onClick={() => review(false)}>保留</Button>
                    </>
                  ) : (
                    <Button disabled={busy} onClick={() => review(true)}>
                      <Trash2 aria-hidden />
                      放弃续传
                    </Button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p>没有可清理的财报下载进度。内容相同的财报不会重复保存。</p>
          )}
          <p>
            日常记账和四资产调仓对比无需完整历史库。全市场回测首次同步需约 5 GB 临时空间，历史财报另需约 1.8
            GB 临时空间。
          </p>
        </section>
      )}
    </div>
  )
}
