import { useRef, useState } from "react"
import { Plus, Trash2 } from "lucide-react"
import { api } from "../core/http"
import { form, fmt } from "../core/format"
import {
  fullSymbol,
  golden,
  type BucketKey,
  type Config,
  type RuleMode,
  type Target,
  rules,
  type Provider,
  type Route,
} from "../data"
import { Amount, Button, Context, Field, Hint, IconButton, Modal, Submit, useAction, useDesk } from "../ui"

import { AccountForm } from "../ledger/Accounts"
import { examples, matchesSample } from "./Strategies"

import { InstrumentRow, type EditRow } from "./InstrumentRow"
import { distribute } from "../lab/model"

export function Strategy({ draft }: { draft?: Config }) {
  const desk = useDesk()
  const { data, close, refresh, notify, switchStrategy } = desk
  const [addingAccount, setAddingAccount] = useState(false)
  const { busy, error, run } = useAction()

  const accounts = data.portfolio.accounts
  const [original] = useState(draft ?? data.strategy)
  const [targets, setTargets] = useState(original.targets)
  const [mode, setMode] = useState<RuleMode>(original.mode)
  const [scope, setScope] = useState(original.band_scope ?? "all")
  const [enabled, setEnabled] = useState(original.enabled)
  const [online, setOnline] = useState(original.update_quotes)
  const sum = targets.reduce((sum, t) => sum + Math.round(Number(t.weight) * 100), 0)
  const deposit = (key: string) => targets.find((t) => t.key === key)?.kind === "deposit"
  const [included, setIncluded] = useState(original.channels)
  const accountOptions = (gold: boolean) =>
    accounts.filter((a) => included.some((ch) => ch.account === a.id && (ch.provider === "cib") === gold))
  const newRow = (bucket: BucketKey): EditRow => ({
    bucket,
    account: accountOptions(deposit(bucket))[0]?.id ?? 0,
    lot: null,
    fee_bps: 0,
    min_fee: 0,
    min_buy: 0,
    symbol: deposit(bucket) ? golden : "",
    name: "",
    uid: crypto.randomUUID(),
  })
  const [rows, setRows] = useState<EditRow[]>(() =>
    original.targets.flatMap((b) => {
      const routes = original.routes.filter((r) => r.bucket === b.key)
      return routes.length
        ? routes.map((r) => ({
            ...r,
            name: data.assets.find((a) => a.symbol === r.symbol)?.name || "",
            uid: crypto.randomUUID(),
          }))
        : [newRow(b.key)]
    }),
  )
  const update = (r: EditRow, values: Partial<EditRow>) =>
    setRows((prev) => prev.map((x) => (x.uid === r.uid ? { ...x, ...values } : x)))
  const accountBox = useRef<HTMLDivElement>(null)
  const missingAccount = rows.find(
    (row) =>
      !!row.symbol.trim() &&
      !deposit(row.bucket) &&
      (!row.account || (draft && !included.some((ch) => ch.account === row.account))),
  )
  const addBeforeSaving = !!missingAccount && !accounts.some((a) => a.provider !== "cib")
  const chooseBeforeSaving = !!missingAccount && !accountOptions(false).length
  function submit(e: React.FormEvent<HTMLFormElement>) {
    const f = form(e)
    if (addBeforeSaving) return setAddingAccount(true)
    if (chooseBeforeSaving) {
      accountBox.current?.scrollIntoView({ block: "center" })
      accountBox.current
        ?.querySelector<HTMLInputElement>('input[type="checkbox"]')
        ?.focus({ preventScroll: true })
      return
    }
    void run(async () => {
      if (sum !== 10000) throw new Error("请把各项目标权重合计调整为 100%")
      if (new Set(targets.map((t) => t.label.trim())).size !== targets.length)
        throw new Error("配置项名称不能重复")
      const instruments = new Map<string, object>()
      const routes: Route[] = []
      for (const row of rows) {
        const { bucket, account, min_fee, min_buy, fee_bps } = row
        const symbol = fullSymbol(row.symbol)
        if (!symbol) continue
        const excluded = account && !included.some((a) => a.account === account)
        if (excluded && draft) throw new Error("请为 " + symbol + " 重新选择账户，或清空代码后再保存")
        if (excluded || (!account && deposit(bucket) && !accountOptions(true).length)) continue
        const owner = accounts.find((a) => a.id === account)
        if (!owner || !included.some((a) => a.account === account))
          throw new Error("请为 " + symbol + " 选择参与账户")
        const gold = deposit(bucket)
        if (!gold && /^\d{6}$/.test(symbol)) throw new Error("请为 " + symbol + " 指定市场后缀")
        if (!gold && /\.(SH|SZ)$/.test(symbol) && !/^\d{6}\.(SH|SZ)$/.test(symbol))
          throw new Error("沪深代码应为六位数字加市场后缀")
        if (!data.assets.some((x) => x.symbol === symbol) && !instruments.has(symbol)) {
          instruments.set(symbol, {
            symbol,
            name: row.name.trim() || targets.find((b) => b.key === bucket)!.label,
            category: gold ? "gold" : "etf",
            currency: owner.currency,
          })
        }
        routes.push({
          bucket,
          account,
          symbol,
          lot: /\.(SH|SZ)$/.test(symbol) ? 100 : row.lot || null,
          min_fee: min_fee || 0,
          min_buy: min_buy || 0,
          fee_bps: fee_bps || 0,
        })
      }
      const config: Config = {
        ...original,
        name: f.name,
        targets,
        mode,
        band_pct: f.band_pct || original.band_pct,
        band_scope: mode === "band" && scope === "asset" ? "asset" : undefined,
        enabled,
        update_quotes: online,
        capital: f.capital,
        day_of_month: Number(f.day_of_month),
        channels: included,
        routes,
      }
      const result = await api<{ id: string }>(
        draft ? "strategies" : "strategy",
        { ...config, instruments: [...instruments.values()] },
        draft ? "POST" : "PUT",
      )
      close()
      notify(draft ? "计划已保存，自动生成保持暂停" : "已更新计划")
      if (draft) await switchStrategy(result.id)
      else await refresh()
    })
  }
  function toggle(id: number, provider: Provider) {
    if (included.some((c) => c.account === id)) {
      setIncluded(included.filter((c) => c.account !== id))
      // Unbound draft rows may follow a broker change. Never silently move an existing position.
      setRows((prev) => prev.map((r) => (r.account === id && !r.symbol ? { ...r, account: 0 } : r)))
    } else {
      setIncluded([...included, { account: id, provider, cash_pct: 100 }])
      setRows((prev) =>
        prev.map((r) =>
          !r.account && deposit(r.bucket) === (provider === "cib") ? { ...r, account: id } : r,
        ),
      )
    }
  }
  function changeTarget(key: string, patch: Partial<Target>) {
    setTargets((items) => items.map((t) => (t.key === key ? { ...t, ...patch } : t)))
  }
  function removeTarget(key: string) {
    if (deposit(key)) setIncluded(included.filter((c) => c.provider !== "cib"))
    setTargets(targets.filter((t) => t.key !== key))
    setRows(rows.filter((r) => r.bucket !== key))
  }
  function addTarget() {
    const key = "t" + crypto.randomUUID().replaceAll("-", "").slice(0, 12)
    setTargets([...targets, { key, weight: "", label: "", kind: "etf" }])
    setRows([...rows, newRow(key)])
  }
  function equalize() {
    setTargets(distribute(targets))
  }
  function changeGold(t: Target) {
    const next = t.kind === "deposit" ? "etf" : "deposit"
    const bank = accounts.find((a) => a.provider === "cib")
    changeTarget(t.key, { kind: next, label: next === "etf" ? "黄金 ETF" : "京东黄金" })
    if (next === "etf") setIncluded(included.filter((ch) => ch.provider !== "cib"))
    else if (bank && !included.some((ch) => ch.account === bank.id))
      setIncluded([...included, { provider: "cib", account: bank.id, cash_pct: 100 }])
    setRows([
      ...rows.filter((r) => r.bucket !== t.key),
      {
        ...newRow(t.key),
        account: next === "etf" ? (accountOptions(false)[0]?.id ?? 0) : (bank?.id ?? 0),
        symbol: next === "etf" ? "" : golden,
      },
    ])
  }
  function matchFees(r: EditRow): (() => void) | undefined {
    if (!r.account || !/\.(SH|SZ)$/.test(fullSymbol(r.symbol))) return
    const other = rows.filter(
      (x) => x.uid !== r.uid && x.account === r.account && /\.(SH|SZ)$/.test(fullSymbol(x.symbol)),
    )
    if (!other.length) return
    return () => {
      setRows(rows.map((x) => (other.includes(x) ? { ...x, fee_bps: r.fee_bps, min_fee: r.min_fee } : x)))
      notify("已将费用填入同账户的另外 " + other.length + " 只 ETF，保存计划后生效")
    }
  }
  const hasGold = targets.some((t) => t.kind === "deposit")
  const brokers = accounts.filter(
    (a) => a.provider && !["cib", "other"].includes(a.provider) && a.currency === "CNY",
  )
  const canAssignAll =
    draft &&
    !hasGold &&
    !original.routes.length &&
    brokers.length > 1 &&
    rows.every((r) => !r.symbol || /\.(SH|SZ)$/.test(fullSymbol(r.symbol)))
  function onlyBroker(id: number) {
    const account = brokers.find((a) => a.id === id)
    if (!account?.provider) return
    const cash_pct = included.find((c) => c.account === id)?.cash_pct ?? 100
    setIncluded([{ account: id, provider: account.provider, cash_pct }])
    setRows(rows.map((r) => ({ ...r, account: id })))
  }
  const samples = rows.filter(
    (r) =>
      !deposit(r.bucket) &&
      !r.symbol &&
      targets.some((t) => t.key === r.bucket && matchesSample(t)) &&
      rows.filter((x) => x.bucket === r.bucket).length === 1,
  )
  const editor = (
    <Modal
      title={draft ? "配置新计划" : "配置计划"}
      subtitle={
        draft
          ? "保存后先试算。配置核对无误后再启用月度清单。"
          : "更改只影响未复核的计划，已复核的月度清单保持原样。"
      }
      wide
    >
      <form className="stack strategy-form" noValidate={chooseBeforeSaving} onSubmit={submit}>
        <div className="form-grid plan-metadata">
          <Field label="计划名称">
            <input name="name" defaultValue={original.name} required maxLength={60} />
          </Field>
          <Field label="执行规则">
            <select value={mode} onChange={(e) => setMode(e.target.value as RuleMode)}>
              {Object.entries(rules).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          <Amount name="capital" label="计划规模 (¥)" value={original.capital} positive />
          <Field label="每月生成日">
            <select name="day_of_month" defaultValue={original.day_of_month}>
              {Array.from({ length: 28 }, (_, i) => (
                <option key={i} value={i + 1}>
                  每月 {i + 1} 日
                </option>
              ))}
            </select>
          </Field>
          {mode === "band" && (
            <Field label="调整范围">
              <select value={scope} onChange={(e) => setScope(e.target.value === "asset" ? "asset" : "all")}>
                <option value="all">整组调整</option>
                <option value="asset">逐项调整</option>
              </select>
            </Field>
          )}
          {mode === "band" && (
            <Field label="触发偏离（百分点）">
              <input
                type="number"
                required
                min="0.01"
                max="100"
                step="0.01"
                defaultValue={original.band_pct}
                name="band_pct"
              />
            </Field>
          )}
        </div>
        {mode === "band" && (
          <p className="small">
            {scope === "asset"
              ? "某一项达到阈值时只调整该项，未持有的资产仍可建仓。"
              : "任一项达到阈值时，全部项目都回到目标权重。"}
          </p>
        )}
        <div ref={accountBox} className="stack tight allocation-accounts">
          <div className="row spread">
            <h3>参与账户</h3>
            {!addBeforeSaving && (
              <Button tone="link" onClick={() => setAddingAccount(true)}>
                <Plus />
                添加账户
              </Button>
            )}
          </div>
          {!included.length && (
            <small className={missingAccount ? "warning-text" : ""}>
              {addBeforeSaving
                ? "请点下方「添加账户并继续」，创建后再勾选参与账户。"
                : chooseBeforeSaving
                  ? "请勾选参与账户，未绑定的 ETF 会自动填入首个所选账户。"
                  : "只保存比例时可留空。填写 ETF 代码后，请勾选对应账户。"}
            </small>
          )}
          <div className="account-select">
            {accounts
              .filter((a) => hasGold || a.provider !== "cib" || included.some((ch) => ch.account === a.id))
              .map((a) => {
                const current = included.find((ch) => ch.account === a.id)
                const used = data.strategies
                  .filter((s) => s.enabled && (!!draft || s.id !== original.id))
                  .reduce((n, s) => n + Number(s.channels.find((x) => x.account === a.id)?.cash_pct || 0), 0)
                return (
                  <div key={a.id}>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={!!current}
                        onChange={() =>
                          toggle(
                            a.id,
                            original.channels.find((c) => c.account === a.id)?.provider ??
                              a.provider ??
                              "other",
                          )
                        }
                      />
                      {a.name} ({a.currency})
                    </label>
                    {canAssignAll && brokers.some((b) => b.id === a.id) && (
                      <Button
                        tone="link"
                        aria-label={"只用此账户 " + a.name}
                        onClick={() => onlyBroker(a.id)}
                      >
                        只用此账户
                      </Button>
                    )}
                    {current && (
                      <>
                        <small>{used > 0 ? "其他启用计划占用 " + fmt(used, 2, 0) + "%" : ""}</small>
                        <label>
                          分配现金{" "}
                          <input
                            type="number"
                            aria-label={a.name + " 现金占比"}
                            value={current.cash_pct}
                            onChange={(e) =>
                              setIncluded(
                                included.map((ch) =>
                                  ch.account === a.id ? { ...ch, cash_pct: e.target.value } : ch,
                                ),
                              )
                            }
                            step="0.01"
                            min="0"
                            max="100"
                            required
                          />{" "}
                          %
                        </label>
                      </>
                    )}
                  </div>
                )
              })}
          </div>
          {included.length > 0 && (
            <small>
              按账户可用现金分配。多份计划共用账户时，同一标的仅能绑定一份启用计划，现金合计不超过 100%。
            </small>
          )}
        </div>
        <div className="stack tight">
          <div className="row spread wrapline">
            <h3>
              配置目标 <span className="count">{targets.length}</span>
            </h3>
            <div className="actions">
              {!!draft && samples.length >= 2 && (
                <Button
                  className="prefill"
                  tone="soft"
                  onClick={() =>
                    setRows(
                      rows.map((r) =>
                        samples.includes(r)
                          ? { ...r, symbol: examples[r.bucket].code, name: examples[r.bucket].name }
                          : r,
                      ),
                    )
                  }
                >
                  填入 {samples.length} 个场内示例代码
                </Button>
              )}{" "}
              <strong className={sum === 10000 ? "valid" : "warning-text"}>
                合计 {fmt(sum / 100, 2, 0)}%
              </strong>
              <Button tone="link" onClick={equalize}>
                平均分配
              </Button>
              {targets.length < 12 && (
                <Button tone="link" onClick={addTarget}>
                  <Plus />
                  增加资产
                </Button>
              )}
            </div>
          </div>

          {targets.some((t) => t.key === "treasury") && (
            <Hint kind="warn">
              美债 ETF 的沪深代码待核实。请核对跟踪指数和账户权限。留空时仅测算目标金额。
            </Hint>
          )}
        </div>
        <div className="config-rows">
          <div className="config-labels" aria-hidden="true">
            <span>目标与权重</span>
            <span>产品代码与账户</span>
          </div>
          {targets.map((b, index) => (
            <div className="config-row" key={b.key}>
              <div className="target-block">
                <div className="target-editor">
                  <span>{String(index + 1).padStart(2, "0")}</span>
                  <input
                    aria-label={"第 " + (index + 1) + " 项名称"}
                    maxLength={60}
                    value={b.label}
                    placeholder="配置项名称"
                    required
                    onChange={(e) => changeTarget(b.key, { label: e.target.value })}
                  />
                  <label>
                    <input
                      type="number"
                      value={b.weight}
                      min="0.01"
                      step="0.01"
                      max="100"
                      aria-label={"第 " + (index + 1) + " 项权重"}
                      required
                      onChange={(e) => changeTarget(b.key, { weight: e.target.value })}
                    />{" "}
                    %
                  </label>
                  {targets.length > 1 && (
                    <IconButton title={"移除配置项 " + (index + 1)} onClick={() => removeTarget(b.key)}>
                      <Trash2 />
                    </IconButton>
                  )}
                </div>
                <div className="row spread wrapline route-tools">
                  {b.key === "gold" &&
                  (b.kind === "deposit" || accounts.some((a) => a.provider === "cib")) ? (
                    <Button tone="link" onClick={() => changeGold(b)}>
                      {b.kind === "deposit" ? "改用场内黄金 ETF" : "改用京东黄金"}
                    </Button>
                  ) : (
                    <span />
                  )}
                  {b.kind !== "deposit" && (
                    <Button
                      tone="link"
                      aria-label="再加一项"
                      title="给同一目标再绑定一只 ETF 或一个账户"
                      onClick={() => setRows([...rows, newRow(b.key)])}
                    >
                      <Plus />
                      再加一项
                    </Button>
                  )}
                </div>
              </div>
              <div className="asset-routes">
                {rows
                  .filter((r) => r.bucket === b.key)
                  .map((r, _, all) => (
                    <InstrumentRow
                      key={r.uid}
                      row={r}
                      target={b}
                      options={accountOptions(b.kind === "deposit")}
                      update={(patch) => update(r, patch)}
                      remove={all.length > 1 ? () => setRows(rows.filter((t) => t.uid !== r.uid)) : undefined}
                      applyFees={matchFees(r)}
                    />
                  ))}
              </div>
            </div>
          ))}
        </div>
        <datalist id="etf-options">
          {data.assets
            .filter((a) => a.category === "etf")
            .map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.name}
              </option>
            ))}
        </datalist>
        <section className="stack tight execution-settings">
          {!draft && <h3>生成清单</h3>}
          <p className="small">
            {mode === "band"
              ? scope === "asset"
                ? "每个配置项单独检查。仅调整空仓或偏离达到阈值的项目，其余保持不变。"
                : "任一配置项偏离目标达到阈值时，整个组合按目标权重再平衡。"
              : mode === "buy_only"
                ? "只使用已分配的现金，优先补上低配差额较大的项目。不会产生卖出建议。"
                : "按目标权重测算，先卖后买。账户核对齐全后，按绑定持仓与分配现金的合计重新计算。"}
          </p>
          {!draft && (
            <div className="stack tight">
              <label className="check">
                <input
                  type="checkbox"
                  name="enabled"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                自动生成清单
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  name="update_quotes"
                  checked={online}
                  onChange={(e) => setOnline(e.target.checked)}
                />
                允许每月自动联网更新计划内 ETF 与参考汇率
              </label>
              <small>
                启用后每月到期检查。查询已绑定的 ETF 代码，不发送账户名称和余额。仅生成清单，未连接实盘交易。
              </small>
            </div>
          )}
          <Hint>
            {hasGold ? "积存金步长、起购额及费用以京东金融的兴业产品页为准。" : ""}
            沪深 ETF
            可填六位代码，其他市场须加后缀。多账户按绑定顺序分配。缺步长时仅算金额差，费用留空按零估计。
          </Hint>
        </section>
        <Submit
          error={error}
          busy={busy}
          extra={
            !error && (
              <small className="plan-check">
                {chooseBeforeSaving
                  ? "代码和比例会保留"
                  : "已绑定 " +
                    targets.filter((t) =>
                      rows.some(
                        (r) =>
                          r.bucket === t.key &&
                          r.symbol.trim() &&
                          included.some((c) => c.account === r.account),
                      ),
                    ).length +
                    " / " +
                    targets.length +
                    " 项 · 合计 " +
                    fmt(sum / 100, 2, 0) +
                    "%"}
              </small>
            )
          }
        >
          {addBeforeSaving
            ? "添加账户并继续"
            : chooseBeforeSaving
              ? "选择参与账户"
              : draft
                ? "保存为新计划"
                : "保存计划"}
        </Submit>
      </form>
    </Modal>
  )
  return (
    <>
      {editor}
      {addingAccount && (
        <Context.Provider value={{ ...desk, close: () => setAddingAccount(false) }}>
          <AccountForm inPlan={hasGold ? "mixed" : "securities"} />
        </Context.Provider>
      )}
    </>
  )
}
