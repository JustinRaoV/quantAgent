import type { JournalDialog } from "./app/panels"
import { AccessSettings } from "./app/AccessSettings"
import { useInspector } from "./Inspector"
import { useEffect, useState } from "react"
import {
  Archive,
  ArrowRight,
  Bell,
  BookOpenCheck,
  CalendarDays,
  Check,
  ChevronRight,
  ClipboardList,
  Database,
  Download,
  FileClock,
  FileText,
  HardDrive,
  Heart,
  NotebookPen,
  Search,
  Plus,
  ShieldCheck,
  Target,
} from "lucide-react"
import { api, download, err } from "./core/http"
import { form, money, pct, time } from "./core/format"
import { type Note } from "./data"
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
  Modal,
  Submit,
  useAction,
  useDesk,
} from "./ui"
import { HistoryList } from "./plans/History"
import {
  currentDensity,
  currentRise,
  setDensity,
  setRise,
  setTheme,
  useTheme,
  type Density,
  type Rise,
} from "./theme"

const labels: Record<string, string> = {
  decision: "投资决定",
  preference: "投资偏好",
  evidence: "研究资料",
  archive: "旧版记录",
}
export function Journal() {
  const { data, open } = useDesk()
  const pane = useInspector({
    id: "journal",
    label: "目标与调仓历史",
    main: 510,
    min: 294,
    max: 480,
    initial: 328,
    breakpoint: 980,
  })
  const [order, orderBy] = useState("recent")
  const [filter, setFilter] = useState("all")
  const [query, setQuery] = useState("")
  const due = data.notes.filter((n) => n.due).length
  const notes = data.notes.filter(
    (n) =>
      (filter === "all" || (filter === "due" ? n.due : n.kind === filter)) &&
      [n.content, n.symbol, n.outcome, n.context.strategy_name, n.context.month]
        .join(" ")
        .toLowerCase()
        .includes(query.trim().toLowerCase()),
  )
  if (order === "review") {
    const next = (n: Note) => (n.closed || !n.review ? "9999-12-31" : n.review)
    notes.sort((a, b) => next(a).localeCompare(next(b)) || b.created.localeCompare(a.created))
  } else if (order === "early") notes.sort((a, b) => a.created.localeCompare(b.created))
  function start(kind: string) {
    open({ name: "note", kind })
  }
  const policy = data.portfolio.policy
  return (
    <>
      <Header title="投资记录">
        {due > 0 && (
          <Button
            tone="soft"
            onClick={() => {
              setQuery("")
              setFilter("due")
            }}
          >
            <CalendarDays />
            待复核 {due}
          </Button>
        )}
        <Button tone="solid" onClick={() => open({ name: "note" })}>
          <Plus />
          新增记录
        </Button>
        {pane.toggle}
      </Header>
      <div className="journal-grid" {...pane.layout}>
        <section className="card notebook">
          <div className="card-header">
            <div className="tabs">
              {Object.entries({
                all: "全部",
                ...labels,
                ...(due || filter === "due" ? { due: "到期复核" } : {}),
              })
                .filter(([k]) => k !== "archive" || data.notes.some((n) => n.kind === "archive"))
                .map(([k, v]) => (
                  <button key={k} aria-pressed={filter === k} onClick={() => setFilter(k)}>
                    {v}
                  </button>
                ))}
            </div>
          </div>
          {data.notes.length > 0 && (
            <div className="journal-tools">
              <div className="note-search">
                <Search />
                <input
                  value={query}
                  type="search"
                  aria-label="搜索投资记录"
                  placeholder="查找标的、理由或复核结论"
                  onChange={(e) => setQuery(e.target.value)}
                />
              </div>
              <select aria-label="记录排序" value={order} onChange={(e) => orderBy(e.target.value)}>
                <option value="recent">最近记录</option>
                <option value="early">最早记录</option>
                <option value="review">按待复核日期</option>
              </select>
              <small aria-live="polite">{notes.length} 条</small>
            </div>
          )}
          {notes.length ? (
            notes.map((n) => <NoteCard note={n} key={n.id} />)
          ) : data.notes.length > 0 ? (
            <Empty
              title="没有符合条件的记录"
              action={
                <Button
                  onClick={() => {
                    setFilter("all")
                    setQuery("")
                  }}
                >
                  查看全部记录
                </Button>
              }
            />
          ) : (
            <div className="journal-start">
              <h2>记下判断，留待复核</h2>
              <p>研究助理会按相关性查找你确认过的记录。</p>
              <div>
                {(
                  [
                    ["decision", "记录投资决定", "判断依据、复核日期和结论", NotebookPen],
                    ["preference", "记录投资偏好", "期限、风险承受能力和现金需求", Heart],
                    ["evidence", "保存研究资料", "回测、公告或原始数据来源", FileText],
                  ] as const
                ).map(([kind, title, text, Icon]) => (
                  <button key={kind} onClick={() => start(kind)}>
                    <Icon />
                    <span>
                      <b>{title}</b>
                      <small>{text}</small>
                    </span>
                    <ChevronRight />
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
        {pane.divider}
        <aside className="stack desk-companion" aria-label="目标与调仓历史">
          <section className="card side-panel">
            <h2>
              <Target />
              个人目标
            </h2>
            {policy.goal ? (
              <>
                <strong>
                  {policy.label || "资产目标"} · {money(policy.goal)}
                </strong>
                <p className="small">
                  {policy.deadline && "截至 " + policy.deadline + " · "}账本进度{" "}
                  {data.portfolio.count ? pct(data.portfolio.goal_pct) : "待建账"}
                </p>
                {data.portfolio.goal_pct != null && (
                  <progress
                    aria-label="目标完成进度"
                    max="100"
                    value={Math.max(0, Number(data.portfolio.goal_pct))}
                  />
                )}
              </>
            ) : (
              <p className="small">可以指定资产目标、现金储备、单一标的上限和回撤提醒。</p>
            )}
            {(policy.reserve || policy.drawdown || policy.cap) && (
              <dl className="personal-limits">
                {policy.reserve && (
                  <div>
                    <dt>保留现金</dt>
                    <dd>{money(policy.reserve)}</dd>
                  </div>
                )}
                {policy.cap && (
                  <div>
                    <dt>单一标的上限</dt>
                    <dd>{pct(policy.cap)}</dd>
                  </div>
                )}
                {policy.drawdown && (
                  <div>
                    <dt>回撤提醒</dt>
                    <dd>{pct(policy.drawdown)}</dd>
                  </div>
                )}
              </dl>
            )}
            {(policy.horizon || policy.risk) && (
              <p>
                {policy.horizon} {policy.risk}
              </p>
            )}
            <Button tone="link" onClick={() => open({ name: "policy" })}>
              编辑目标与风险
              <ChevronRight />
            </Button>
          </section>
          <section className="card side-panel">
            <h2>
              <CalendarDays />
              调仓历史
            </h2>
            <HistoryList all />
          </section>
        </aside>
      </div>
    </>
  )
}
function NoteCard({ note: n }: { note: Note }) {
  const { data, open, viewRun, refresh, notify } = useDesk()
  const linked = data.months.find(
    (m) =>
      m.plan.month === n.context.month &&
      (m.plan.strategy_id || "main") === (n.context.strategy_id || "main"),
  )
  const { busy, run, error } = useAction()
  const [archiving, setArchiving] = useState(false)
  const Icon = n.kind === "decision" ? ClipboardList : n.kind === "preference" ? Heart : FileText
  return (
    <article className="note">
      <div className="row spread wrapline">
        <span className="row">
          <Icon />
          <strong>{labels[n.kind]}</strong>
          {n.symbol && <span className="pill">{n.symbol}</span>}
          {n.context.strategy_name && <span className="pill">{n.context.strategy_name}</span>}
        </span>
        <small>{n.context.source_day || n.created.slice(0, 4) + "-" + time(n.created)}</small>
      </div>
      <p className="pre">{n.content}</p>
      {n.context.url && <External href={n.context.url}>查看原始资料</External>}
      {n.outcome ? (
        <Hint kind="good">
          <strong>已复核 · {time(n.closed)}</strong>
          <p className="pre">{n.outcome}</p>
        </Hint>
      ) : n.review ? (
        <span className={"pill " + (n.due ? "warn" : "")}>
          {n.review} {n.due ? "待复核" : "复核"}
        </span>
      ) : null}
      {n.context.price_change != null && (
        <p className="small">记录以来的报价变化 {pct(n.context.price_change)}，未含分红、费用和个人交易。</p>
      )}
      <div className="actions">
        {linked && (
          <Button tone="link" onClick={() => open({ name: "month", item: linked })}>
            {linked.plan.month} 调仓清单
            <ArrowRight />
          </Button>
        )}
        {n.run_id && (
          <Button tone="link" onClick={() => viewRun(n.run_id)}>
            关联研究
            <ArrowRight />
          </Button>
        )}
        {n.kind === "decision" && !n.closed && (
          <Button tone="soft" onClick={() => open({ name: "reviewNote", note: n })}>
            <BookOpenCheck />
            记录复核
          </Button>
        )}
        {archiving ? (
          <>
            <Button tone="quiet" onClick={() => setArchiving(false)}>
              取消
            </Button>
            <Button
              busy={busy}
              onClick={() =>
                void run(async () => {
                  await api("notes/" + n.id + "/archive", {})
                  await refresh()
                  notify("已归档，不再用于后续研究")
                })
              }
            >
              确认归档并停止引用
            </Button>
          </>
        ) : (
          <IconButton title="归档此记录" onClick={() => setArchiving(true)}>
            <Archive />
          </IconButton>
        )}
      </div>
      <ErrorLine error={error} />
    </article>
  )
}
function NoteForm({
  id,
  symbol,
  content,
  defaultKind,
}: {
  id?: string
  symbol?: string
  content?: string
  defaultKind?: string
}) {
  const { data } = useDesk()
  const [kind, setKind] = useState(defaultKind ?? (content ? "evidence" : "decision"))
  const { busy, error, save } = useAction()
  return (
    <Modal
      title="新增投资记录"
      subtitle={id ? "将关联当前研究，之后可以回看原始依据" : "只保存你确认的内容，在本机研究时按相关性引用"}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          const f = form(e)
          void save(
            "notes",
            {
              kind,
              content: f.content,
              symbol: f.symbol || null,
              review: f.review || null,
              source_day: f.source_day || null,
              url: f.url || null,
              run_id: id || null,
            },
            "记录已保存",
          )
        }}
      >
        <div className="segments">
          {["decision", "preference", "evidence"].map((k) => (
            <button type="button" key={k} aria-pressed={k === kind} onClick={() => setKind(k)}>
              {labels[k]}
            </button>
          ))}
        </div>
        <Field label="内容">
          <textarea
            name="content"
            defaultValue={content}
            required
            maxLength={3000}
            rows={5}
            placeholder={
              kind === "decision"
                ? "我决定怎样做，基于什么证据，什么情况会让我改变判断？"
                : kind === "preference"
                  ? "投资期限、现金需求或风险偏好"
                  : "摘录事实并注明来源"
            }
          />
        </Field>
        <Field label="关联标的（可选）">
          <select name="symbol" defaultValue={symbol || ""}>
            <option value="">整个组合</option>
            {data.assets.map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.name} · {a.symbol}
              </option>
            ))}
          </select>
        </Field>
        {kind === "decision" && (
          <Field label="复核日（可选）">
            <input type="date" name="review" />
          </Field>
        )}
        {kind === "evidence" && (
          <>
            <Field label="资料日期">
              <input type="date" required name="source_day" max={data.today} defaultValue={data.today} />
            </Field>
            <Field label="原文链接（可选）">
              <input type="url" name="url" placeholder="https://" />
            </Field>
          </>
        )}
        <Submit busy={busy} error={error}>
          保存记录
        </Submit>
      </form>
    </Modal>
  )
}
function ReviewForm({ note }: { note: Note }) {
  const { busy, error, save } = useAction()
  return (
    <Modal title="复核投资决定">
      <form
        className="stack"
        onSubmit={(e) => void save("notes/" + note.id + "/review", form(e), "已保存复核结论")}
      >
        <p className="panel-surface pre">{note.content}</p>
        <Field label="复核结论">
          <textarea
            name="outcome"
            rows={5}
            maxLength={2400}
            required
            placeholder="哪些预期成立，哪些需要修正？"
          />
        </Field>
        <Submit busy={busy} error={error}>
          完成复核
        </Submit>
      </form>
    </Modal>
  )
}
function PolicyForm() {
  const { data } = useDesk()
  const { busy, error, save } = useAction()
  const p = data.portfolio.policy
  return (
    <Modal title="目标与风险提醒" subtitle="应用于整个账本。月度调仓只使用各参与账户指定的可用资金。">
      <form
        className="stack"
        onSubmit={(e) => {
          const f = form(e)
          void save(
            "policy",
            {
              ...p,
              ...f,
              goal: f.goal || null,
              deadline: f.deadline || null,
              cap: f.cap || null,
              reserve: f.reserve || null,
              drawdown: f.drawdown || null,
            },
            "已保存个人目标",
            "PUT",
          )
        }}
      >
        <Field label="目标名称">
          <input defaultValue={p.label} name="label" maxLength={60} placeholder="可选" />
        </Field>
        <div className="form-grid">
          <Amount
            name="goal"
            label="目标金额 (¥)"
            value={p.goal}
            required={false}
            positive
            placeholder="未设置"
          />
          <Field label="目标日期">
            <input type="date" name="deadline" defaultValue={p.deadline || ""} />
          </Field>
          <Amount name="cap" label="单一标的上限 (%)" value={p.cap} required={false} placeholder="未设置" />
          <Amount
            name="drawdown"
            label="回撤提醒阈值 (%)"
            value={p.drawdown}
            required={false}
            placeholder="未设置"
          />
        </div>
        <Amount
          name="reserve"
          label="现金储备提醒线 (¥)"
          value={p.reserve}
          required={false}
          placeholder="未设置"
          hint="仅提醒。要预留现金，请在核对持仓时从纳入的可用现金中扣除。"
        />
        <Field label="投资期限">
          <input name="horizon" defaultValue={p.horizon} maxLength={150} />
        </Field>
        <Field label="风险偏好与个人约束">
          <textarea name="risk" defaultValue={p.risk} maxLength={250} rows={3} />
        </Field>
        <Submit busy={busy} error={error}>
          保存目标
        </Submit>
      </form>
    </Modal>
  )
}

