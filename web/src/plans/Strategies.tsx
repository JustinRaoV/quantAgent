import { useState } from "react"
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Check,
  ChevronDown,
  Coins,
  Copy,
  Landmark,
  Layers,
  ListFilter,
  Pause,
  PieChart,
  Play,
  Plus,
  RefreshCw,
  Scale,
  Settings2,
  SlidersHorizontal,
  Wallet,
} from "lucide-react"
import { api } from "../core/http"
import { color, fmt, number } from "../core/format"
import { golden, rules, type Config, type Data, type Target } from "../data"
import { Button, ErrorLine, External, Hint, IconButton, Modal, useAction, useDesk } from "../ui"

const choices = [
  {
    key: "domestic",
    title: "四类资产 · 人民币国债",
    icon: Landmark,
    text: "纳指、黄金、人民币国债、红利低波各 25%。可填入四只场内 ETF 示例。",
  },
  {
    key: "exchange",
    title: "四类资产 · 场内黄金",
    icon: Coins,
    text: "纳指、黄金、美债、红利低波各 25%。美债标的需自行核实。",
  },
  {
    key: "deposit",
    title: "四类资产 · 银行积存金",
    icon: Landmark,
    text: "纳指、京东黄金（兴业银行）、美债和红利低波各占 25%。分开核对证券与积存金。",
  },
  {
    key: "custom",
    title: "自定义权重",
    icon: SlidersHorizontal,
    text: "从空白配置开始，自选 ETF、分配权重，按月调整。",
  },
  {
    key: "band",
    title: "阈值再平衡",
    icon: ListFilter,
    text: "每月检查，至少一项达到偏离阈值时才调整整个组合。",
  },
  {
    key: "buy_only",
    title: "只买不卖",
    icon: Wallet,
    text: "用账户中分配的可用现金补低配项，保留已有持仓。",
  },
] as const

type Template = (typeof choices)[number]["key"] | "copy"

export const examples: Record<string, { code: string; name: string; url: string }> = {
  nasdaq: {
    code: "513100.SH",
    name: "纳指 ETF 国泰",
    url: "https://www.sse.com.cn/disclosure/fund/etflist/detail.shtml?fundid=513100",
  },
  gold: {
    code: "518880.SH",
    name: "黄金 ETF 华安",
    url: "https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-12-15/518880_20261215_LYUB.pdf",
  },
  cgb: {
    code: "511010.SH",
    name: "国泰上证 5 年期国债 ETF",
    url: "https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-08-31/511010_20260831_XPI1.pdf",
  },
  dividend: {
    code: "512890.SH",
    name: "华泰柏瑞中证红利低波动 ETF",
    url: "https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-07-21/512890_20260721_EC5Z.pdf",
  },
}

const sampleLabels: Record<string, string> = {
  nasdaq: "纳斯达克 ETF",
  gold: "黄金 ETF",
  cgb: "人民币国债 ETF",
  dividend: "红利低波 ETF",
}
export const matchesSample = (target: Target) =>
  target.kind === "deposit" ? target.key === "gold" : sampleLabels[target.key] === target.label.trim()

function draft(data: Data, key: Template, source = data.strategy): Config {
  const stem =
    key === "copy" ? source.name.slice(0, 48) + " · 副本" : choices.find((c) => c.key === key)!.title
  let name = stem
  for (let i = 2; data.strategies.some((s) => s.name === name); i++) name = stem + " " + i
  const base = {
    ...source,
    id: "main",
    version: 0,
    name,
    enabled: false,
    archived: false,
    update_quotes: false,
  }
  if (key === "copy") return base
  const domestic = key === "domestic"
  const deposit = key === "deposit"
  const four = domestic || key === "exchange" || deposit
  const options = four
    ? [
        ["nasdaq", sampleLabels.nasdaq],
        ["gold", deposit ? "京东黄金" : sampleLabels.gold],
        domestic ? ["cgb", sampleLabels.cgb] : ["treasury", "美债 ETF"],
        ["dividend", sampleLabels.dividend],
      ]
    : [
        ["fund_a", "资产 A"],
        ["fund_b", "资产 B"],
      ]
  const targets: Target[] = options.map(([key, label]) => ({
    key,
    label,
    kind: key === "gold" && deposit ? "deposit" : "etf",
    weight: 100 / options.length,
  }))
  const brokers = data.portfolio.accounts.filter(
    (a) => a.currency === "CNY" && a.provider && a.provider !== "cib" && a.provider !== "other",
  )
  // A new user can have several accounts. Don't infer which one to
  // use from insertion order. The user confirms every mapping on save.
  const bank = data.portfolio.accounts.filter((a) => a.provider === "cib" && a.currency === "CNY")
  const selected = [
    ...(brokers.length === 1 ? [brokers[0]] : []),
    ...(deposit && bank.length === 1 ? [bank[0]] : []),
  ]
  return {
    ...base,
    mode: key === "band" || key === "buy_only" ? key : "rebalance",
    band_pct: 5,
    day_of_month: 1,
    targets,
    routes: [],
    channels: selected.map((a) => ({ account: a.id, provider: a.provider!, cash_pct: 100 })),
  }
}

