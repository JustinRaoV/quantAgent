import { useCallback, useEffect, useState } from "react"
import { ArrowLeft } from "lucide-react"
import { api, err } from "../../core/http"
import { root } from "../model"
import type { Page, Report } from "./model"
import { switchTopic } from "../../studyRoute"
import { History } from "./History"
import { useDesk } from "../../ui"
import { Run } from "./Run"

export default function Local({
  simple,
  initial,
  back,
  topic,
}: {
  topic: Page
  simple?: boolean
  initial: string[]
  back: () => void
}) {
  const { data } = useDesk()
  const [report, put] = useState<Report | null>()
  const [error, fail] = useState("")
  const [attempt, retry] = useState(0)
  const refresh = useCallback(() => retry((x) => x + 1), [])
  const locked = simple || data.status.preview
  useEffect(() => {
    let active = true
    fail("")
    api<{ report: Report | null }>(root + "/cycles")
      .then((x) => {
        if (active) put(x.report)
      })
      .catch((e) => {
        if (active) fail(err(e))
      })
    return () => {
      active = false
    }
  }, [attempt])
  if (report)
    return (
      <History
        topic={topic}
        onChange={switchTopic}
        d={report}
        simple={simple}
        back={back}
        initial={initial}
        review={locked ? undefined : <Run report={report.id} refresh={refresh} />}
      />
    )
  return (
    <div className="cy-work">
      <button className="cy-link" onClick={back}>
        <ArrowLeft />
        返回{simple ? "组合对比" : "资产配置"}
      </button>
      <div className="cy-setup">
        <header>
          <h1>长周期资产配置</h1>
          {report === null && <p>本机尚未生成长周期研究。先准备公开资料，再比较不同经济周期的收益和风险。</p>}
        </header>
        <div className="cy-panel">
          {error && <p role="alert">{error}</p>}
          {!error && report === undefined ? (
            <p role="status">正在核对长周期研究…</p>
          ) : locked ? (
            <>
              <p>{data.status.preview ? "开发预览不下载研究数据。" : "可在专业模式中准备数据并生成报告。"}</p>
              <div>
                <button className="cy-link" onClick={refresh}>
                  重新读取
                </button>
              </div>
            </>
          ) : (
            <Run refresh={refresh} />
          )}
        </div>
      </div>
    </div>
  )
}
