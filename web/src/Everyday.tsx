import { lazy, Suspense, useState } from "react"
import { ArrowRight, LoaderCircle } from "lucide-react"
import { PersonalOverview } from "./ledger/PersonalOverview"
import { Button, ErrorLine, useDesk } from "./ui"
import type { Page } from "./app/views"
import { Comparison } from "./optimize/Comparison"
import { Cadence } from "./allocation/Cadence"
import { useReport } from "./optimize/useReport"
import { range, initialSelection, type StudyView, type Split } from "./optimize/model"
import "./optimize/optimize.css"
import { useTopic } from "./studyRoute"

const Allocation = lazy(() => import("./allocation/Allocation"))
type Props = {
  other: boolean
  overview: boolean
  review: () => void
  open: (page: Page, optimize?: StudyView) => void
}
function Examples({ open }: Pick<Props, "open">) {
  const { report, job, problem, loading, refresh } = useReport("main")
  const [split, set] = useState<Split>("holdout")
  const [selection, choose] = useState(initialSelection)
  const toDesk = () => open("策略工作台", { split, selection })
  return (
    <>
      <div className="os-flex qa-simple-title">
        <div>
          <h1>{report ? "10 万元组合对比" : "组合对比"}</h1>
          {report && <p>历史模拟 · 股票仅用沪深主板 · 每月调整 · 与实际账户分开</p>}
        </div>
        {report && (
          <div className="os-select" role="group" aria-label="选择历史区间">
            {(["validation", "holdout"] as const).map((k) => {
              const s = report.phases[k]!
              return (
                <button key={k} aria-pressed={k === split} onClick={() => set(k)}>
                  {range(s.from_day, s.through)}
                </button>
              )
            })}
          </div>
        )}
      </div>
      {problem && (
        <div className="os-flex">
          <ErrorLine error={problem} />
          <Button onClick={refresh}>重试</Button>
        </div>
      )}
      {report ? (
        <>
          <Comparison report={report} simple split={split} selection={selection} change={choose} />
          <div className="os-flex qa-more">
            <p>每段都重新从 10 万元起步，不能把两个数字相加。模拟包含费用，历史结果不保证未来收益。</p>
            <Button onClick={toDesk}>
              在专业模式深入研究
              <ArrowRight />
            </Button>
          </div>
        </>
      ) : (loading && !problem) || (job?.running && job.slot === "main") ? (
        <section className="os-box os-empty">
          <LoaderCircle className="spin" />
          <h2>{job?.running ? "正在计算主板结果 " + job.progress + "%" : "正在核对历史结果"}</h2>
        </section>
      ) : (
        <>
          <Cadence ordinary professional={() => open("资产配置")} />
          <div className="os-flex qa-more">
            <p>还可比较股票和 ETF 混合组合。主板研究需要另行准备历史行情和财报。</p>
            <Button tone="link" onClick={toDesk}>
              打开专业模式准备数据 <ArrowRight aria-hidden />
            </Button>
          </div>
        </>
      )}
    </>
  )
}
export default function Everyday({ overview, open, review, other }: Props) {
  const { data } = useDesk()
  const topic = useTopic()
  if (!overview && data.status.allocation_ready)
    return (
      <div className="aa-ordinary">
        {other && !topic ? (
          <div className="os qa-simple">
            <Examples open={open} />
          </div>
        ) : (
          <Suspense fallback={<LoaderCircle className="spin" aria-label="读取组合" />}>
            <Allocation visible ordinary professional={() => open("资产配置")} />
          </Suspense>
        )}
      </div>
    )
  return (
    <div className="os qa-simple">
      {overview ? <PersonalOverview open={open} review={review} /> : <Examples open={open} />}
    </div>
  )
}
