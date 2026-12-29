import { Download, Upload } from "lucide-react"
import { useState } from "react"
import { money } from "../core/format"
import { api, download } from "../core/http"
import { type D } from "../data"
import { Button, ErrorLine, Hint, Modal, useAction, useDesk } from "../ui"

interface CsvPreview {
  inserted: number
  skipped: number
  value: D
  preview: { line: number; row: Record<string, string>; new: boolean }[]
  token: string
}

export function ImportCsv() {
  const { busy, run, error, setError } = useAction()
  const { close, notify, refresh } = useDesk()
  const [prices, setPrices] = useState(false),
    [text, setText] = useState("")
  const [preview, setPreview] = useState<CsvPreview | null>(null)
  function reset(p: boolean) {
    setPrices(p)
    setPreview(null)
    setText("")
    setError("")
  }
  function load(file?: File) {
    setText("")
    setPreview(null)
    if (!file) return
    void run(async () => {
      if (file.size > 3000000) throw new Error("文件大小超过 3 MB")
      const raw = await file.text()
      setPreview(await api<CsvPreview>("import", { text: raw, prices }))
      setText(raw)
    })
  }
  return (
    <Modal title="导入 CSV" subtitle="使用 UTF-8 编码，先检查变动再确认写入" wide>
      <div className="stack">
        <div className="row spread wrapline">
          <div className="segments">
            <button aria-pressed={!prices} disabled={busy} onClick={() => reset(false)}>
              资金流水
            </button>
            <button aria-pressed={prices} disabled={busy} onClick={() => reset(true)}>
              历史报价
            </button>
          </div>
          <Button
            tone="link"
            onClick={() =>
              void run(() =>
                download(
                  "export?kind=" + (prices ? "prices" : "template"),
                  (prices ? "报价" : "流水") + "模板.csv",
                ),
              )
            }
          >
            <Download />
            下载模板
          </Button>
        </div>
        <Hint>
          {prices
            ? "填写日期、代码、单价和来源。汇率用 FX.USD 等代码表示一外币单位折合人民币。"
            : "按日期先后填写流水。首次出现的账户及标的需提供币种、名称、类别。同一账户下的流水号用于查重。持仓表请在「核对持仓」里导入。"}
        </Hint>
        <label className="button file-button">
          <Upload />
          选择 CSV 文件
          <input
            key={String(prices)}
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(e) => {
              load(e.target.files?.[0])
              e.target.value = ""
            }}
          />
        </label>
        <ErrorLine error={error} />
        {preview && (
          <>
            <strong>
              新增 {preview.inserted} 条，跳过 {preview.skipped} 条 · 导入后资产估值 {money(preview.value)}
            </strong>
            <div className="preview-list">
              {preview.preview.map((x) => (
                <div key={x.line}>
                  <small>
                    第 {x.line} 行 · {x.new ? "新增" : "重复"}
                  </small>
                  {Object.values(x.row).filter(Boolean).join(" · ")}
                </div>
              ))}
            </div>
            <Button
              tone="solid"
              busy={busy}
              disabled={!preview.inserted}
              onClick={() =>
                void run(async () => {
                  const result = await api<CsvPreview>("import", { prices, text, confirm: preview.token })
                  close()
                  notify("已导入 " + result.inserted + " 条记录")
                  await refresh()
                })
              }
            >
              确认导入
            </Button>
          </>
        )}
      </div>
    </Modal>
  )
}
