import { useEffect, useState } from "react"
import { ArrowLeft } from "lucide-react"
import { api, err } from "../../core/http"
import { root } from "../model"
import type { Page, Report } from "./model"
import { switchTopic } from "../../studyRoute"
import { History } from "./History"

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
  const [report, put] = useState<Report | null>()
  const [error, fail] = useState("")
  const [attempt, retry] = useState(0)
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
      />
    )
  return (
    <div className="cy-work">
      <button className="cy-link" onClick={back}>
        <ArrowLeft />
        返回{simple ? "组合对比" : "资产配置"}
      </button>
      <h1>长周期资产配置</h1>
      <div className="cy-panel">
        {error ? (
          <p role="alert">{error}</p>
        ) : report === null ? (
          <p>
            本机尚未生成长周期研究。准备 2015 年以来的股票与 ETF 历史库后，在项目目录运行{" "}
            <code>./start study-cycles --download</code> 下载公开资料并计算。已有封存资料时运行{" "}
            <code>./start study-cycles</code> 即可。
          </p>
        ) : (
          <p role="status">正在核对长周期研究…</p>
        )}
        {(error || report === null) && (
          <button className="cy-link" onClick={() => retry((x) => x + 1)}>
            重新读取
          </button>
        )}
      </div>
    </div>
  )
}
