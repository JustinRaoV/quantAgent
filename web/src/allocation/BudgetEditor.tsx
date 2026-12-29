import { useState } from "react"
import { color, fmt } from "../core/format"
import { Button, Modal } from "../ui"
import type { Budget } from "./cadenceData"
import "./budget.css"

export function BudgetEditor({
  config,
  assets,
  cancel,
  apply,
  busy,
  error,
  submitText = "重新试算",
}: {
  config: Budget
  assets: { name: string; symbol: string }[]
  cancel: () => void
  apply: (config: Budget) => void
  busy: boolean
  error: string
  submitText?: string
}) {
  const [capital, invest] = useState(String(config.capital))
  const [weights, allocate] = useState(config.weights.map(String))
  const total = weights.reduce((a, b) => a + Number(b), 0)
  const valid = total === 100 && weights.every((w) => /^\d{1,3}$/.test(w))
  return (
    <Modal
      title="调整模拟配置"
      onDismiss={cancel}
      subtitle="只用于模拟。权重为零的资产不参与建仓和行情下载，不改动账本或计划。"
    >
      <form
        className="practice-form"
        onSubmit={(event) => {
          event.preventDefault()
          if (valid) apply({ capital: Number(capital), weights: weights.map(Number) })
        }}
      >
        <label>
          模拟本金（元）
          <input
            type="number"
            min={10000}
            max={100000000}
            required
            step={1}
            value={capital}
            onChange={(e) => invest(e.target.value)}
          />
        </label>
        <div>
          <strong>目标权重</strong>
          <Button tone="link" onClick={() => allocate(weights.map(() => "25"))}>
            恢复等权
          </Button>
        </div>
        {assets.map((item, i) => (
          <label key={item.symbol}>
            <i style={{ background: color(i) }} />
            <span>
              {item.name}
              <small>{item.symbol}</small>
            </span>
            <input
              type="number"
              aria-label={item.name + "模拟权重"}
              value={weights[i]}
              min="0"
              max="100"
              step="1"
              required
              onChange={(e) => allocate(weights.with(i, e.target.value))}
            />
            %
          </label>
        ))}
        <p role="status" className={valid ? "" : "warning-text"}>
          {valid
            ? "合计 100% · 按 100 份整手买入，余款保留为现金。"
            : "当前合计 " + fmt(total, 2, 0) + "%，请输入合计 100% 的整数权重。"}
        </p>
        <p>佣金万分之二，每笔最低 5 元。另计单边万分之二滑点。</p>
        {error && <p role="alert">{error}</p>}
        <footer className="modal-footer">
          <Button onClick={cancel}>取消</Button>
          <Button busy={busy} tone="solid" type="submit" disabled={!valid}>
            {submitText}
          </Button>
        </footer>
      </form>
    </Modal>
  )
}