export function StrategyBar() {
  const { data, open } = useDesk()
  const s = data.strategy
  return (
    <div className="strategy-bar">
      <div className="strategy-head">
        <button
          className="strategy-select"
          type="button"
          aria-label={"计划列表，当前为" + s.name}
          onClick={() => open({ name: "library" })}
        >
          <Layers />
          <strong>{s.name}</strong>
          <ChevronDown />
        </button>
        <span className={"strategy-state " + (s.enabled ? "on" : "")}>
          <i />
          {s.archived ? "已归档" : s.enabled ? "月检已启用" : "已暂停"}
        </span>
        <span className="rule-name">
          {s.mode === "band" && s.band_scope === "asset" ? "逐项阈值" : rules[s.mode]}
          {s.mode === "band" ? " · " + number(s.band_pct) + " 个百分点" : ""}
        </span>
      </div>
      {!s.archived && (
        <div className="actions">
          <Button tone="quiet" onClick={() => open({ name: "plan", draft: draft(data, "copy") })}>
            <Copy />
            复制计划
          </Button>
          <Button tone="quiet" onClick={() => open({ name: "quick" })}>
            <Scale />
            快速测算
          </Button>
          <Button onClick={() => open({ name: "plan" })}>
            <Settings2 />
            配置计划
          </Button>
        </div>
      )}
    </div>
  )
}

export function Templates() {
  return (
    <Modal title="新建计划" subtitle="选择起点，再调整标的和规则。新计划默认暂停，不会接管已有清单。" wide>
      <PlanOptions />
    </Modal>
  )
}

export function PlanOptions() {
  const { data, open } = useDesk()
  return (
    <div className="template-grid">
      {choices.map(({ key, icon: Icon, title, text }) => (
        <button key={key} type="button" onClick={() => open({ name: "plan", draft: draft(data, key) })}>
          <span className="template-icon">
            <Icon />
          </span>
          <span>
            <strong>{title}</strong>
            <small>{text}</small>
          </span>
          <ArrowRight />
        </button>
      ))}
      {!!data.strategies.length && (
        <button type="button" onClick={() => open({ name: "plan", draft: draft(data, "copy") })}>
          <span className="template-icon">
            <Copy />
          </span>
          <span>
            <strong>从当前计划复制</strong>
            <small>沿用「{data.strategy.name}」的配置，独立保存计划和复盘。</small>
          </span>
          <ArrowRight />
        </button>
      )}
    </div>
  )
}

