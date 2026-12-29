import { QuoteUpdate } from "../QuoteUpdate"
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileUp,
  Landmark,
  Plus,
  ShieldCheck,
  Wallet,
} from "lucide-react"
import { useState } from "react"
import { money, pct } from "../core/format"
import { download } from "../core/http"
import { researchable } from "../data"
import { Button, ErrorLine, Header, Hint, useAction, useDesk } from "../ui"
import { Accounts } from "./Accounts"
import { Assets } from "./Assets"
import { Entries } from "./Entries"
import { Allocation } from "./Overview"
import { HistoryChart } from "./HistoryChart"
import { Positions } from "./Positions"

function StartLedger() {
  const { data, open } = useDesk()
  return (
    <section className="card ledger-start">
      <div>
        <span className="account-emblem">
          <Landmark />
        </span>
        <h2>从真实余额开始</h2>
        <p>核对官方账户或录入期初持仓。计划金额与回测结果均不计入账本。</p>
        <div className="actions">
          <Button onClick={() => open({ name: "newAccount" })}>添加账户</Button>
          <Button tone="soft" onClick={() => open({ name: "entry", initialKind: "open" })}>
            记录期初持仓
          </Button>
        </div>
      </div>
      <div className="start-accounts">
        {data.portfolio.accounts.map((a) => (
          <div key={a.id}>
            <span>
              <b>{a.name}</b>
              <small>
                {a.currency +
                  " · " +
                  (a.provider === "cib"
                    ? "积存金"
                    : a.provider && a.provider !== "other"
                      ? "证券账户"
                      : "本机登记")}
              </small>
            </span>
            <div className="actions">
              {a.provider && a.provider !== "other" && (
                <Button tone="link" onClick={() => open({ name: "login", account: a.id })}>
                  官方登录
                </Button>
              )}
              {data.checks[a.id] ? (
                <Button onClick={() => open({ name: "statement", account: a.id })}>核对持仓</Button>
              ) : (
                <Button
                  onClick={() =>
                    open({
                      name: "entry",
                      account: a.id,
                      initialKind: a.provider === "cib" ? "open" : "deposit",
                    })
                  }
                >
                  {a.provider === "cib" ? "录入持仓" : "录入余额"}
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export function Ledger() {
  const { data, open, market } = useDesk()
  const [tab, setTab] = useState("当前持仓")
  const [category, filter] = useState("")
  const [term, setTerm] = useState("")
  const [account, setAccount] = useState("")
  function choose(next: string) {
    filter(next)
    setAccount("")
    setTerm("")
    setTab("当前持仓")
    requestAnimationFrame(() => {
      const panel = document.getElementById("holdings-list")
      panel?.focus({ preventScroll: true })
      panel?.scrollIntoView({ block: "nearest" })
    })
  }
  const p = data.portfolio
  const has = p.count > 0
  const history = p.series.length > 1
  const stats = [
    ["账本总资产", money(has ? p.value : null)],
    ["累计盈亏", money(p.pnl)],
    history ? ["时间加权收益", pct(p.twr)] : ["净投入", money(p.net)],
    history ? ["最大回撤", pct(p.max_drawdown)] : ["账面现金", money(p.cash)],
  ]
  if (!p.accounts.length)
    return (
      <div className="ledger">
        <Header title="账户持仓" />
        <section className="qa-book-start" aria-labelledby="first-account">
          <Wallet aria-hidden="true" />
          <h2 id="first-account">从第一个账户开始</h2>
          <p>选择记账方式。只需账户别名，无需提供券商或银行的登录凭据。</p>
          <div className="book-options">
            <button
              type="button"
              aria-describedby="book-description"
              onClick={() => open({ name: "newAccount" })}
            >
              <Plus aria-hidden="true" />
              <span>
                <b>添加账户</b>
                <small aria-hidden="true" id="book-description">
                  登记现金、证券或积存金账户。可先填现金余额，再逐笔记录持仓。
                </small>
              </span>
              <ChevronRight aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-describedby="import-description"
              onClick={() => open({ name: "import" })}
            >
              <FileUp aria-hidden="true" />
              <span>
                <b>导入</b>
                <small aria-hidden="true" id="import-description">
                  按 CSV 模板整理历史流水或报价。先预览并核对新增和重复记录，再确认写入。
                </small>
              </span>
              <ChevronRight aria-hidden="true" />
            </button>
          </div>
          <div className="book-privacy">
            <ShieldCheck aria-hidden="true" />
            <small>数据保存在本机。模拟回测和调仓试算不会写入账本。</small>
            <Button tone="link" onClick={() => open({ name: "settings", section: "backup" })}>
              备份与迁移
            </Button>
          </div>
        </section>
      </div>
    )
  return (
    <div className="ledger">
      <Header title="账户持仓" meta={<span className="month-label">人民币折算</span>}>
        <Button onClick={() => open({ name: "import" })}>
          <FileUp />
          导入
        </Button>
        <Button tone="solid" onClick={() => open({ name: "entry" })}>
          <Plus />
          记一笔
        </Button>
      </Header>
      {!has && <StartLedger />}
      {has && (
        <section className="card metrics">
          {stats.map(([key, val]) => (
            <div key={key}>
              <small>
                {key}
                {key === "账本总资产" && has && Object.keys(p.gaps).length > 0 ? " · 待核实" : ""}
              </small>
              <b>{val}</b>
            </div>
          ))}
        </section>
      )}
      {has && (
        <>
          <div className="allocation-summary">
            {history && <HistoryChart series={p.series} />}
            <Allocation category={tab === "当前持仓" ? category : ""} filter={choose} />
          </div>
          {!history && (
            <small className="ledger-day">记账起点 {p.start} · 有两个日期的估值后显示收益走势与回撤。</small>
          )}
          <details className="calculation">
            <summary>
              核对收益口径与数据质量
              <ChevronDown />
            </summary>
            <div className="stack tight">
              <p>
                自 {p.start} 起，净投入 {money(p.net)}，账面现金 {money(p.cash)}，当前回撤 {pct(p.drawdown)}
                ，资金加权年化收益 {pct(p.irr)}。
              </p>
              <p>
                时间加权收益按日合并资金流，入金按日初、出金按日末处理。资金加权年化收益仅在现金流方向明确且跨度达到
                90 天时计算。仅使用有现金流、交易或估值的日期和今天。未记录的日期可能发生更大的回撤。
              </p>
              {p.estimated && (
                <Hint kind="warn">历史中含沿用成交价、期初估值或过期报价的日期，收益为估算。</Hint>
              )}
              {p.risks.map((r) => (
                <Hint key={r.key} kind="warn">
                  <strong>{r.title}</strong> · {r.body}
                </Hint>
              ))}
            </div>
          </details>
        </>
      )}
      <section className="card ledger-panel" id="holdings-list" tabIndex={-1} aria-label="账户列表与持仓">
        <div className="card-header">
          <div className="tabs">
            {["当前持仓", "全部账户", "资金流水", "标的与报价"].map((t) => (
              <button type="button" aria-pressed={tab === t} key={t} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>
          {tab === "全部账户" ? (
            <Button tone="link" onClick={() => open({ name: "newAccount" })}>
              <Plus />
              添加账户
            </Button>
          ) : tab === "标的与报价" ? (
            <Button tone="link" onClick={() => open({ name: "newAsset" })}>
              <Plus />
              添加标的
            </Button>
          ) : tab === "资金流水" ? (
            <Export />
          ) : has ? (
            <div className="row wrapline">
              {p.positions.some(researchable) && (
                <Button tone="link" onClick={() => market(undefined, undefined, "持仓")}>
                  持仓 ETF 行情
                </Button>
              )}
              <QuoteUpdate />
            </div>
          ) : (
            <Button tone="link" onClick={() => open({ name: "newAsset" })}>
              <Plus />
              添加标的
            </Button>
          )}
        </div>
        {tab === "当前持仓" ? (
          <Positions {...{ category, filter, term, setTerm, account, setAccount }} />
        ) : tab === "全部账户" ? (
          <Accounts />
        ) : tab === "资金流水" ? (
          <Entries />
        ) : (
          <Assets />
        )}
      </section>
    </div>
  )
}

function Export() {
  const { run, error, busy } = useAction()
  return (
    <div>
      <Button tone="link" busy={busy} onClick={() => void run(() => download("export", "资金流水.csv"))}>
        <Download />
        导出流水
      </Button>
      <ErrorLine error={error} />
    </div>
  )
}