function Alerts() {
  const { data, viewRun, navigate, refresh, switchStrategy } = useDesk()
  const { error, run, busy } = useAction()
  return (
    <Modal title="提醒" subtitle="仅保留仍需关注的情况，条件解除后自动收起">
      {data.alerts.length ? (
        <div className="stack">
          {data.alerts.map((x) => (
            <div className="alert" key={x.id}>
              <div className="row spread">
                <h3 className="row">
                  <Bell />
                  {x.title}
                </h3>
                {!x.seen && <span className="pill warn">未读</span>}
              </div>
              <p>{x.body}</p>
              <div className="row spread">
                <small>{time(x.updated)}</small>
                <div className="actions">
                  {!x.seen && (
                    <Button
                      tone="quiet"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api("alerts/" + x.id + "/seen", {})
                          await refresh()
                        })
                      }
                    >
                      <Check />
                      已读
                    </Button>
                  )}
                  <Button
                    tone="link"
                    onClick={() =>
                      x.run_id
                        ? viewRun(x.run_id)
                        : x.key.startsWith("month:")
                          ? void switchStrategy(x.key.split(":").length === 3 ? x.key.split(":")[1] : "main")
                          : navigate(x.key.startsWith("review:") ? "投资记录" : "账户持仓")
                    }
                  >
                    查看
                    <ChevronRight />
                  </Button>
                </div>
              </div>
            </div>
          ))}
          <ErrorLine error={error} />
        </div>
      ) : (
        <Empty title="暂无待处理提醒" />
      )}
    </Modal>
  )
}
function Appearance() {
  const mode = useTheme()
  return (
    <section className="preferences" aria-labelledby="appearance-title">
      <h3 id="appearance-title">外观</h3>
      <div className="theme-choices" role="group" aria-label="工作台外观">
        {(
          [
            ["light", "浅色"],
            ["dark", "深色"],
            ["system", "跟随系统"],
          ] as const
        ).map(([key, label]) => (
          <button type="button" key={key} aria-pressed={mode === key} onClick={() => setTheme(key)}>
            <span className={"theme-sample " + key} aria-hidden="true">
              <i />
              <i />
            </span>
            {label}
          </button>
        ))}
      </div>
      <label className="row">
        涨跌配色
        <select defaultValue={currentRise()} onChange={(e) => setRise(e.target.value as Rise)}>
          <option value="red">红涨绿跌</option>
          <option value="green">绿涨红跌</option>
        </select>
      </label>
      <label className="row">
        表格密度
        <select defaultValue={currentDensity()} onChange={(e) => setDensity(e.target.value as Density)}>
          <option value="regular">标准</option>
          <option value="compact">紧凑</option>
        </select>
      </label>
    </section>
  )
}