export function EnablePlan({ disabled }: { disabled: boolean }) {
  const { data, refresh, notify } = useDesk()
  const { run, busy, error, setError } = useAction()
  const [draft, edit] = useState<Config>()
  function close() {
    edit(undefined)
    setError("")
  }
  return (
    <>
      <Button tone="solid" disabled={disabled} onClick={() => edit(data.strategy)}>
        启用月度清单
      </Button>
      {draft && (
        <Modal title="启用月度清单" subtitle={draft.name} onDismiss={close}>
          <div className="stack">
            <p>
              每月 {draft.day_of_month} 日检查「{draft.name}
              」。工作台关闭期间不会运行，下次启动时检查本月是否到期。
            </p>
            <div className="mini-table">
              {draft.targets.map((t) => (
                <div key={t.key}>
                  <strong>{t.label}</strong>
                  <span>{number(t.weight)}%</span>
                </div>
              ))}
            </div>
            {draft.routes.some((r) => r.symbol !== golden) && (
              <label className="check">
                <input
                  type="checkbox"
                  checked={draft.update_quotes}
                  onChange={(e) => edit({ ...draft, update_quotes: e.target.checked })}
                />
                每月到期时联网更新计划内 ETF 与参考汇率
              </label>
            )}
            <Hint>只生成清单。仍需核对当月账户和持仓，不会下单、转账或登记成交。</Hint>
            <ErrorLine error={error} />
            <div className="modal-footer">
              <Button tone="quiet" onClick={close} disabled={busy}>
                取消
              </Button>
              <Button
                tone="solid"
                busy={busy}
                disabled={disabled}
                onClick={() =>
                  void run(async () => {
                    await api("strategy", { ...draft, enabled: true }, "PUT")
                    close()
                    await refresh()
                    notify("月度清单已启用，请复核本月计划")
                  })
                }
              >
                确认启用
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  )
}

export function Library() {
  const { data, open, switchStrategy, refresh, notify } = useDesk()
  const { run, busy, error } = useAction()
  const [filter, setFilter] = useState<"current" | "archived">(
    data.strategy.archived ? "archived" : "current",
  )
  const [query, setQuery] = useState("")
  const active = data.strategies.filter((s) => !s.archived)
  const items = data.strategies.filter(
    (s) =>
      (filter === "archived") === s.archived &&
      (s.name + " " + s.targets.map((t) => t.label).join(" ") + " " + s.routes.map((r) => r.symbol).join(" "))
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  function save(s: Config, changes: Partial<Config>, message: string) {
    void run(async () => {
      await api("strategy", { ...s, ...changes }, "PUT")
      await refresh()
      notify(message)
    })
  }
  return (
    <Modal title="计划列表" subtitle="点击名称切换。已启用的计划分别生成清单，共用同一个本机账本。" wide>
      <div className="stack">
        <div className="row spread wrapline library-tools">
          <div className="tabs">
            <button type="button" aria-pressed={filter === "current"} onClick={() => setFilter("current")}>
              我的计划 {active.length}
            </button>
            <button type="button" aria-pressed={filter === "archived"} onClick={() => setFilter("archived")}>
              已归档 {data.strategies.length - active.length}
            </button>
          </div>
          <Button tone="solid" onClick={() => open({ name: "templates" })}>
            <Plus />
            新建计划
          </Button>
        </div>
        {data.strategies.length > 4 && (
          <input
            type="search"
            aria-label="筛选计划"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="查找计划、资产或代码"
          />
        )}
        <ErrorLine error={error} />
        <div className="strategy-list">
          {items.length === 0 && <p className="muted padded">没有符合条件的计划。</p>}
          {items.map((s) => {
            const selected = s.id === data.strategy.id
            const marked = s.targets.filter((t) => s.routes.some((r) => r.bucket === t.key)).length
            return (
              <article key={s.id} className={"library-row " + (selected ? "selected" : "")}>
                <div className="library-name">
                  <button
                    type="button"
                    disabled={busy || s.archived}
                    aria-pressed={selected}
                    aria-label={"切换到" + s.name}
                    onClick={() => void switchStrategy(s.id)}
                  >
                    <strong>
                      {s.name} {selected && <Check />}
                    </strong>
                  </button>
                  <span>
                    {s.mode === "band" && s.band_scope === "asset" ? "逐项阈值" : rules[s.mode]} · 每月{" "}
                    {s.day_of_month} 日 · 计划 ¥{fmt(s.capital, 2, 0)} ·{" "}
                    {s.enabled ? "已启用" : s.archived ? "已归档" : "已暂停"}
                  </span>
                  <div className="weight-meter">
                    {s.targets.map((t, i) => (
                      <i key={t.key} style={{ width: Number(t.weight) + "%", background: color(i) }} />
                    ))}
                  </div>
                  <small>{s.targets.map((t) => t.label + " " + number(t.weight) + "%").join(" · ")}</small>
                  {s.channels.map((c) => (
                    <small key={c.account}>
                      {data.portfolio.accounts.find((a) => a.id === c.account)?.name} · 可用现金{" "}
                      {number(c.cash_pct)}%
                    </small>
                  ))}
                </div>
                <div className="library-actions">
                  {s.archived ? (
                    <Button
                      onClick={() =>
                        save(
                          s,
                          { archived: false, enabled: false, update_quotes: false },
                          "已恢复，自动生成保持暂停",
                        )
                      }
                      disabled={busy}
                    >
                      <ArchiveRestore />
                      恢复计划
                    </Button>
                  ) : (
                    <>
                      <small>
                        已绑定 {marked} / {s.targets.length} 项
                      </small>
                      <div className="actions">
                        <IconButton
                          title={"复制 " + s.name}
                          onClick={() => open({ name: "plan", draft: draft(data, "copy", s) })}
                        >
                          <Copy />
                        </IconButton>
                        <IconButton
                          title={(s.enabled ? "暂停 " : "启用 ") + s.name}
                          onClick={() => {
                            if (!busy)
                              save(
                                s,
                                { enabled: !s.enabled },
                                s.enabled ? "已暂停自动生成" : "已启用月度检查",
                              )
                          }}
                        >
                          {s.enabled ? <Pause /> : <Play />}
                        </IconButton>
                        <IconButton
                          title={"归档 " + s.name}
                          onClick={() => {
                            if (!busy)
                              save(
                                s,
                                { archived: true, enabled: false, update_quotes: false },
                                "已归档，计划和持仓均保留",
                              )
                          }}
                        >
                          <Archive />
                        </IconButton>
                      </div>
                    </>
                  )}
                </div>
              </article>
            )
          })}
        </div>
        <p className="small">
          共用账户时，启用计划的可用现金比例合计不能超过
          100%，每个标的只能由一条启用计划分配。暂停或归档不改动持仓。独立监控任务请在投资研究中管理。
        </p>
      </div>
    </Modal>
  )
}

export const brokerQuestion =
  "个人账户申请量化交易权限有哪些要求？请问能否申请券商托管的 PTrade 自编 Python 实盘与模拟盘，或标准 QMT 内置策略？账户按时点、前一日日终还是日均资产计算？ETF 市值算吗？跌破门槛如何处理？交易经验、测评、费用、ETF 最低佣金如何要求？能否每月自动买卖跨境 QDII ETF、商品黄金 ETF、股票和债券 ETF，查询可用资金、持仓、停复牌、委托与部分成交回报并撤单？是否支持 macOS 或需要 Windows？关机能否跨月托管，是否需定期登录？请提供现行文档、程序化交易报告确认和测试环境申请流程。"

export const brokerage = {
  guidance: "https://www.csrc.gov.cn/c100028/c7480577/content.shtml",
  gj: "https://www.gjzq.com.cn/main/gsgk/gsgsxx/pubdwzy/index.html",
  software: "https://www.gjzq.com.cn/main/rjxz/index.html",
  customer: "https://www.gjzq.com.cn/main/company-overview/contact.html",
  rules: "https://www.amac.org.cn/xwfb/tzgg/202608/P020260902356065183745.pdf",
  sz: "https://docs.static.szse.cn/www/lawrules/rule/trade/W020250403603802169453.pdf",
  filing: "https://www.sse.com.cn/lawandrules/sselawsrules2025/trade/universal/c/c_20250612_10781705.shtml",
  migration: "https://www.cindasc.com/osoa/views/a/20261027/57710.html",
}

type Listings = {
  checked: string
  markets: {
    name: string
    url: string
    error?: string
    stamp?: string
    count?: number
    etf_count?: number
    hits?: { code: string; label: string }[]
    samples?: string[]
  }[]
}
function CheckListings() {
  const { run, busy, error } = useAction()
  const [result, setResult] = useState<Listings | null>(null)
  return (
    <div className="stack tight">
      <div className="row spread wrapline">
        <small>按简称筛选美国、美元、美债等关键词，只下载交易所公开表。</small>
        <Button
          busy={busy}
          tone="soft"
          onClick={() =>
            void run(async () => {
              setResult(null)
              setResult(await api<Listings>("funds/listings", {}))
            })
          }
        >
          <RefreshCw />
          复查沪深目录
        </Button>
      </div>
      <ErrorLine error={error} />
      {result && (
        <div className="stack tight panel-surface listings" aria-live="polite">
          <strong>北京时间 {result.checked.slice(0, 19).replace("T", " ")} 核查</strong>
          {result.markets.map((m) => (
            <div key={m.url}>
              <External href={m.url}>{m.name}</External>
              {m.error ? (
                <p className="warning-text">{m.error}</p>
              ) : (
                <>
                  <small>
                    {m.count} 条 · 目录或导出时间 {m.stamp}
                  </small>
                  <p>{m.hits?.map((x) => x.code + " " + x.label).join("、") || "简称未匹配关键词"}</p>
                  {!!m.samples?.length && <small>另在目录中核对到样本 {m.samples.join("、")}</small>}
                </>
              )}
            </div>
          ))}
          <p className="small">
            结果按简称筛选，可能漏检。美国 50 ETF
            跟踪股票指数。若有新产品，请核实基金合同与可交易权限。复查不会自动绑定代码。
          </p>
        </div>
      )}
    </div>
  )
}

export function Brokers() {
  const { open, notify } = useDesk()
  const { run, error, busy } = useAction()
  return (
    <Modal title="券商与品种" subtitle="境内普通证券账户 · 交易权限以机构答复为准" wide>
      <div className="stack">
        <div className="panel-surface stack tight">
          <h3 className="row">
            <Landmark />
            先核对可用的交易通道
          </h3>
          <p>
            同花顺是交易客户端。请向资金账户所属券商核对量化权限、资金门槛、适用品种及费用。添加账户只在本机建账，不会获取交易授权。
          </p>
          <p className="small">
            如需使用 PTrade 或
            QMT，请分别确认模拟与实盘权限、程序化交易报告要求和能否无人值守。以下为部分券商的公开入口。
          </p>
          <div className="row wrapline">
            <External href={brokerage.customer}>国金客服 95310</External>
            <External href={brokerage.gj}>终端公示</External>
            <External href={brokerage.migration}>原信达迁移 · 95532</External>
          </div>
        </div>
        <div className="stack tight">
          <h3 className="row">
            <PieChart />
            沪深 ETF 与积存金
          </h3>
          <p>
            以下为沪市样本，仅供核对。请先查基金合同、溢价与暂停交易风险。买入黄金 ETF
            也不会转换已有的积存金。
          </p>
          <div className="mini-table">
            {["nasdaq", "gold", "dividend"].map((k) => (
              <div key={k}>
                <span>{examples[k].name}</span>
                <External href={examples[k].url}>{examples[k].code}</External>
              </div>
            ))}
            <div>
              <span>美国国债 ETF</span>
              <span className="warning-text">待核实场内代码</span>
            </div>
          </div>
          <p className="small">
            <External href={examples.cgb.url}>511010</External>{" "}
            跟踪人民币国债，不能直接填进美国国债目标。确认基金的跟踪指数、币种和久期后再选择代码。
          </p>
          <Button tone="link" onClick={() => open({ name: "references", reference: "UST" })}>
            查看美国国债收益率曲线
          </Button>
          <CheckListings />
        </div>
        <Hint>
          程序化交易要先报告并向券商确认。终端权限与允许外部程序接入分开核实。工作台没有交易接口。
          <External href={brokerage.guidance}>证监会说明</External> ·{" "}
          <External href={brokerage.rules}>外接规范</External> ·{" "}
          <External href={brokerage.filing}>上交所报告通知</External> ·{" "}
          <External href={brokerage.sz}>深交所细则</External>
        </Hint>
        <details>
          <summary>
            客服咨询文本 <ChevronDown />
          </summary>
          <p className="small selectable">{brokerQuestion}</p>
        </details>
        <ErrorLine error={error} />
        <div className="row spread wrapline">
          <Button
            busy={busy}
            onClick={() =>
              void run(async () => {
                await navigator.clipboard.writeText(brokerQuestion)
                notify("已复制权限咨询内容")
              })
            }
          >
            <Copy />
            复制咨询内容
          </Button>
          <div className="actions">
            <Button onClick={() => open({ name: "lots" })}>场内整手试算</Button>
            <Button tone="solid" onClick={() => open({ name: "templates" })}>
              新建调仓计划
              <ArrowRight />
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
