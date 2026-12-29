import { useState } from "react"
import { money } from "../core/format"
import { Button, Modal } from "../ui"
import { boards, type Selector, type Study } from "./model"
import { Numeric, numberInput } from "./Inputs"

export function Pool({
  s,
  budget,
  close,
  change,
}: {
  s: Selector
  budget: number
  close: () => void
  change: (s: Selector) => void
}) {
  const [p, edit] = useState(s)
  const valid =
    p.boards.length > 0 &&
    Number.isInteger(p.min_age) &&
    p.min_age >= 20 &&
    p.min_age <= 750 &&
    p.min_amount !== "" &&
    +p.min_amount >= 0 &&
    +p.min_amount <= 10000000 &&
    Number.isInteger(p.liquid_top) &&
    (p.liquid_top === 0 || (p.liquid_top >= p.count && p.liquid_top <= 6000)) &&
    Number.isInteger(p.buffer) &&
    p.buffer >= 0 &&
    p.buffer <= 100
  return (
    <Modal
      title="历史股票池"
      subtitle="每期从信号日仍在市的股票开始筛选。板块权限请按自己的证券账户选择。"
      onDismiss={close}
    >
      <div className="eq-fields">
        <div className="eq-field wide">
          <b>纳入板块</b>
          <div className="eq-board-choices">
            {boards.map((b) => (
              <label key={b}>
                <input
                  type="checkbox"
                  checked={p.boards.includes(b)}
                  onChange={() =>
                    edit({
                      ...p,
                      boards: p.boards.includes(b) ? p.boards.filter((x) => x !== b) : [...p.boards, b],
                    })
                  }
                />
                {b}
              </label>
            ))}
          </div>
        </div>
        <div className="eq-field">
          <b>至少上市</b>
          <Numeric
            label="至少上市交易日"
            value={p.min_age}
            change={(v) => edit({ ...p, min_age: numberInput(v) })}
            integer
            min={20}
            max={750}
            unit="交易日"
          />
        </div>
        <div className="eq-field">
          <b>20 日均成交额下限</b>
          <Numeric
            label="20 日均成交额下限"
            value={p.min_amount}
            change={(v) => edit({ ...p, min_amount: v })}
            max={10000000}
            unit="万元"
          />
        </div>
        <div className="eq-field">
          <b>按成交额取前</b>
          <Numeric
            label="按成交额取前"
            value={p.liquid_top}
            change={(v) => edit({ ...p, liquid_top: numberInput(v) })}
            max={6000}
            integer
            unit="只"
          />
          <small>0 为不限，其余须 ≥ 持股只数</small>
        </div>
        <div className="eq-field">
          <b>留仓排名缓冲</b>
          <Numeric
            label="留仓排名缓冲"
            value={p.buffer}
            change={(v) => edit({ ...p, buffer: numberInput(v) })}
            max={100}
            integer
            unit="名"
          />
          <small>持仓在前 {s.count + (p.buffer || 0)} 名可优先保留</small>
        </div>
        <label className="check wide">
          <input
            type="checkbox"
            checked={p.exclude_st}
            onChange={() => edit({ ...p, exclude_st: !p.exclude_st })}
          />
          按信号日状态剔除 ST 与 *ST
        </label>
        <div className="eq-field wide">
          <label className="check">
            <input
              type="checkbox"
              checked={p.affordable ?? false}
              onChange={() => edit({ ...p, affordable: !p.affordable })}
            />
            每只初始预算至少可买一笔
          </label>
          <small>
            选股本金按名额均分，每只 {Number.isFinite(budget) && budget > 0 ? money(budget) : "待定"}
            。按信号日限价与费用核算，科创板按 200 股，其余按 100
            股。门槛不随净值变化，实际成交还受权重和现金限制。
          </small>
        </div>
        <p className="eq-note wide">
          仅保留信号日有成交、近 20 日至少成交 18
          日、回看期完整且权益可核对的股票。固定持仓不参与排名。未来退市不会影响今天的资格。
        </p>
      </div>
      <div className="modal-footer">
        {!valid && <small role="alert">请选择板块并检查阈值</small>}
        <Button onClick={close}>取消</Button>
        <Button tone="solid" disabled={!valid} onClick={() => change(p)}>
          应用筛选
        </Button>
      </div>
    </Modal>
  )
}

export function Execution({
  study,
  close,
  change,
}: {
  study: Study
  close: () => void
  change: (s: Study) => void
}) {
  const [s, set] = useState(study)
  const valid =
    [s.fee_bps, s.slippage_bps, s.etf_fee_bps ?? 0].every((v) => v !== "" && +v >= 0 && +v <= 100) &&
    [s.min_fee, s.etf_min_fee ?? 0].every((v) => v !== "" && +v >= 0 && +v <= 1000) &&
    +s.participation_pct > 0 &&
    +s.participation_pct <= 5 &&
    [s.buy_gap_pct, s.drift_pct].every((v) => v !== "" && +v >= 0 && +v <= 20)
  const fields = [
    ["fee_bps", "佣金", "bp", 100],
    ["min_fee", "每笔最低", "元", 1000],
    ["slippage_bps", "单边滑点", "bp", 100],
    ["buy_gap_pct", "买入限价高于前收", "%", 20],
    ["drift_pct", "调仓偏差下限", "百分点", 20],
    ["participation_pct", "单笔占 20 日均量上限", "%", 5],
  ] as const
  return (
    <Modal
      title="成交与费用"
      subtitle="1 bp = 0.01%。佣金和最低费用为模拟参数，可按自己的交割单修改。"
      onDismiss={close}
    >
      <div className="eq-fields">
        {fields.map(([k, label, unit, max]) => (
          <div key={k} className="eq-field">
            <b>{label}</b>
            <Numeric value={s[k]} label={label} max={max} change={(v) => set({ ...s, [k]: v })} unit={unit} />
          </div>
        ))}
        <label className="check wide">
          <input
            type="checkbox"
            checked={s.etf_fee_bps != null}
            onChange={(e) =>
              set({
                ...s,
                etf_fee_bps: e.target.checked ? s.fee_bps : null,
                etf_min_fee: e.target.checked ? s.min_fee : null,
              })
            }
          />
          为 ETF 单独设置佣金
        </label>
        {s.etf_fee_bps != null && (
          <>
            <div className="eq-field">
              <b>ETF 佣金</b>
              <Numeric
                label="ETF 佣金"
                value={s.etf_fee_bps}
                change={(v) => set({ ...s, etf_fee_bps: v })}
                max={100}
                unit="bp"
              />
            </div>
            <div className="eq-field">
              <b>ETF 每笔最低</b>
              <Numeric
                label="ETF 每笔最低"
                value={s.etf_min_fee ?? s.min_fee}
                change={(v) => set({ ...s, etf_min_fee: v })}
                max={1000}
                unit="元"
              />
            </div>
          </>
        )}
        <p className="eq-note wide">
          下单前按限价预留现金，开盘价超限就放弃。滑点按成交额单独扣除。偏差下限仅用于仍需保留的仓位，清仓和首次买入不受影响。股票另计卖出印花税、双边过户费与估算红利税。
        </p>
      </div>
      <div className="modal-footer">
        <Button onClick={close}>取消</Button>
        <Button tone="solid" disabled={!valid} onClick={() => change(s)}>
          应用设置
        </Button>
      </div>
    </Modal>
  )
}
