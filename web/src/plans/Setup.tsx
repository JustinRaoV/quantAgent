import { useEffect, useState } from "react"
import {
  ArrowRight,
  Check,
  ChevronDown,
  ClipboardPaste,
  Copy,
  ExternalLink,
  FileImage,
  Landmark,
  LoaderCircle,
  MonitorSmartphone,
  ScanText,
} from "lucide-react"
import { api, download, err } from "../core/http"
import { number } from "../core/format"
import { type Balance } from "../data"
import { Button, ErrorLine, External, Field, Hint, Modal, useAction, useDesk } from "../ui"

import { brokerage, brokerQuestion } from "./Strategies"

type Clients = Record<string, { name: string; installed: boolean; store: string | null }>
const official = {
  cinda: "https://www.cindasc.com/osoa/views/xdyw/jjyw/rjxz/index.html",
  migration: "https://www.cindasc.com/osoa/views/a/20261027/57710.html",
  agency: "https://www.cib.com.cn/cn/personal/wealth-management/invest/internet-jcj.html",
  cib: "https://personalbank.cib.com.cn/pers/main/login.do",
  gold: "https://mobile.cib.com.cn/netbank/cn/personal/wealth-management/invest/jcj.html",
  jd: "https://passport.jd.com/new/login.aspx?ReturnUrl=https%3A%2F%2Fjr.jd.com%2F",
  jdMobile: "https://m.jr.jd.com/helppage/downApp/",
  ths: "https://quant.10jqka.com.cn/view/help/14",
}
export function Login({ id }: { id: number }) {
  const { data, open } = useDesk()
  const [list, setList] = useState<Clients | null>(null)
  const [message, setMessage] = useState("")
  const { run, busy, error, setError } = useAction()
  const provider = data.checks[id]?.provider ?? data.portfolio.accounts.find((a) => a.id === id)?.provider
  const bank = provider === "cib",
    cinda = provider === "cinda",
    guojin = provider === "guojin"
  const name = data.portfolio.accounts.find((a) => a.id === id)?.name
  const query = bank
    ? "请问京东黄金兴业银行产品是否向个人提供官方持仓、可赎回克数、双向报价、买卖和成交回报接口？是否允许第三方应用按月自动操作？请提供正式文档、授权及撤销方式、交易步长、最低金额和费用标准。"
    : brokerQuestion
  useEffect(() => {
    if (bank) return
    let live = true
    api<Clients>("clients")
      .then((x) => {
        if (live) setList(x)
      })
      .catch((e) => {
        if (live) setError(err(e))
      })
    return () => {
      live = false
    }
  }, [bank, setError])
  function launch(key: string) {
    void run(async () => {
      await api("clients/" + key, {})
      setMessage("已请求打开" + list![key].name + "。请在官方客户端完成验证，并确认账户。")
    })
  }
  const appIds = guojin ? ["guojin"] : cinda ? ["mac", "mac_direct", "ths"] : ["ths"]
  return (
    <Modal title={"登录" + name} subtitle="请在机构的官方页面或 App 内完成身份验证">
      <div className="stack">
        <Hint>
          工作台不接收密码、验证码或登录凭据。
          {bank ? "登录京东账号后，仍需在京东金融核对黄金产品和合作银行。" : "请选择资金账户对应的券商。"}
          登录后不会自动授权读取或交易。
        </Hint>
        {bank && (
          <div className="login-grid">
            <External className="button solid" href={official.jd}>
              登录京东账号
            </External>
            <External className="button" href={official.cib}>
              兴业个人网银
            </External>
          </div>
        )}
        {!bank && (
          <section className="panel-surface stack">
            <h3 className="row">
              <MonitorSmartphone />
              Mac 券商终端
            </h3>
            {list ? (
              <div className="client-list">
                {appIds.map((k) =>
                  list[k]?.installed ? (
                    <button
                      type="button"
                      key={k}
                      className="client"
                      disabled={busy}
                      onClick={() => launch(k)}
                    >
                      <ExternalLink />
                      <strong>{list[k].name}</strong>
                      <span>
                        打开 <ArrowRight />
                      </span>
                    </button>
                  ) : null,
                )}
                {!appIds.some((k) => list[k]?.installed) && (
                  <p className="small">
                    {guojin
                      ? "请通过国金官网选择适用终端。全能行 Mac 版与量化策略终端各有独立权限。"
                      : "本机未检测到相应客户端，请查看官方安装渠道。"}
                  </p>
                )}
                <div className="row wrapline">
                  {appIds
                    .filter((k) => !list[k]?.installed && list[k]?.store)
                    .map((k) => (
                      <External key={k} href={list[k].store!}>
                        {list[k].name}
                      </External>
                    ))}
                  {cinda && <External href={official.cinda}>券商软件下载</External>}
                  {guojin && <External href={brokerage.software}>国金软件下载</External>}
                </div>
              </div>
            ) : (
              !error && <LoaderCircle className="spin" />
            )}
            {message && (
              <div role="status" className="small">
                {message}
              </div>
            )}
          </section>
        )}
        <div className="stack tight">
          <h3 className="row">
            <Landmark />
            核对账户
          </h3>
          <p>
            {bank
              ? "京东金融 → 黄金 → 我的持仓，核对产品页的兴业银行、持有克数、可赎回克数和双向价格。兴业网银的积存金可能与京东渠道不同，请按实际合同确认。"
              : guojin
                ? "在国金证券官方终端登录并核对持仓和可用资金。在 App 权限开通处核实 PTrade 或标准 QMT 的模拟与实盘权限。"
                : "同花顺 → 交易 → 选择" +
                  name +
                  " → 使用资金账户登录。核对持仓和可用资金。客户端支持的券商以其当前列表为准。"}
          </p>
          <div className="row wrapline">
            {bank ? (
              <>
                <External href={official.gold}>兴业积存金说明</External>
                <External href={official.jdMobile}>京东金融官方渠道</External>
              </>
            ) : guojin ? (
              <External href={brokerage.customer}>国金客服 95310</External>
            ) : (
              <External href={official.ths}>同花顺实盘说明</External>
            )}
          </div>
        </div>
        <details>
          <summary>
            自动读取与实盘权限 <ChevronDown />
          </summary>
          <div className="stack tight">
            {cinda && (
              <p>
                原信达客户分批迁移，实际开户主体与权限请在 App 内确认。
                <External href={official.migration}>客户迁移公告与统一客服 95532</External>
              </p>
            )}
            {bank && (
              <p>
                兴业披露的接口面向合作平台，个人接入权限尚未核实。
                <External href={official.agency}>银行代销名单与京东客服 95118</External>
              </p>
            )}
            {!bank && (
              <Button tone="link" onClick={() => open({ name: "brokers" })}>
                查看 10 万元券商与场内品种核查
              </Button>
            )}
            {!bank && !guojin && (
              <div className="stack tight">
                <p>
                  已由券商开通 Windows MiniQMT
                  的普通证券账户，可在已登录的终端电脑上只读导出当日持仓表。此工具不能用于普通同花顺登录。尚未经你的实盘账户验证。
                </p>
                <small>
                  使用券商授权的 Python 环境，运行 python qmt_statement.py "终端的 userdata_mini
                  目录"。选择账户后输入别名“{name}
                  ”。回到核对持仓，选择“读持仓表”。文件含私人持仓，请妥善保管。
                </small>
                <Button
                  tone="soft"
                  onClick={() => void run(() => download("qmt-statement", "qmt_statement.py"))}
                >
                  下载 MiniQMT 只读导出脚本
                </Button>
              </div>
            )}
            <p>尚未核实此账户支持第三方自动交易。可向机构核实以下问题。</p>
            <p className="small selectable">{query}</p>
            <Button
              tone="quiet"
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(query)
                  setMessage("已复制权限咨询内容。")
                })
              }
            >
              <Copy />
              复制咨询内容
            </Button>
          </div>
        </details>
        <ErrorLine error={error} />
        {data.checks[id] ? (
          <Button tone="solid" onClick={() => open({ name: "statement", account: id })}>
            去核对持仓
            <ArrowRight />
          </Button>
        ) : (
          <Button tone="solid" onClick={() => open({ name: "templates" })}>
            新建计划
            <ArrowRight />
          </Button>
        )}
      </div>
    </Modal>
  )
}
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
  const [pasted, setPasted] = useState("")
  const [show, setShow] = useState(false)
  const [preview, setPreview] = useState<Change[]>([])
  const [token, setToken] = useState("")
  const [source, setSource] = useState("manual")
  const [warnings, setWarnings] = useState<string[]>([])
  const [reading, setReading] = useState(false)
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
                    setValues(values.map((v) => ({ ...v, price: "", ask: "", quote_id: null })))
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
            {values.map((v) => {
              const route = routes.find((r) => r.symbol === v.symbol)!
              const quote = data.quotes[v.symbol]
              const unit = bank ? "克" : "份"
              const held = data.portfolio.positions.find((p) => p.symbol === v.symbol && p.account === id)
              const newQuantity = Number(v.quantity) > 0 && Number(v.quantity) !== Number(held?.quantity ?? 0)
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
            <p className="small">
              空仓请明确填 0。单位成本只在建立期初持仓或更正数量时使用。核对后如有新成交，请先记账再核对。
            </p>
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
