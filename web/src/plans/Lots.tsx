import { useState } from "react"
import { Calculator, RefreshCw } from "lucide-react"
import { api, err } from "../core/http"
import { color, form, money, number, pct } from "../core/format"
import { fullSymbol, type Target } from "../data"
import { Amount, Button, ErrorLine, External, Hint, Modal, useAction, useDesk } from "../ui"
import { examples, matchesSample } from "./Strategies"

type Quote = { symbol: string; name: string; day: string; price: string; source: string; url: string }
type Row = { target: Target; code: string; price: string; quote?: Quote; problem?: string }
type Trial = {
  gross: string
  cash: string
  fee: string
  reserved: string
  rows: {
    target: string
    lot_cost: string | null
    quantity: string
    gross: string
    weight: string
    fee: string
    cash: string
  }[]
}
const listed = /^(5\d{5}\.SH|15\d{4}\.SZ)$/
const label = (t: Target) => (t.kind === "deposit" ? "黄金 ETF（假设）" : t.label)

async function lookup(row: Row): Promise<Row> {
  const symbol = fullSymbol(row.code)
  if (!symbol) return row
  try {
    const quote = await api<Quote>("funds/quote", { symbol })
    return { target: row.target, code: symbol, price: quote.price, quote }
  } catch (e) {
    return { target: row.target, code: symbol, price: "", problem: err(e) }
  }
}

