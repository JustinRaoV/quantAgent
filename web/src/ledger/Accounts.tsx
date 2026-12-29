import { Pencil } from "lucide-react"
import { useState } from "react"
import { form, money, number } from "../core/format"
import { currencies, providers } from "../data"
import { Amount, Button, Field, Hint, IconButton, Modal, Submit, useAction, useDesk } from "../ui"

export function Accounts() {
  const { data, open } = useDesk()
  return (
    <div className="list">
      {data.portfolio.accounts.map((a) => {
        const check = data.checks[a.id]
        const provider = check?.provider ?? a.provider
        return (
          <article key={a.id} className="list-row account-row">
            <div className="grow">
              <strong>{a.name}</strong>
              <small>
                {a.currency} · {provider ? providers[provider] : "仅记账"}
                {check?.statement ? " · 上次核对 " + check.statement.day : ""}
              </small>
            </div>
            <div>
              <small>账面现金</small>
              {money(a.cash, a.currency)}
            </div>
            <div>
              <small>账户估值</small>
              {money(a.value)}
            </div>
            <div className="actions">
              {provider && provider !== "other" && (
                <Button tone="link" onClick={() => open({ name: "login", account: a.id })}>
                  登录
                </Button>
              )}
              {check && (
                <Button tone="link" onClick={() => open({ name: "statement", account: a.id })}>
                  核对
                </Button>
              )}
              {a.currency !== "CNY" && (
                <Button tone="link" onClick={() => open({ name: "quote", symbol: "FX." + a.currency })}>
                  汇率 {number(a.fx)}
                </Button>
              )}
              <IconButton title={"重命名" + a.name} onClick={() => open({ name: "rename", account: a.id })}>
                <Pencil />
              </IconButton>
            </div>
          </article>
        )
      })}
    </div>
  )
}

export function AccountForm({
  id,
  attach = false,
  inPlan,
}: {
  id?: number
  attach?: boolean
  inPlan?: "mixed" | "securities"
}) {
  const { data } = useDesk()
  const { busy, error, save } = useAction()
  const existing = data.portfolio.accounts.find((a) => a.id === id)
  const [provider, setProvider] = useState(attach || inPlan ? "ths" : "")
  const canAttach = !inPlan && !!data.strategies.length && !data.strategy.archived
  const [included, setIncluded] = useState(attach && canAttach)
  return (
    <Modal
      title={existing ? "重命名账户" : "添加账户"}
      subtitle={existing ? "不改变历史流水和账户币种" : "可添加多家券商，每个币种单独建账"}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          const { name, currency, day, balance } = form(e)
          if (existing) void save("accounts/" + id, { name }, "账户已重命名", "PUT")
          else
            void save(
              "accounts",
              {
                name,
                currency,
                day: day || data.today,
                balance: balance || 0,
                provider: provider || null,
                attach: canAttach && included,
                strategy_id: data.strategy.id,
              },
              inPlan ? "已添加账户，请勾选要参与计划的账户" : "已添加账户",
            )
        }}
      >
        <Field label="账户名称">
          <input
            name="name"
            defaultValue={existing?.name}
            required
            maxLength={60}
            placeholder="填写券商或账户别名，不要填写账号"
          />
        </Field>
        {!existing && (
          <>
            <div className="form-grid">
              <Field label="账户渠道">
                <select value={provider} onChange={(e) => setProvider(e.target.value)}>
                  <option value="ths">同花顺 · 其他券商</option>
                  <option value="guojin">国金证券</option>
                  {inPlan !== "securities" && <option value="cib">京东黄金 · 兴业银行</option>}
                  <option value="cinda">信达证券 · 同花顺</option>
                  <option value="other">其他渠道 · 手动核对</option>
                  {!inPlan && <option value="">仅用于记账</option>}
                </select>
              </Field>
              <Field label="账户币种">
                <select key={provider === "cib" ? "gold" : "normal"} name="currency">
                  {(provider === "cib" ? ["CNY"] : currencies).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
            </div>
            {provider && (
              <>
                {canAttach && (
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={included}
                      onChange={(e) => setIncluded(e.target.checked)}
                    />
                    加入当前计划「{data.strategy.name}」
                  </label>
                )}
                <Hint>
                  {inPlan
                    ? "账户单独保存，取消计划时仍会保留。返回后可勾选参与计划的账户。"
                    : included
                      ? "创建后在「配置计划」中绑定标的，按实际余额核对。已登记的现金请勿重复入金。"
                      : "只在本机记账，未连接实盘。添加后可在月度计划中选择这个账户。"}
                </Hint>
              </>
            )}
            {!inPlan && provider !== "cib" && (
              <div className="form-grid">
                <Amount name="balance" label="期初现金" value="0" />
                <Field label="期初日期">
                  <input type="date" name="day" defaultValue={data.today} max={data.today} required />
                </Field>
              </div>
            )}
          </>
        )}
        <Submit busy={busy} error={error}>
          {existing ? "保存名称" : "创建账户"}
        </Submit>
      </form>
    </Modal>
  )
}