function Settings() {
  const { data, open, refresh } = useDesk()
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  const s = data.status
  return (
    <Modal title="设置与备份" subtitle={"QuantAgent " + s.version + " · 个人账本"}>
      <div className="stack">
        <section className="panel-surface stack tight">
          <h3 className="row">
            <ShieldCheck />
            本机状态
          </h3>
          <p>{s.model || "本地工具模式，未启用语言模型"}</p>
          <small>
            任务检查 {time(s.last_tick)} · {s.worker && !s.clock_error ? "服务运行中" : "请检查本机服务"}
          </small>
          <small>
            {s.container ? "Docker 本地部署" : "仅监听 127.0.0.1"} ·
            账户通过官方渠道登录，尚未授权持仓直读和自动下单。
          </small>
          {!s.preview && <AccessSettings />}
        </section>
        <Appearance />
        <div className="stack tight">
          <h3 className="row">
            <Database />
            账本与备份
          </h3>
          <p className="small selectable">{s.directory}</p>
          <p className="small">
            SQLite 备份包含账户、持仓、流水、调仓计划、策略与组合参数、研究和个人记录。日线、净值和估值另存于
            history 和 market 目录，恢复后可重新获取。备份文件未单独加密，请保存在私有位置。
          </p>
          <div className="actions">
            <Button
              tone="solid"
              busy={busy}
              onClick={() =>
                void run(async () => {
                  await download("backup", "QuantAgent-" + data.today + ".sqlite3")
                  setDone(true)
                  await refresh()
                })
              }
            >
              <HardDrive />
              下载完整备份
            </Button>
            <Button
              disabled={busy}
              onClick={() => void run(() => download("export", "流水-" + data.today + ".csv"))}
            >
              <Download />
              导出流水
            </Button>
          </div>
          <small>
            {done
              ? "已生成备份，请确认文件保存完成。"
              : s.backup
                ? "最近生成 " + time(s.backup)
                : "还没有从工作台生成过备份。"}
          </small>
          <ErrorLine error={error} />
        </div>
        <div className="stack tight settings-list">
          <Button onClick={() => open({ name: "policy" })}>
            <Target />
            目标与风险提醒
            <ChevronRight />
          </Button>
          <Button onClick={() => open({ name: "import" })}>
            <FileText />
            导入 CSV 数据
            <ChevronRight />
          </Button>
          <Button onClick={() => open({ name: "log" })}>
            <FileClock />
            查看变更记录
            <ChevronRight />
          </Button>
        </div>
      </div>
    </Modal>
  )
}
function AuditLog() {
  const [events, setEvents] = useState<{ id: number; action: string; ts: string; detail: string }[]>([])
  const [error, setError] = useState("")
  useEffect(() => {
    api<typeof events>("log")
      .then(setEvents)
      .catch((e) => setError(err(e)))
  }, [])
  return (
    <Modal title="变更记录" subtitle="最近 150 次账本及配置变更">
      <ErrorLine error={error} />
      {events.map((x) => (
        <div className="list-row" key={x.id}>
          <strong>{x.action}</strong>
          <small className="grow">#{x.id}</small>
          <span>
            {x.ts.slice(0, 4)}-{time(x.ts)}
          </span>
        </div>
      ))}
    </Modal>
  )
}
export function GeneralPanel({ panel: p }: { panel: JournalDialog }) {
  switch (p.name) {
    case "alerts":
      return <Alerts />
    case "note":
      return <NoteForm id={p.run} symbol={p.symbol} content={p.content} defaultKind={p.kind} />
    case "reviewNote":
      return <ReviewForm note={p.note} />
    case "policy":
      return <PolicyForm />
    case "settings":
      return <Settings />
    case "log":
      return <AuditLog />
  }
}
