import { useState } from "react"
import { form, number } from "../core/format"
import { api } from "../core/http"
import type { LedgerDialog } from "../app/panels"
import { golden, kinds } from "../data"
import { Amount, Button, Field, Hint, Modal, Submit, useAction, useDesk } from "../ui"
import { AssetFields, assetPayload } from "./Assets"

export function EntryForm({
  order,
  link,
  account,
  symbol,
  initialKind,
}: Extract<LedgerDialog, { name: "entry" }>) {
  const { data, open, refresh, close, notify } = useDesk()
  const { busy, error, run } = useAction()
  const accounts = data.portfolio.accounts
  const [kind, setKind] = useState<string>(
    order?.side ?? initialKind ?? (!data.portfolio.count ? "open" : "buy"),
  )
  const [acc, setAcc] = useState(order?.account || account || accounts[0]?.id)
  const [dest, setDest] = useState<number | null>(null)
  const [ref] = useState(() => crypto.randomUUID())
  const current = accounts.find((a) => a.id === acc)!
  const transfer = kind === "transfer"
  const gross = ["buy", "sell", "open"].includes(kind)
  const qty = gross || kind === "split"
  const asset = qty || kind === "dividend"
  const fee = ["buy", "sell", "transfer", "dividend", "interest"].includes(kind)
  const [key, setKey] = useState(order?.symbol || symbol || "")
  const choices = data.assets.filter((a) => a.currency === current?.currency)
  const [inline, setInline] = useState(!key && !choices.length)
  const foreign = dest && accounts.find((a) => a.id === dest)?.currency !== current.currency
  function submit(e: React.FormEvent<HTMLFormElement>) {
    const f = form(e)
    void run(async () => {
      const body: Record<string, unknown> = {
        account: acc,
        link,
        kind,
        day: f.day,
        note: f.note,
        ref: f.ref.trim() || ref,
      }
      if (asset) {
        if (inline) {
          const added = assetPayload(f)
          body.asset = added
          body.symbol = added.symbol
        } else body.symbol = key
      }
      if (transfer) body.destination = dest
      for (const k of ["fee", "quantity", "price", "cost", "amount", "received"]) if (f[k]) body[k] = f[k]
      const result = await api<{ added: boolean }>("entries", body)
      close()
      notify(result.added ? "已记录 " + kinds[kind] : "相同流水已记账，未重复添加")
      await refresh()
    })
  }
  return (
    <Modal title={order ? "记录实际成交" : "记一笔"} subtitle="只记入本机账本，不连接或操作实盘账户" wide>
      <form className="stack" onSubmit={submit}>
        {order && (
          <Hint>
            {link?.month} 清单参考 {order.symbol} · {number(order.quantity)} {order.unit} ×{" "}
            {number(order.price)} {order.currency}
            。请根据实际成交回报填写下方数据。已通过流水或对账更正计入的成交请勿重复记录。
          </Hint>
        )}
        <div className="form-grid three">
          <Field label="流水类型">
            <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}>
              {Object.entries(kinds)
                .filter(([k]) => k !== "balance" && k !== "holding")
                .map(([k, v]) => (
                  <option value={k} key={k}>
                    {v}
                  </option>
                ))}
            </select>
          </Field>
          <Field label="发生日期">
            <input type="date" name="day" max={data.today} defaultValue={data.today} required />
          </Field>
          <Field label={transfer ? "转出账户" : "账户"}>
            <select
              required
              value={acc}
              onChange={(e) => {
                const next = Number(e.target.value)
                setAcc(next)
                setKey("")
                setDest(null)
                setInline(
                  !data.assets.some((a) => a.currency === accounts.find((x) => x.id === next)?.currency),
                )
              }}
            >
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.currency}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {kind === "deposit" && initialKind === "deposit" && (
          <Hint>按入金记录期初现金，不含持仓市值。已有证券请另记为「期初持仓」。</Hint>
        )}
        {kind === "open" && (
          <Hint>以该日期的估值建立已有持仓，单位成本未知可留空。请勿重复记录为买入或现金入金。</Hint>
        )}
        {kind === "split" && (
          <Hint>仅用于份额拆分或合并，填写调整后的总份额并补录同日净值。保留总成本。</Hint>
        )}
        {asset && (
          <div className="panel-surface stack tight">
            <div className="row spread">
              <h3>关联标的</h3>
              {choices.length > 0 && (
                <Button tone="link" onClick={() => setInline(!inline)}>
                  {inline ? "选已有标的" : "创建新标的"}
                </Button>
              )}
            </div>
            {inline ? (
              <AssetFields currency={current.currency} />
            ) : (
              <select aria-label="关联标的" required value={key} onChange={(e) => setKey(e.target.value)}>
                <option value="">请选择</option>
                {choices.map((a) => (
                  <option key={a.symbol} value={a.symbol}>
                    {a.name} · {a.symbol}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}
        <div className="form-grid three" key={kind}>
          {transfer && (
            <Field label="转入账户">
              <select value={dest ?? ""} required onChange={(e) => setDest(Number(e.target.value))}>
                <option value="">选择账户</option>
                {accounts
                  .filter((a) => a.id !== acc)
                  .map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} · {a.currency}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          {qty ? (
            <Amount
              name="quantity"
              label={kind === "split" ? "调整后总份额" : key === golden ? "克数" : "数量"}
              positive
              precision={8}
            />
          ) : (
            <Amount label={"金额 (" + current.currency + ")"} name="amount" positive />
          )}
          {gross && (
            <Amount
              name="price"
              label={kind === "open" ? "期初估值单价" : "实际成交单价"}
              positive
              precision={8}
            />
          )}
          {kind === "open" && (
            <Amount name="cost" label="单位成本（可选）" required={false} precision={8} placeholder="未知" />
          )}
          {transfer && !!foreign && <Amount label="实际到账金额" name="received" positive />}
          {fee && <Amount label="费用合计" name="fee" value={order ? undefined : 0} />}
        </div>
        <div className="form-grid">
          <Field label="流水号（可选）" hint="相同账户使用同一流水号可防重复录入">
            <input name="ref" placeholder="留空自动生成" maxLength={128} />
          </Field>
          <Field label="备注（可选）">
            <input name="note" maxLength={500} placeholder="记录原因或来源" />
          </Field>
        </div>
        <Submit
          busy={busy}
          error={error}
          extra={
            transfer && accounts.length < 2 ? (
              <Button onClick={() => open({ name: "newAccount" })}>新建账户</Button>
            ) : null
          }
        >
          确认记账
        </Submit>
      </form>
    </Modal>
  )
}
