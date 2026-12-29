import { useChartWindow } from "./ChartWindow"
import { useEffect, useState } from "react"
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChartPie,
  Landmark,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Pencil,
  Plus,
  Radio,
  Undo2,
  Upload,
} from "lucide-react"
import {
  api,
  categories,
  researchable,
  color,
  currencies,
  download,
  err,
  fmt,
  form,
  golden,
  kinds,
  money,
  number,
  pct,
  providers,
  signed,
  time,
  type D,
  type Entry,
  type Order,
  type Point,
  type Position,
  type Quote,
} from "./data"
import {
  Amount,
  Button,
  Empty,
  ErrorLine,
  External,
  Field,
  Header,
  Hint,
  IconButton,
  Inputs,
  Modal,
  Submit,
  Sync,
  useAction,
  useDesk,
  type Panel,
} from "./ui"

type Metric = "value" | "twr" | "drawdown"
const displays = { value: "总资产", twr: "收益率", drawdown: "回撤" }
function HistoryChart({ series }: { series: Point[] }) {
  const stage = useChartWindow()
  const [metric, setMetric] = useState<Metric>("value")
  const [range, setRange] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  const end = Date.parse(series.at(-1)?.day || "")
  const points = series.filter((v) => !range || Date.parse(v.day) >= end - range * 86400000)
  const start = Date.parse(points[0]?.day || "")
  const w = 800,
    h = 172
  const numbers = points.flatMap((p) => (p[metric] == null ? [] : [Number(p[metric])]))
  const low = Math.min(...numbers, metric === "value" ? Infinity : 0)
  const high = Math.max(...numbers, metric === "value" ? -Infinity : 0)
  const pad = low === high ? Math.max(0.01, Math.abs(low) * 0.01) : 0
  const min = low - pad,
    max = high + pad
  const span = max - min
  const coord = (p: Point) => (w * (Date.parse(p.day) - start)) / (end - start || 1)
  const ordinate = (v: number) => 10 + ((max - v) / span) * (h - 20)
  const allValid = points.every((p) => p[metric] != null)
  const path = points
    .map((p, i) =>
      p[metric] != null
        ? (i === 0 || points[i - 1][metric] == null ? "M" : "L") +
          coord(p) +
          " " +
          ordinate(Number(p[metric]))
        : "",
    )
    .join(" ")
  const focus = points[hover ?? points.length - 1] || points.at(-1)
  const format = (n: D) => (metric === "value" ? money(n) : pct(n))
  function move(e: React.PointerEvent) {
    const rect = e.currentTarget.getBoundingClientRect(),
      x = ((e.clientX - rect.left) / rect.width) * w
    let nearest = 0
    points.forEach((p, i) => {
      if (Math.abs(coord(p) - x) < Math.abs(coord(points[nearest]) - x)) nearest = i
    })
    setHover(nearest)
  }
  return (
    <section className="card timeline" {...stage.frame}>
      {stage.present(
        <>
          <div className="chart-top">
            <div className="segments">
              {(["value", "twr", "drawdown"] as const).map((m) => (
                <button aria-pressed={metric === m} key={m} onClick={() => setMetric(m)}>
                  {displays[m]}
                </button>
              ))}
            </div>
            <div className="chart-tools">
              <div className="ranges">
                {[30, 90, 365, 0].map((r) => (
                  <button
                    key={r}
                    onClick={() => {
                      setRange(r)
                      setHover(null)
                    }}
                    aria-pressed={r === range}
                  >
                    {r ? (r === 365 ? "1 年" : r + " 天") : "全部"}
                  </button>
                ))}
              </div>
              {(numbers.length >= 2 || stage.wide) && stage.button}
            </div>
          </div>
          {numbers.length < 2 ? (
            <Empty title={numbers.length ? "还需要另一天的估值" : "这一期间缺少可计算的估值"}>
              完成首次核对并累积报价后，这里会显示实际曲线。
            </Empty>
          ) : (
            <div className="chart-body">
              <div className="chart-readout">
                <span>{focus.day}</span> <strong>{format(focus[metric])}</strong>{" "}
                {focus.estimated && "含估算"}
              </div>
              <div className="plot">
                <div className="axis">
                  <span>{format(max)}</span>
                  <span>{format(min + span / 2)}</span>
                  <span>{format(min)}</span>
                </div>
                <div
                  className="chart-area"
                  onPointerMove={move}
                  onPointerDown={move}
                  onPointerLeave={() => setHover(null)}
                  tabIndex={0}
                  role="slider"
                  aria-label={"逐日查看" + displays[metric]}
                  aria-valuemin={0}
                  aria-valuemax={points.length - 1}
                  aria-valuenow={Math.min(hover ?? points.length - 1, points.length - 1)}
                  aria-valuetext={focus.day + " " + format(focus[metric])}
                  onBlur={() => setHover(null)}
                  onKeyDown={(e) => {
                    if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return
                    e.preventDefault()
                    const last = points.length - 1
                    const next = (hover ?? last) + (e.key === "ArrowRight" ? 1 : -1)
                    setHover(
                      e.key === "Home" ? 0 : e.key === "End" ? last : Math.min(last, Math.max(0, next)),
                    )
                  }}
                >
                  <svg
                    viewBox={"0 0 " + w + " " + h}
                    preserveAspectRatio="none"
                    aria-label={displays[metric] + "走势，从 " + points[0].day + " 到 " + points.at(-1)?.day}
                    role="img"
                  >
                    <defs>
                      <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1">
                        <stop stopColor="var(--line)" stopOpacity=".22" />
                        <stop offset="1" stopColor="var(--line)" stopOpacity=".01" />
                      </linearGradient>
                    </defs>
                    {[10, h / 2, h - 10].map((y) => (
                      <line
                        key={y}
                        x1={0}
                        y1={y}
                        x2={w}
                        y2={y}
                        stroke="var(--border)"
                        strokeDasharray="4 4"
                      />
                    ))}
                    {allValid && <path d={path + "L" + w + " " + h + " L0 " + h + " Z"} fill="url(#shade)" />}
                    <path
                      d={path}
                      fill="none"
                      stroke="var(--line)"
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                      vectorEffect="non-scaling-stroke"
                    />
                    {hover != null && (
                      <line
                        x1={coord(focus)}
                        x2={coord(focus)}
                        y1={0}
                        y2={h}
                        stroke="var(--muted)"
                        strokeDasharray="4 4"
                      />
                    )}
                  </svg>
                  {focus[metric] !== null && (
                    <i
                      style={{
                        left: (coord(focus) / w) * 100 + "%",
                        top: (ordinate(Number(focus[metric])) / h) * 100 + "%",
                      }}
                    />
                  )}
                  <div className="row spread small">
                    <span>{points[0].day}</span>
                    <span>{points.at(-1)?.day}</span>
                  </div>
                </div>
              </div>
              <input
                type="range"
                className="sr-only chart-range"
                aria-label="查看各日估值"
                min={0}
                max={points.length - 1}
                value={hover ?? points.length - 1}
                onChange={(e) => setHover(Number(e.target.value))}
                aria-valuetext={focus.day + " " + format(focus[metric])}
              />
            </div>
          )}
        </>,
        "账本走势",
        "人民币折算 · " + (points[0]?.day ?? "—") + " 至 " + (points.at(-1)?.day ?? "—"),
      )}
    </section>
  )
}

