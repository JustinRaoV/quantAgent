import { useInspector } from "../Inspector"
import { useState } from "react"
import { CalendarDays, ChevronRight, FileText, Heart, NotebookPen, Search, Plus, Target } from "lucide-react"
import { money, pct } from "../core/format"
import { type Note } from "../data"
import { Button, Empty, Header, useDesk } from "../ui"
import { HistoryList } from "../plans/History"
import { labels, NoteCard } from "./Notes"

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
