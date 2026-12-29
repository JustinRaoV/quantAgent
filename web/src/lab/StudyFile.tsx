import { createContext, useContext, useRef, useState } from "react"
import { Download, FolderOpen } from "lucide-react"
import { useDesktopAction } from "../desktop"
import { api, err, money, saveBlob } from "../data"
import { Button, ErrorLine, Hint, Modal } from "../ui"
import type { Basket } from "../equity/basket"
import { frequencies as periods, type Study as Mixed } from "../equity/model"
import { frequencies, modes, type Study as ETF } from "./model"
import "./studyfile.css"

interface Editors {
  etf: ETF
  portfolio: ETF
  mixed: Mixed
  basket: Basket
}
type Target = keyof Editors
type Study = Editors[Target]
type FileData = { format: "quantagent.study/v1"; study: Study }
export type FileRequest = { target: Target; study?: Study }

export const FileDesk = createContext<{
  request?: FileRequest
  set: (value?: FileRequest) => void
  move: (value: FileRequest) => void
  mixedReady: boolean
} | null>(null)

const destination = (s: Study): Target =>
  "parts" in s ? (s.parts.length > 1 ? "portfolio" : "etf") : "sleeves" in s ? "basket" : "mixed"
const labels = {
  etf: "策略工作台 · ETF 规则",
  portfolio: "策略组合 · ETF 规则",
  mixed: "策略工作台 · 股票与 ETF",
  basket: "策略组合 · 股票与 ETF",
}
function describe(s: Mixed) {
  return [
    periods[s.frequency],
    s.fixed.map((t) => t.symbol + " " + t.weight + "%").join("、"),
    s.selector ? s.selector.factors.length + " 个因子 · 选 " + s.selector.count + " 只" : "",
    Number(s.reserve_pct) > 0 ? "现金 " + s.reserve_pct + "%" : "",
  ]
    .filter(Boolean)
    .join(" · ")
}

function Overview({ study: s }: { study: Study }) {
  const rules =
    "parts" in s
      ? s.parts.map((p) => [
          p.name,
          p.weight,
          [
            modes[p.mode],
            p.mode === "hold" ? "" : frequencies[p.frequency],
            p.targets.map((t) => t.symbol + (t.weight == null ? "" : " " + t.weight + "%")).join("、"),
          ]
            .filter(Boolean)
            .join(" · "),
        ])
      : "sleeves" in s
        ? s.sleeves.map((v) => [v.study.name, v.weight, describe(v.study)])
        : [[s.name, "100", describe(s)]]
  return (
    <div className="file-preview">
      <small>{labels[destination(s)]}</small>
      <h3>{s.name}</h3>
      <dl>
        <div>
          <dt>模拟资金</dt>
          <dd>{money(s.capital)}</dd>
        </div>
        <div>
          <dt>回测区间</dt>
          <dd>
            {s.start} 至 {s.end}
          </dd>
        </div>
        <div>
          <dt>比较基准</dt>
          <dd>{s.benchmark || "无"}</dd>
        </div>
      </dl>
      <ul>
        {rules.map(([name, weight, detail], i) => (
          <li key={i}>
            {rules.length > 1 && (
              <b>
                {name} · {weight}%
              </b>
            )}
            <span>{detail}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

// Export and import use the same strict schema as the simulator. The new
// draft never inherits an existing record id, market data or simulation.
export function StudyFiles<K extends Target>({
  target,
  current,
  dirty,
  locked,
  apply,
}: {
  target: K
  current: Editors[K]
  dirty: boolean
  locked: boolean
  apply: (study: Editors[K]) => void
}) {
  const desk = useContext(FileDesk)!
  const input = useRef<HTMLInputElement>(null)
  const [error, fail] = useState("")
  const [working, busy] = useState(false)
  const [discard, consent] = useState(false)
  const open = desk.request?.target === target
  const incoming = open ? desk.request?.study : undefined
  const next = incoming && destination(incoming)
  const change = !!next && next !== target
  const missing = !!change && (next === "mixed" || next === "basket") && !desk.mixedReady

  useDesktopAction(!locked, ({ action }) => {
    if (action === "file") show()
  })
  function show(study?: Study) {
    consent(false)
    fail("")
    desk.set({ target, study })
  }
  function close() {
    if (working) return
    consent(false)
    fail("")
    desk.set()
  }
  async function transfer(file?: File) {
    busy(true)
    if (file) show()
    else fail("")
    try {
      if (file && file.size > 256 * 1024) throw Error("请选择 256 KB 以内的 JSON 策略文件。")
      const content = file
        ? new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer())
        : JSON.stringify({ format: "quantagent.study/v1", study: current })
      const verified = await api<FileData>("lab/parameters", { content })
      if (file) show(verified.study)
      else {
        const name = verified.study.name.replace(/[^\p{L}\p{N} ._-]/gu, "_")
        saveBlob(
          new Blob([JSON.stringify(verified, null, 2) + "\n"], { type: "application/json" }),
          "QuantAgent-" + name + ".json",
        )
        desk.set()
      }
    } catch (e) {
      fail(e instanceof TypeError && file ? "请使用 UTF-8 编码的 JSON 文件。" : err(e))
    } finally {
      busy(false)
    }
  }
  return (
    <>
      <Button
        tone="quiet"
        className="file-command"
        title="策略参数文件"
        aria-label="策略参数文件"
        aria-haspopup="dialog"
        disabled={locked}
        onClick={() => show()}
      >
        <FolderOpen />
      </Button>
      {open && (
        <Modal title={incoming ? "核对导入参数" : "策略参数文件"} onDismiss={close}>
          <div className="study-files">
            <Overview study={incoming ?? current} />
            {incoming ? (
              <p>仅载入新的编辑草稿。不会下载行情、启动回测或更改月度计划。</p>
            ) : (
              <p>
                JSON
                文件含名称、模拟本金、日期和规则。分享前请检查名称及金额。文件不包含账户、实际持仓、行情和回测结果。
              </p>
            )}
            {missing && (
              <Hint kind="warn">这是股票与 ETF 的回测方案。请先在「股票与 ETF」准备历史库，再导入文件。</Hint>
            )}
            {incoming && dirty && !change && (
              <label>
                <input type="checkbox" checked={discard} onChange={(e) => consent(e.target.checked)} />
                我确认放弃此编辑器内未保存的修改
              </label>
            )}
            <ErrorLine error={error} />
            <input
              type="file"
              aria-label="选择策略 JSON 文件"
              hidden
              ref={input}
              accept=".json,application/json"
              onChange={(e) => {
                const file = e.target.files?.[0]
                e.target.value = ""
                if (file) void transfer(file)
              }}
            />
            <div className="file-actions">
              <Button disabled={working || locked} onClick={() => input.current?.click()}>
                <FolderOpen />
                {incoming ? "重新选择" : "打开文件…"}
              </Button>
              {incoming && next ? (
                <Button
                  tone="solid"
                  disabled={locked || working || missing || (!change && dirty && !discard)}
                  onClick={() => {
                    if (change) {
                      consent(false)
                      fail("")
                      desk.move({ target: next, study: incoming })
                      return
                    }
                    close()
                    apply(incoming as Editors[K])
                    window.scrollTo(0, 0)
                  }}
                >
                  {change ? "切换到" + labels[next] : "载入新草稿"}
                </Button>
              ) : (
                <Button tone="solid" busy={working} disabled={locked} onClick={() => void transfer()}>
                  <Download />
                  导出参数…
                </Button>
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}
