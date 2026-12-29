import type { ResearchDialog } from "../app/panels"
import { useState } from "react"
import { ScanLine } from "lucide-react"
import { categories } from "../data"
import { api } from "../core/http"
import { form, money, pct } from "../core/format"
import { Amount, Button, Empty, ErrorLine, Field, Hint, Modal, useAction, useDesk } from "../ui"
import { TaskForm } from "./Tasks"

type Simulation = { value: string; change: string; change_pct: string; cash: string; estimated: boolean }

function ScenarioForm() {
  const { data, ask } = useDesk()
  const { run, busy, error } = useAction()
  const [result, setResult] = useState<Simulation | null>(null)
  const p = data.portfolio
  const kinds = [...new Set(p.positions.map((a) => a.category))]
  const [value, setValue] = useState<{ shocks: Record<string, string>; fx: string; contribution: string }>()
  return (
    <Modal title="压力测试" subtitle="一次性假设，按当前账面价值估算，不写入流水">
      {!p.count ? (
        <Empty title="先完成首次核对">有持仓或现金后即可试算市场波动。</Empty>
      ) : (
        <form
          className="stack"
          onChange={() => setResult(null)}
          onSubmit={(e) => {
            const { fx, contribution, ...shocks } = form(e)
            const input = { shocks, fx, contribution }
            void run(async () => {
              setResult(await api<Simulation>("scenario", input))
              setValue(input)
            })
          }}
        >
          <div className="form-grid">
            {kinds.map((k) => (
              <Field key={k} label={categories[k] + " 涨跌 (%)"}>
                <input name={k} type="number" min="-100" max="300" step=".01" defaultValue="0" required />
              </Field>
            ))}
            <Field label="外币兑人民币变化 (%)">
              <input name="fx" type="number" min="-100" max="300" step=".01" defaultValue="0" required />
            </Field>
            <Amount name="contribution" label="新增人民币 (¥)" value="0" />
          </div>
          <ErrorLine error={error} />
          <Button type="submit" tone="solid" busy={busy}>
            <ScanLine />
            计算情景
          </Button>
          {result && (
            <>
              <Hint kind={result.estimated ? "warn" : "info"}>
                情景总资产 {money(result.value)} · 市场影响 {money(result.change)} ({pct(result.change_pct)}
                )。{result.estimated ? "含非独立或过期估值。" : ""}
                假设按资产类别统一变动，不拆解基金内的汇率敞口。
              </Hint>
              <Button
                onClick={() =>
                  void run(() =>
                    ask({ mode: "risk", scenario: value, question: "解读这次压力测试和当前持仓风险" }),
                  )
                }
              >
                交给助理分析
              </Button>
            </>
          )}
        </form>
      )}
    </Modal>
  )
}

export function ResearchPanel({ panel: p }: { panel: ResearchDialog }) {
  return p.name === "task" ? <TaskForm /> : <ScenarioForm />
}
