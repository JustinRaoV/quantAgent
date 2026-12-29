import { useState } from "react"
import { ArrowRight, Check, ClipboardPaste, FileImage, LoaderCircle, ScanText } from "lucide-react"
import { api } from "../core/http"
import { number } from "../core/format"
import type { Balance } from "../data"
import { Button, ErrorLine, Field, Hint, Modal, useAction, useDesk } from "../ui"

interface Draft {
  source: string
  cash?: string
  available_cash?: string
  positions: Record<string, Partial<Balance>>
  warnings: string[]
}
interface Change {
  symbol: string | null
  old: string
  new: string
}
interface Reply {
  saved: boolean
  changes: Change[]
  token: string
}
async function tableFile(file: File) {
  if (file.size > 350000) throw new Error("请仅选择持仓表，文件需小于 350 KB")
  const bytes = await file.arrayBuffer()
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    try {
      return new TextDecoder("gb18030", { fatal: true }).decode(bytes)
    } catch {
      throw new Error("请导出 UTF-8 或 GB18030 编码的持仓文本")
    }
  }
}
async function picture(file: File) {
  if (file.size > 3600000) throw new Error("截图需小于 3.6 MB，请裁剪持仓区域")
  const reader = new FileReader()
  return await new Promise<string>((resolve, reject) => {
    reader.onload = () => resolve(String(reader.result).split(",")[1])
    reader.onerror = () => reject(new Error("无法读取文件"))
    reader.readAsDataURL(file)
  })
}
export function Reconcile({ id }: { id: number }) {
  const { data, open, refresh, notify, close } = useDesk()
  const { run, busy, error, setError } = useAction()
  const account = data.portfolio.accounts.find((a) => a.id === id)!
  const check = data.checks[id]
  const bank = check.provider === "cib"
  const last = check.statement
  const routes = data.statement_routes.filter((r) => r.account === id)
  const [day, setDay] = useState(data.today)
  const [cash, setCash] = useState(last || Number(account.cash) > 0 ? String(account.cash) : "")
  const [availableCash, setAvailableCash] = useState(
    check.status === "confirmed" && last?.day === data.today ? last.available_cash || "" : "",
  )
  const [values, setValues] = useState<Balance[]>(() =>
    routes.map((r) => {
      const held = data.portfolio.positions.find((p) => p.symbol === r.symbol && p.account === id)
      const old = last?.positions.find((p) => p.symbol === r.symbol)
      const valid = check.status === "confirmed" && last?.day === data.today
      return {
        symbol: r.symbol,
        quantity: held?.quantity ?? (old ? "0" : ""),
        available: valid ? old?.available || "" : "",
        price: valid ? (old?.price ?? "") : "",
        quote_id: valid ? old?.quote_id : null,
        ask: valid ? (old?.ask ?? "") : "",
        cost: "",
      }
    }),
  )
  const [cashOnly, setCashOnly] = useState(false)
  const [pasted, setPasted] = useState("")
  const [show, setShow] = useState(false)
  const [preview, setPreview] = useState<Change[]>([])
  const [token, setToken] = useState("")
  const [source, setSource] = useState("manual")
  const [warnings, setWarnings] = useState<string[]>([])
  const [reading, setReading] = useState(false)
  const blank =
    !bank &&
    !last &&
    values.length > 0 &&
    source === "manual" &&
    !data.portfolio.positions.some((p) => p.account === id) &&
    values.every((v) => !v.quantity && !v.available && !v.cost && !v.price)
  function markEmpty(checked: boolean) {
    setCashOnly(checked)
    setPreview([])
    setToken("")
    const amount = checked ? "0" : ""
    setValues(values.map((v) => ({ ...v, quantity: amount, available: amount })))
  }
  function update(symbol: string, field: keyof Balance, value: string) {
    setValues((current) =>
      current.map((v) =>
        v.symbol === symbol ? { ...v, [field]: value, quote_id: field === "price" ? null : v.quote_id } : v,
      ),
    )
  }
  function importDraft(file?: File) {
    setReading(true)
    setPreview([])
    void run(async () => {
      const input = file
        ? /\.(csv|txt|tsv)$/i.test(file.name)
          ? { text: await tableFile(file) }
          : { image: await picture(file) }
        : { text: pasted }
      const result = await api<Draft>("statement/parse", {
        strategy_id: data.strategy.id,
        account: id,
        ...input,
      })
      if (!bank) {
        setCash(result.cash ?? "")
        setAvailableCash(result.available_cash ?? "")
      }
      setCashOnly(false)
      setValues(
        values.map((v) => ({
          symbol: v.symbol,
          quantity: "",
          available: "",
          price: "",
          ask: "",
          cost: "",
          ...result.positions[v.symbol],
        })),
      )
      if (result.source === "xtquant") setDay(data.today)
      setSource(result.source)
      setPasted("")
      setShow(false)
      setWarnings([
        "已识别 " + Object.keys(result.positions).length + " 项持仓，请逐项对照原文。",
        ...result.warnings,
      ])
    }).finally(() => setReading(false))
  }
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void run(async () => {
      const positions = values.map((v) => ({
        ...v,
        cost: v.cost || null,
        ask: v.ask || null,
        price: v.price || null,
      }))
      const reply = await api<Reply>("statement", {
        strategy_id: data.strategy.id,
        account: id,
        cash,
        available_cash: availableCash,
        day,
        positions,
        confirm: preview.length ? token : null,
        source,
      })
      if (!reply.saved) {
        setToken(reply.token)
        setPreview(reply.changes)
        return
      }
      close()
      notify(account.name + " · 已核对")
      await refresh()
    })
  }
  const owners = data.strategies.filter(
    (s) =>
      !s.archived && (s.enabled || s.id === data.strategy.id) && s.channels.some((ch) => ch.account === id),
  )
  return (
    <Modal
      title={"核对" + account.name}
      subtitle={
        last
          ? "上次核对 " + last.day + " · " + account.currency
          : "首次核对将建立期初余额 · " + account.currency
      }
      wide
    >
      {routes.length === 0 && check.provider !== "other" ? (
        <div className="stack">
          <Hint>请先为该账户绑定 ETF 代码或黄金产品，再核对对应持仓。</Hint>
          <Button tone="solid" onClick={() => open({ name: "plan" })}>
            配置计划
            <ArrowRight />
          </Button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={submit}
          onChange={() => {
            if (preview.length) setPreview([])
            if (error) setError("")
          }}
        >
          {owners.length > 1 && (
            <Hint>
              此账户共用一份核对记录。请填账户总额，各计划将按配置分别使用可用现金。
              {owners
                .map((s) => s.name + " " + number(s.channels.find((ch) => ch.account === id)?.cash_pct) + "%")
                .join(" · ")}
            </Hint>
          )}
          <div className="reconcile-tools">
            <div className="row wrapline">
              <Button tone={show ? "soft" : ""} onClick={() => setShow(!show)}>
                <ClipboardPaste />
                粘贴持仓
              </Button>
              <label className="button file-button">
                <ClipboardPaste />
                读持仓表
                <input
                  aria-label="选择持仓表"
                  type="file"
                  accept=".txt,.csv,.tsv"
                  disabled={busy}
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) importDraft(f)
                    e.target.value = ""
                  }}
                />
              </label>
              {data.status.vision && (
                <label className="button file-button">
                  <FileImage />
                  识别截图
                  <input
                    aria-label="选择持仓截图"
                    type="file"
                    accept="image/png,image/jpeg"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) importDraft(f)
                      e.target.value = ""
                    }}
                  />
                </label>
              )}
            </div>
            <span className="small">仅在本机解析，原文和图片不入库</span>
          </div>
          {show && (
            <div className="stack tight panel-surface">
              <Field label="仅粘贴持仓部分，切勿包含密码或验证码">
                <textarea
                  aria-label="粘贴持仓表"
                  rows={5}
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder={
                    bank
                      ? "兴业银行\n持有克数 …\n可赎回克数 …\n赎回价 …\n申购价 …"
                      : "资金余额 …\n可用资金 …\n证券代码　持仓数量　可卖数量　最新价\n可直接粘贴带表头的持仓表"
                  }
                />
              </Field>
              <Button tone="soft" disabled={!pasted || busy} onClick={() => importDraft()}>
                <ScanText />
                识别并填入
              </Button>
            </div>
          )}
          {reading && (
            <p role="status" className="row">
              <LoaderCircle className="spin" />
              正在本机识别，请稍候…
            </p>
          )}
          {!!warnings.length && (
            <Hint kind="warn">
              {warnings.map((v) => (
                <div key={v}>{v}</div>
              ))}
            </Hint>
          )}
          <fieldset disabled={busy} className="stack">
            <div className="form-grid three">
              <Field label="持仓日期">
                <input
                  type="date"
                  required
                  value={day}
                  max={data.today}
                  onChange={(e) => {
                    setDay(e.target.value)
                    if (cashOnly) markEmpty(false)
                    else setValues(values.map((v) => ({ ...v, price: "", ask: "", quote_id: null })))
                  }}
                />
              </Field>
              <Field label={bank ? "黄金账户现金" : "账户现金余额"}>
                <input
                  required
                  min="0"
                  step=".01"
                  type="number"
                  inputMode="decimal"
                  value={cash}
                  onChange={(e) => setCash(e.target.value)}
                  placeholder="请输入"
                />
              </Field>
              <Field label="纳入的可用现金">
                <input
                  required
                  min="0"
                  step=".01"
                  max={cash || undefined}
                  type="number"
                  inputMode="decimal"
                  value={availableCash}
                  onChange={(e) => setAvailableCash(e.target.value)}
                  placeholder="请输入"
                />
              </Field>
            </div>
            <div className="row spread wrapline">
              <small>
                {bank
                  ? "仅填为黄金单独保留的现金，避免重复计算证券账户或银行卡余额。"
                  : "预留金与冻结金额请从可用现金中扣除。"}
              </small>
              <Button
                tone="link"
                onClick={() => {
                  setPreview([])
                  setAvailableCash(cash)
                }}
                disabled={!cash}
              >
                现金全部可用
              </Button>
            </div>
            {(blank || cashOnly) && (
              <div className="cash-only">
                <label className="check">
                  <input type="checkbox" checked={cashOnly} onChange={(e) => markEmpty(e.target.checked)} />
                  所列 {values.length} 只标的均为空仓
                </label>
                <p>
                  {cashOnly
                    ? "确认核对后，以下标的的持有和可卖份额都按 0 记录。"
                    : "仅持有现金时可勾选，已有持仓请逐项填写。"}
                </p>
                {cashOnly && <small>{values.map((v) => v.symbol).join(" · ")}</small>}
              </div>
            )}
            {!cashOnly &&
              values.map((v) => {
                const route = routes.find((r) => r.symbol === v.symbol)!
                const quote = data.quotes[v.symbol]
                const unit = bank ? "克" : "份"
                const held = data.portfolio.positions.find((p) => p.symbol === v.symbol && p.account === id)
                const newQuantity =
                  Number(v.quantity) > 0 && Number(v.quantity) !== Number(held?.quantity ?? 0)
                const owner = owners.find((s) =>
                  s.routes.some((r) => r.symbol === route.symbol && r.account === id),
                )
                const label =
                  (owners.length > 1 && owner ? owner.name + " · " : "") +
                  (owner?.targets.find((t) => t.key === route.bucket)?.label ??
                    data.assets.find((a) => a.symbol === v.symbol)?.name ??
                    v.symbol)
                const control = (field: keyof Balance, text: string, optional = false, hold = false) => {
                  const min = hold ? 0 : 0.00000001
                  return (
                    <Field label={text}>
                      <input
                        type="number"
                        aria-label={label + " " + text}
                        inputMode="decimal"
                        required={!optional}
                        min={min}
                        step={hold && /\.(SH|SZ|HK)$/.test(v.symbol) ? 1 : 0.00000001}
                        max={field === "available" ? v.quantity || undefined : undefined}
                        value={v[field] ?? ""}
                        placeholder={optional ? "可选" : "请输入"}
                        onChange={(e) => update(v.symbol, field, e.target.value)}
                      />
                    </Field>
                  )
                }
                return (
                  <div key={v.symbol} className="holding-edit stack tight">
                    <div className="row spread wrapline">
                      <h3>
                        {label} <span className="small">{v.symbol}</span>
                      </h3>
                      <Button
                        tone="link"
                        onClick={() => {
                          setPreview([])
                          update(v.symbol, "available", v.quantity)
                        }}
                        disabled={!v.quantity}
                      >
                        {bank ? "全部可赎回" : "全部可卖"}
                      </Button>
                    </div>
                    <div className="form-grid four">
                      {control("quantity", "持有 (" + unit + ")", false, true)}
                      {control("available", bank ? "可赎回 (克)" : "可卖 (份)", false, true)}
                      {control("price", bank ? "我卖出 (元/克)" : "市价", !bank && !newQuantity)}
                      {bank ? control("ask", "我买入 (元/克)", true) : control("cost", "期初单位成本", true)}
                    </div>
                    {bank ? (
                      <div className="row spread wrapline">
                        <small>按赎回价估值。缺少买入价时不列黄金买入数量。</small>
                        {control("cost", "期初成本 (元/克)", true)}
                      </div>
                    ) : (
                      quote && (
                        <div className="row wrapline spread">
                          <small>
                            最近报价 {number(quote.price)} · {quote.day} · {quote.source}
                          </small>
                          {quote.id &&
                            quote.day === day &&
                            (v.quote_id === quote.id ? (
                              <small className="valid">沿用同日报价</small>
                            ) : (
                              <Button
                                tone="link"
                                onClick={() => {
                                  setPreview([])
                                  setValues((current) =>
                                    current.map((x) =>
                                      x.symbol === v.symbol
                                        ? { ...x, price: quote.price, quote_id: quote.id }
                                        : x,
                                    ),
                                  )
                                }}
                              >
                                使用同日报价
                              </Button>
                            ))}
                        </div>
                      )
                    )}
                  </div>
                )
              })}
            {!cashOnly && (
              <p className="small">
                空仓请明确填 0。单位成本只在建立期初持仓或更正数量时使用。核对后如有新成交，请先记账再核对。
              </p>
            )}
          </fieldset>
          {preview.length > 0 && (
            <div className="stack tight" role="alert">
              <Hint kind="warn">
                以下数据与账面不同。优先补录真实流水。选择按对账单更正后，系统会保留更正记录，并暂停无法还原的累计收益。
              </Hint>
              <div className="mini-table">
                {preview.map((p) => (
                  <div key={p.symbol || "cash"}>
                    <strong>{p.symbol || "现金"}</strong>
                    <span>账面 {number(p.old)}</span>
                    <span>核对值 {number(p.new)}</span>
                  </div>
                ))}
              </div>
              <Button onClick={() => open({ name: "entry", account: id })}>先补录实际流水</Button>
            </div>
          )}
          <ErrorLine error={error} />
          <div className="modal-footer">
            <Button tone="quiet" onClick={close}>
              取消
            </Button>
            <Button type="submit" tone={preview.length ? "danger" : "solid"} busy={busy}>
              <Check />
              {preview.length ? "按对账单更正" : "确认核对"}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  )
}