function Allocation({ category, filter }: { category: string; filter: (s: string) => void }) {
  const { data, open } = useDesk()
  const p = data.portfolio
  const total = Number(p.value)
  if (!(total > 0) || p.cash == null || p.positions.some((x) => x.value == null)) return null
  const groups = new Map<string, number>()
  p.positions.forEach((x) => groups.set(x.category, (groups.get(x.category) ?? 0) + Number(x.value)))
  const rows = [...groups.entries()].sort((a, b) => b[1] - a[1])
  rows.push(["cash", Number(p.cash)])
  return (
    <section className="card mix-card">
      <div className="row spread">
        <h2 className="row">
          <ChartPie />
          资产分布
        </h2>
        <Button tone="link" onClick={() => open({ name: "scenario" })}>
          压力测试
          <ChevronRight />
        </Button>
      </div>
      <div className="mix-stack" aria-hidden="true">
        {rows.map(([key, v], i) => (
          <div
            key={key}
            style={{ width: pct((v / total) * 100), backgroundColor: key === "cash" ? "#9cadbe" : color(i) }}
          />
        ))}
      </div>
      <ul>
        {rows.map(([key, v], i) => (
          <li key={key}>
            <i style={{ backgroundColor: key === "cash" ? "#9cadbe" : color(i) }} />
            {key === "cash" ? (
              <span>{categories[key]}</span>
            ) : (
              <button
                type="button"
                className="mix-filter"
                aria-label={"筛选持仓 " + categories[key]}
                aria-pressed={category === key}
                onClick={() => filter(category === key ? "" : key)}
              >
                {categories[key]}
                <ChevronRight />
              </button>
            )}
            <strong>{pct((v / total) * 100, 1)}</strong>
            <span>{money(v)}</span>
          </li>
        ))}
      </ul>
      {Object.keys(p.gaps).length > 0 && <small>含待核实报价，请先检查估值日期。</small>}
    </section>
  )
}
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
          <Button tone="soft" onClick={() => open({ name: "entry" })}>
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
                <Button onClick={() => open({ name: "entry", account: a.id })}>录入余额</Button>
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
  const stats = [
    ["账本总资产", money(has ? p.value : null)],
    ["累计盈亏", money(p.pnl)],
    ["时间加权收益", pct(p.twr)],
    ["最大回撤", pct(p.max_drawdown)],
  ]
  if (!p.accounts.length)
    return (
      <div className="ledger">
        <Header title="账户持仓" />
        <section className="qa-book-start" aria-labelledby="first-account">
          <Landmark aria-hidden="true" />
          <h2 id="first-account">从第一个账户开始</h2>
          <p>
            添加证券、现金或积存金账户，或从对账单导入。
            <br />
            只需账户别名，无需提供登录凭据。
          </p>
          <div className="actions">
            <Button tone="solid" onClick={() => open({ name: "newAccount" })}>
              <Plus />
              添加账户
            </Button>
            <Button onClick={() => open({ name: "import" })}>
              <FileUp />
              导入
            </Button>
          </div>
          <small>回测和调仓试算不会写入这里。</small>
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
          <div
            className={
              "allocation-summary" +
              (p.value != null &&
              Number(p.value) > 0 &&
              p.cash != null &&
              p.positions.every((x) => x.value != null)
                ? " with-mix"
                : "")
            }
          >
            <HistoryChart series={p.series} />
            <Allocation category={tab === "当前持仓" ? category : ""} filter={choose} />
          </div>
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
                90 天时计算。曲线连接有记录的日期。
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
              <Sync />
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
type OrderField = "name" | "day" | "value" | "return_pct" | "weight"
type HoldingOrder = { key: OrderField; asc: boolean }
export function byHolding(a: Position, b: Position, { key, asc }: HoldingOrder) {
  if (key === "name") return (asc ? 1 : -1) * a.name.localeCompare(b.name, "zh-CN")
  const x = key === "day" ? a.quote?.day : a[key],
    y = key === "day" ? b.quote?.day : b[key]
  if (x == null || y == null) return Number(x == null) - Number(y == null)
  return (asc ? 1 : -1) * (key === "day" ? String(x).localeCompare(String(y)) : Number(x) - Number(y))
}
type PositionFilters = {
  category: string
  filter: (s: string) => void
  term: string
  setTerm: (s: string) => void
  account: string
  setAccount: (s: string) => void
}
function Positions({ category, filter, term, setTerm, account, setAccount }: PositionFilters) {
  const { data, open, navigate, market } = useDesk()
  const p = data.portfolio
  const [order, orderBy] = useState<HoldingOrder>()
  function column(key: OrderField, label: string, title = label) {
    const active = order?.key === key
    const Sort = active ? (order.asc ? ArrowUp : ArrowDown) : ArrowUpDown
    return (
      <th scope="col" aria-sort={active ? (order.asc ? "ascending" : "descending") : "none"}>
        <button
          className="hold-sort"
          type="button"
          title={"按" + title + "排序"}
          onClick={() => {
            orderBy(active ? { key, asc: !order.asc } : { key, asc: key === "name" || key === "day" })
          }}
        >
          {label}
          <Sort />
        </button>
      </th>
    )
  }
  const filtered = p.positions.filter(
    (x) =>
      (!account || String(x.account) === account) &&
      (!category || x.category === category) &&
      [x.symbol, x.name, x.account_name].join(" ").toLowerCase().includes(term.trim().toLowerCase()),
  )
  if (order) filtered.sort((a, b) => byHolding(a, b, order))
  if (!p.count)
    return (
      <div className="ledger-intro">
        <b>完成首次入账后，这里会显示持仓和收益。</b>
        <span>可以先登记要跟踪报价的标的，或在「月度调仓」配置账户。</span>
      </div>
    )
  return !p.positions.length ? (
    <Empty
      title="还没有已登记持仓"
      action={
        <div className="actions">
          <Button onClick={() => navigate("月度调仓")}>去核对账户</Button>
          <Button tone="solid" onClick={() => open({ name: "entry" })}>
            记录期初持仓
          </Button>
        </div>
      }
    >
      在官方 App 核对实际资产，或从期初持仓开始记账。
    </Empty>
  ) : (
    <>
      {(p.positions.length > 1 || term || account || category) && (
        <div className="position-filter">
          <input
            type="search"
            placeholder="搜索代码或资产名称"
            aria-label="查找持仓"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
          />
          <select value={account} aria-label="筛选持仓账户" onChange={(e) => setAccount(e.target.value)}>
            <option value="">所有账户</option>
            {p.accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select value={category} aria-label="筛选资产类别" onChange={(e) => filter(e.target.value)}>
            <option value="">全部类别</option>
            {[...new Set([...p.positions.map((x) => x.category), ...(category ? [category] : [])])].map(
              (k) => (
                <option key={k} value={k}>
                  {categories[k]}
                </option>
              ),
            )}
          </select>
          <small>共 {filtered.length} 项</small>
          {(term || account || category || order) && (
            <Button
              tone="link"
              onClick={() => {
                setTerm("")
                setAccount("")
                filter("")
                orderBy(undefined)
              }}
            >
              重置持仓视图
            </Button>
          )}
        </div>
      )}
      {!filtered.length ? (
        <Empty title="未找到相关持仓" />
      ) : (
        <div className="table-wrap" tabIndex={0} role="region" aria-label="持仓明细">
          <table>
            <thead>
              <tr>
                {column("name", "资产 / 账户", "名称")}
                <th>份额或克数</th>
                {column("day", "单价 / 日期", "报价日期")}
                {column("value", "市值 (¥)")}
                <th>浮动盈亏 (原币)</th>
                {column("return_pct", "浮盈率")}
                {column("weight", "占比")}
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((x) => (
                <tr key={x.account + x.symbol}>
                  <td>
                    {researchable(x) ? (
                      <button
                        className="asset-market"
                        title={"查看行情 " + x.symbol}
                        onClick={() => market(x.symbol)}
                      >
                        {x.name}
                      </button>
                    ) : (
                      <strong>{x.name}</strong>
                    )}
                    <small>
                      {x.symbol} · {x.account_name}
                    </small>
                  </td>
                  <td>{number(x.quantity)}</td>
                  <td>
                    <Button tone="link" onClick={() => open({ name: "quote", symbol: x.symbol })}>
                      {x.quote ? number(x.quote.price) + " " + x.currency : "补报价"}
                    </Button>
                    <small>
                      {x.quote?.day}
                      {x.gap ? " · 待核实" : ""}
                    </small>
                  </td>
                  <td>{fmt(x.value)}</td>
                  <td>{signed(x.unrealized)}</td>
                  <td>{pct(x.return_pct)}</td>
                  <td>
                    <span className="weight-cell">
                      {pct(x.weight)}
                      {x.weight != null && (
                        <i aria-hidden="true">
                          <em style={{ width: Math.max(0, Math.min(100, Number(x.weight))) + "%" }} />
                        </i>
                      )}
                    </span>
                  </td>
                  <td>
                    <Button
                      tone="link"
                      onClick={() => open({ name: "entry", symbol: x.symbol, account: x.account })}
                    >
                      记流水
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  )
}

function Accounts() {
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
function Entries() {
  const { data, open } = useDesk()
  const [page, setPage] = useState(0),
    [account, setAccount] = useState(""),
    [symbol, setSymbol] = useState("")
  const [log, setLog] = useState<{ items: Entry[]; total: number } | null>(null),
    [error, setError] = useState("")
  const limit = 40
  useEffect(() => {
    let live = true
    const params = new URLSearchParams({ offset: String(page * limit), limit: String(limit) })
    if (account) params.set("account", account)
    if (symbol) params.set("symbol", symbol)
    api<{ items: Entry[]; total: number }>("entries?" + params.toString())
      .then((items) => {
        if (live) {
          setLog(items)
          setError("")
        }
      })
      .catch((e) => {
        if (live) setError(err(e))
      })
    return () => {
      live = false
    }
  }, [data.status.revision, page, account, symbol])
  const lookup = (id: number) => data.portfolio.accounts.find((a) => a.id === id)?.name
  return (
    <>
      <div className="filters">
        <select
          aria-label="筛选账户"
          value={account}
          onChange={(e) => {
            setAccount(e.target.value)
            setPage(0)
          }}
        >
          <option value="">全部账户</option>
          {data.portfolio.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          aria-label="筛选标的"
          value={symbol}
          onChange={(e) => {
            setSymbol(e.target.value)
            setPage(0)
          }}
        >
          <option value="">全部标的</option>
          {data.assets.map((a) => (
            <option key={a.symbol}>{a.symbol}</option>
          ))}
        </select>
      </div>
      <ErrorLine error={error} />
      {log && !log.items.length ? (
        <Empty title="这里还没有流水" />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>日期 / 账户</th>
                <th>记录</th>
                <th>份额 × 单价</th>
                <th>金额 / 成交额</th>
                <th>费用</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {log?.items.map((e) => (
                <tr key={e.id} className={e.voided ? "voided" : ""}>
                  <td>
                    {e.day}
                    <small>
                      {lookup(e.account)} {e.destination && " → " + lookup(e.destination)}
                    </small>
                  </td>
                  <td>
                    {kinds[e.kind]} {e.symbol}
                    <small className="clip" title={e.note || e.ref}>
                      {e.note || e.ref}
                    </small>
                  </td>
                  <td>
                    {e.quantity != null ? number(e.quantity) + (e.price ? " × " + number(e.price) : "") : "—"}
                  </td>
                  <td>{money(e.amount ?? e.gross, e.currency)}</td>
                  <td>{money(e.fee, e.currency)}</td>
                  <td>
                    {e.voided ? (
                      <small title={e.void_reason || ""}>已撤销</small>
                    ) : (
                      <Button tone="quiet" onClick={() => open({ name: "void", entry: e })}>
                        <Undo2 />
                        撤销
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {log && log.total > limit && (
        <div className="pager">
          <IconButton disabled={page === 0} title="上一页" onClick={() => setPage(page - 1)}>
            <ChevronLeft />
          </IconButton>
          <span>
            {page + 1} / {Math.ceil(log.total / limit)}
          </span>
          <IconButton
            title="下一页"
            disabled={(page + 1) * limit >= log.total}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight />
          </IconButton>
        </div>
      )}
    </>
  )
}
function Assets() {
  const { data, open, refresh, notify, ask, market } = useDesk()
  const { run, busy, error } = useAction()
  return (
    <>
      <div className="table-caption">
        <span>联网更新包含月度标的、持仓和开启跟踪的标的。行情页星标只用于研究。</span>
        <Sync />
      </div>
      <ErrorLine error={error} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>报价跟踪 / 名称</th>
              <th>类别</th>
              <th>报价（原币）</th>
              <th>日期 / 来源</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {data.assets.map((a) => (
              <tr key={a.symbol}>
                <td>
                  <div className="row">
                    <IconButton
                      title={(a.watching ? "取消报价跟踪 " : "跟踪报价 ") + a.symbol}
                      aria-pressed={!!a.watching}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api("assets/" + a.symbol + "/watch", { watching: !a.watching }, "PUT")
                          await refresh()
                          notify(
                            a.watching ? "已取消额外跟踪。持仓和月度标的仍会参与更新。" : "已加入报价跟踪",
                          )
                        })
                      }
                    >
                      <Radio className={a.watching ? "tracking" : ""} />
                    </IconButton>
                    <div>
                      {researchable(a) ? (
                        <button
                          className="asset-market"
                          title={"查看行情 " + a.symbol}
                          onClick={() => market(a.symbol)}
                        >
                          {a.name}
                        </button>
                      ) : (
                        <strong>{a.name}</strong>
                      )}
                      <small>{a.symbol}</small>
                    </div>
                  </div>
                </td>
                <td>
                  {categories[a.category]}
                  <small>{a.online ? "支持行情" : "手动报价"}</small>
                </td>
                <td>
                  {number(a.quote?.price)} {a.currency}
                </td>
                <td>
                  {a.quote?.day || "—"}
                  <small>{a.quote?.source}</small>
                </td>
                <td>
                  <div className="actions">
                    <Button tone="link" onClick={() => open({ name: "quote", symbol: a.symbol })}>
                      报价
                    </Button>
                    <Button
                      disabled={busy}
                      tone="link"
                      onClick={() =>
                        void run(() =>
                          ask({
                            mode: "research",
                            symbols: [a.symbol],
                            question: "核对 " + a.name + " 已有资料",
                          }),
                        )
                      }
                    >
                      研究
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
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
            {provider ? (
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
                      ? "创建后在「配置计划」中绑定实际标的，首次核对时录入余额或持仓。"
                      : "仅添加账户和登录入口，不影响现有计划。新建计划时可再选择这家券商。"}
                </Hint>
              </>
            ) : (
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
function AssetFields({ currency }: { currency?: string }) {
  return (
    <div className="form-grid">
      <Field label="代码">
        <input name="newSymbol" required maxLength={24} placeholder="例 000001.OF 或自定义编号" />
      </Field>
      <Field label="标的名称">
        <input name="newName" required maxLength={60} placeholder="产品全称或简称" />
      </Field>
      <Field label="类别">
        <select name="category" defaultValue="etf">
          <Inputs items={categories} />
        </select>
      </Field>
      <Field label="计价币种">
        {currency ? (
          <input name="currency" readOnly value={currency} />
        ) : (
          <select name="currency">
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
      </Field>
      <Field label="到期日（可选）">
        <input name="maturity" type="date" />
      </Field>
    </div>
  )
}
function assetPayload(f: Record<string, string>) {
  return {
    name: f.newName,
    symbol: f.newSymbol.trim().toUpperCase(),
    category: f.category,
    currency: f.currency,
    maturity: f.maturity || null,
  }
}
function AssetForm() {
  const { busy, error, save } = useAction()
  return (
    <Modal title="添加标的" subtitle="登记到账本并参与报价跟踪，不会新增实际持仓">
      <form className="stack" onSubmit={(e) => void save("assets", assetPayload(form(e)), "已添加标的")}>
        <AssetFields />
        <Hint>
          沪深股票或 ETF 使用 .SH、.SZ 后缀，场外基金使用 .OF，港美股使用
          .HK、.US。理财可使用自定英文代号，按实际净值更新。
        </Hint>
        <Submit busy={busy} error={error}>
          登记标的
        </Submit>
      </form>
    </Modal>
  )
}

function EntryForm({
  order,
  link,
  account,
  symbol,
}: {
  order?: Order
  link?: { strategy_id: string; month: string; revision: string }
  account?: number
  symbol?: string
}) {
  const { data, open, refresh, close, notify } = useDesk()
  const { busy, error, run } = useAction()
  const accounts = data.portfolio.accounts
  const [kind, setKind] = useState((order?.side as string) || (!data.portfolio.count ? "open" : "buy"))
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
function VoidEntry({ entry }: { entry: Entry }) {
  const { busy, error, save } = useAction()
  return (
    <Modal
      title="撤销流水"
      subtitle={entry.day + " · " + kinds[entry.kind] + " · " + (entry.symbol || "现金")}
    >
      <form
        className="stack"
        onSubmit={(e) => void save("entries/" + entry.id + "/void", form(e), "流水已撤销，账本已重新计算")}
      >
        <Hint kind="warn">将重算此后全部持仓和收益，原始记录保留。撤销流水无法撤销机构的真实成交。</Hint>
        <Field label="更正原因">
          <textarea name="reason" required maxLength={300} rows={3} />
        </Field>
        <Submit busy={busy} error={error} danger>
          确认撤销
        </Submit>
      </form>
    </Modal>
  )
}
function QuoteForm({ symbol }: { symbol: string }) {
  const { data, refresh, notify } = useDesk()
  const { busy, error, run, save, setError } = useAction()
  const [marks, setMarks] = useState<Quote[]>([]),
    [voidKey, setVoidKey] = useState<number>()
  const fx = symbol.startsWith("FX.")
  const asset = data.assets.find((a) => a.symbol === symbol)
  useEffect(() => {
    let alive = true
    api<{ marks: Quote[] }>("prices/" + symbol)
      .then((res) => {
        if (alive) setMarks(res.marks)
      })
      .catch((e) => {
        if (alive) setError(err(e))
      })
    return () => {
      alive = false
    }
  }, [symbol, data.status.revision, setError])
  return (
    <Modal
      title={fx ? symbol.slice(3) + " 参考汇率" : asset?.name + " · 报价"}
      subtitle={symbol + " · 同一天手动估值优先于公开报价"}
    >
      <div className="stack">
        {symbol === golden && (
          <Hint>手动估值使用客户赎回价。月度计划需在「核对持仓」中单独核对今日双向报价。</Hint>
        )}
        <form className="stack" onSubmit={(e) => void save("prices", { ...form(e), symbol }, "估值已记录")}>
          <div className="form-grid">
            <Field label="估值日">
              <input type="date" max={data.today} defaultValue={data.today} name="day" required />
            </Field>
            <Amount
              name="price"
              label={fx ? "1 " + symbol.slice(3) + " 折合人民币" : "价格 (" + asset?.currency + ")"}
              positive
              precision={8}
            />
          </div>
          <Field label="数据来源">
            <input name="source" required maxLength={100} placeholder="例：基金公司公布净值" />
          </Field>
          <Submit busy={busy} error={error}>
            记录估值
          </Submit>
        </form>
        <h3>历史报价</h3>
        <div>
          {marks.slice(0, 90).map((q) => (
            <div className="list-row quote-row" key={q.id}>
              <div className="grow">
                <strong>{q.day}</strong>
                <small>
                  {q.url ? <External href={q.url}>{q.source}</External> : q.source} · {time(q.fetched)} 记录
                </small>
              </div>
              <strong>{number(q.price)}</strong>
              {!!q.manual &&
                (voidKey === q.id ? (
                  <Button
                    tone="danger"
                    busy={busy}
                    onClick={() =>
                      void run(async () => {
                        await api("prices/" + q.id + "/void", {})
                        setVoidKey(undefined)
                        await refresh()
                        notify("已撤销手动报价")
                      })
                    }
                  >
                    确认撤销
                  </Button>
                ) : (
                  <IconButton title="撤销手动报价" onClick={() => setVoidKey(q.id)}>
                    <Undo2 />
                  </IconButton>
                ))}
            </div>
          ))}
          {!marks.length && <p className="small">暂无独立报价。</p>}
        </div>
      </div>
    </Modal>
  )
}

interface CsvPreview {
  inserted: number
  skipped: number
  value: D
  preview: { line: number; row: Record<string, string>; new: boolean }[]
  token: string
}
function ImportCsv() {
  const { busy, run, error, setError } = useAction()
  const { close, notify, refresh } = useDesk()
  const [prices, setPrices] = useState(false),
    [text, setText] = useState("")
  const [preview, setPreview] = useState<CsvPreview | null>(null)
  function reset(p: boolean) {
    setPrices(p)
    setPreview(null)
    setText("")
    setError("")
  }
  function load(file?: File) {
    setText("")
    setPreview(null)
    if (!file) return
    void run(async () => {
      if (file.size > 3000000) throw new Error("文件大小超过 3 MB")
      const raw = await file.text()
      setPreview(await api<CsvPreview>("import", { text: raw, prices }))
      setText(raw)
    })
  }
  return (
    <Modal title="导入 CSV" subtitle="使用 UTF-8 编码，先检查变动再确认写入" wide>
      <div className="stack">
        <div className="row spread wrapline">
          <div className="segments">
            <button aria-pressed={!prices} disabled={busy} onClick={() => reset(false)}>
              资金流水
            </button>
            <button aria-pressed={prices} disabled={busy} onClick={() => reset(true)}>
              历史报价
            </button>
          </div>
          <Button
            tone="link"
            onClick={() =>
              void run(() =>
                download(
                  "export?kind=" + (prices ? "prices" : "template"),
                  (prices ? "报价" : "流水") + "模板.csv",
                ),
              )
            }
          >
            <Download />
            下载模板
          </Button>
        </div>
        <Hint>
          {prices
            ? "填写日期、代码、单价和来源。汇率用 FX.USD 等代码表示一外币单位折合人民币。"
            : "按日期先后填写流水。首次出现的账户及标的需提供币种、名称、类别。同一账户下的流水号用于查重。持仓表请在「核对持仓」里导入。"}
        </Hint>
        <label className="button file-button">
          <Upload />
          选择 CSV 文件
          <input
            key={String(prices)}
            type="file"
            accept=".csv,text/csv"
            disabled={busy}
            onChange={(e) => {
              load(e.target.files?.[0])
              e.target.value = ""
            }}
          />
        </label>
        <ErrorLine error={error} />
        {preview && (
          <>
            <strong>
              新增 {preview.inserted} 条，跳过 {preview.skipped} 条 · 导入后资产估值 {money(preview.value)}
            </strong>
            <div className="preview-list">
              {preview.preview.map((x) => (
                <div key={x.line}>
                  <small>
                    第 {x.line} 行 · {x.new ? "新增" : "重复"}
                  </small>
                  {Object.values(x.row).filter(Boolean).join(" · ")}
                </div>
              ))}
            </div>
            <Button
              tone="solid"
              busy={busy}
              disabled={!preview.inserted}
              onClick={() =>
                void run(async () => {
                  const result = await api<CsvPreview>("import", { prices, text, confirm: preview.token })
                  close()
                  notify("已导入 " + result.inserted + " 条记录")
                  await refresh()
                })
              }
            >
              确认导入
            </Button>
          </>
        )}
      </div>
    </Modal>
  )
}
export function LedgerPanel({ panel: p }: { panel: Panel }) {
  switch (p.name) {
    case "newAccount":
      return <AccountForm attach={p.attach} />
    case "rename":
      return <AccountForm id={p.account} />
    case "newAsset":
      return <AssetForm />
    case "entry":
      return <EntryForm account={p.account} order={p.order} link={p.link} symbol={p.symbol} />
    case "void":
      return <VoidEntry entry={p.entry} />
    case "quote":
      return <QuoteForm symbol={p.symbol} />
    case "import":
      return <ImportCsv />
  }
}