export function Lots() {
  const { data } = useDesk()
  const [cfg] = useState(data.strategy)
  const { busy, error, setError, run } = useAction()
  const [rows, setRows] = useState<Row[]>(() =>
    cfg.targets.map((target) => {
      const symbols = [
        ...new Set(
          cfg.routes.filter((r) => r.bucket === target.key && listed.test(r.symbol)).map((r) => r.symbol),
        ),
      ]
      return { target, code: symbols.length === 1 ? symbols[0] : "", price: "" }
    }),
  )
  const [result, setResult] = useState<Trial | null>(null)
  const days = new Set(rows.filter((r) => r.quote).map((r) => r.quote!.day))
  const manual = rows.some((r) => !r.quote && r.price)
  const samples = rows.filter((r) => !r.code && matchesSample(r.target))
  function reset() {
    setResult(null)
    setError("")
  }
  function edit(i: number, patch: Partial<Row>) {
    setRows(rows.map((r, j) => (j === i ? { ...r, ...patch, quote: undefined, problem: undefined } : r)))
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    const values = form(e)
    const online = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "online"
    reset()
    void run(async () => {
      const symbols = rows.map((r) => fullSymbol(r.code)).filter(Boolean)
      if (!symbols.length) throw new Error("请先填写要试算的代码")
      if (symbols.some((s) => !listed.test(s)))
        throw new Error("仅限沪深 ETF，例如 518880.SH 或 159 开头的深市代码")
      if (new Set(symbols).size !== symbols.length) throw new Error("请勿重复使用同一代码")
      if (rows.some((r) => !r.code.trim() && r.price)) throw new Error("填入价格后还需填写对应代码")
      let selected = rows
      if (online) {
        // Warm the shared public catalogue once. Query the remaining daily bars in small batches.
        selected = rows.slice()
        const pending = rows.flatMap((r, i) => (r.code.trim() ? [i] : []))
        while (pending.length) {
          await Promise.all(
            pending.splice(0, pending.length === symbols.length ? 1 : 3).map(async (i) => {
              selected[i] = await lookup(rows[i])
            }),
          )
        }
        setRows(selected)
      }
      if (!selected.some((r) => r.price)) throw new Error("没有可用价格。请手填价格或查询公开日线。")
      const items = selected.map((r) => ({
        key: r.target.key,
        symbol: fullSymbol(r.code) || null,
        price: r.price || null,
      }))
      setResult(await api<Trial>("lots", { ...values, items, strategy_id: cfg.id, version: cfg.version }))
    })
  }
  return (
    <Modal
      title="场内整手试算"
      subtitle={cfg.name + " · 假设从现金建仓，每项选一只沪深 ETF，不改动调仓计划和账本"}
      wide
    >
      <form className="stack lots" onSubmit={submit} onChange={reset}>
        <div className="lot-terms">
          <Amount label="初始金额（元）" name="capital" value={cfg.capital} positive disabled={busy} />
          <Amount label="佣金（万分之）" name="fee_bps" value={0} disabled={busy} />
          <Amount label="单笔最低佣金（元）" name="min_fee" value={0} disabled={busy} />
        </div>
        <div className="row spread wrapline lot-tools">
          <small>100 份一手，含费不超过各项预算，未用金额留作现金。</small>
          {!!samples.length && (
            <Button
              tone="link"
              disabled={busy}
              onClick={() => {
                reset()
                setRows(
                  rows.map((r) => (samples.includes(r) ? { ...r, code: examples[r.target.key].code } : r)),
                )
              }}
            >
              填入 {samples.length} 个场内示例代码
            </Button>
          )}
        </div>
        <div className="lot-grid">
          {rows.map((r, i) => {
            const t = r.target
            const row = result?.rows[i]
            return (
              <div className="lot-line" key={t.key}>
                <div className="lot-caption">
                  <strong>
                    <i style={{ background: color(i) }} />
                    {label(t)}
                  </strong>
                  <small>
                    目标 {number(t.weight)}% {row && money(row.target)}
                  </small>
                </div>
                <div className="lot-fields">
                  <input
                    aria-label={label(t) + " 代码"}
                    value={r.code}
                    onChange={(e) => edit(i, { code: e.target.value, price: "" })}
                    placeholder={t.key === "treasury" ? "待核实" : "ETF 代码"}
                    disabled={busy}
                    maxLength={9}
                    autoComplete="off"
                  />
                  <input
                    aria-label={label(t) + " 每份价格"}
                    type="number"
                    min="0.001"
                    step="0.001"
                    inputMode="decimal"
                    value={r.price}
                    onChange={(e) => edit(i, { price: e.target.value })}
                    placeholder="价格（元）"
                    disabled={busy}
                  />
                  <small>
                    {r.problem ? (
                      <span className="warning-text">{r.problem}</span>
                    ) : r.quote ? (
                      <>
                        <External href={r.quote.url}>
                          {r.quote.day} · {r.quote.source}
                        </External>{" "}
                        {r.quote.name}
                      </>
                    ) : r.price ? (
                      "手填价格，未验证品种"
                    ) : t.key === "treasury" ? (
                      "尚未核实沪深美债 ETF"
                    ) : (
                      "可手填价格或查询日线"
                    )}
                  </small>
                </div>
                {row ? (
                  <div className="lot-answer">
                    <strong>
                      {row.lot_cost ? number(row.quantity) + " 份 · " + pct(row.weight) : "整项保留"}
                    </strong>
                    <small>{row.lot_cost ? "一手 " + money(row.lot_cost) : "缺少代码或价格"}</small>
                    <small>余 {money(row.cash)}</small>
                  </div>
                ) : (
                  <div className="lot-answer">
                    <small>{r.code ? "等待试算" : "未选代码"}</small>
                  </div>
                )}
              </div>
            )
          })}
        </div>
        {result && (
          <div className="stack tight" aria-live="polite">
            <div className="lot-summary">
              <div>
                <small>预计买入市值</small>
                <strong>{money(result.gross)}</strong>
              </div>
              <div>
                <small>预估佣金合计</small>
                <strong>{money(result.fee)}</strong>
              </div>
              <div>
                <small>剩余现金</small>
                <strong>{money(result.cash)}</strong>
              </div>
            </div>
            {Number(result.reserved) > 0 && (
              <small className="warning-text">
                其中 {money(result.reserved)} 因缺少代码或价格保留，不分配给其他品种。
              </small>
            )}
            {(days.size > 1 || (days.size > 0 && manual)) && (
              <Hint kind="warn">价格来自不同日期或混合了手填值，不能当作同一时点的组合估值。</Hint>
            )}
          </div>
        )}
        <small>
          佣金默认
          0，请按券商实际条件填写。点击「取日线并试算」会用公开日线覆盖手填价，只向行情源查询所填代码。日线可能延迟或未收盘，未检查溢价、停牌及交易权限。
        </small>
        <ErrorLine error={error} />
        <div className="row wrapline lot-buttons">
          <Button type="submit" value="local" disabled={busy}>
            <Calculator />
            按输入试算
          </Button>
          <Button
            type="submit"
            value="online"
            tone="solid"
            busy={busy}
            disabled={!rows.some((r) => r.code.trim())}
          >
            <RefreshCw />
            取日线并试算
          </Button>
        </div>
      </form>
    </Modal>
  )
}
