import { useEffect, useState } from "react"
import { ArrowUpRight, ChevronLeft, ChevronRight, LoaderCircle, RefreshCw, Star } from "lucide-react"
import { QuoteHeader, GridLink, QuoteTools, type Reader } from "./QuoteHeader"
import { More } from "../More"
import { studyable } from "./Selection"
import { api, err } from "../core/http"
import { color, money } from "../core/format"
import { ActionGroup, Button, ErrorLine, Hint, IconButton, Modal } from "../ui"
import { Substitute } from "./Substitute"
import { Financials } from "./Financials"
import { Attribution } from "./Attribution"
import type { Study } from "../lab/model"
import { sign, stamp, tone } from "../markets/model"
import {
  groupKey,
  labels,
  printed,
  type ChartData,
  type Column,
  type Ratings,
  type Security,
  type Sync,
} from "./model"
import { ScoreBreakdown, PremiumWarning } from "./Match"
import { type Preferences } from "./preferences"
import { ComparisonChart } from "./ComparisonChart"
import { ComparisonTable } from "./ComparisonTable"

export type Deep = (
  symbols: string[],
  action: "chart" | "lab" | "review" | "stock" | "mixed" | "append",
  config?: Study,
) => void

export interface InspectProps {
  items: Security[]
  all: Map<string, Security>
  metrics?: boolean
  reader?: Reader
  close: () => void
  prefs: Preferences
  ratings: Ratings
  configure: () => void
  deep: Deep
  busy: boolean
  feedback?: React.ReactNode
  sync: Sync
  syncing: boolean
  watch: Set<string>
  star: (r: Security) => void
  peer: (r: Security) => void
  move?: (offset: number) => void
  reload: number
  day: string
  asOf: string
  add: (r: Security) => void
  basket: string[]
}

export function Inspect(p: InspectProps) {
  const { items, prefs, ratings, deep } = p
  const first = items[0],
    single = items.length === 1,
    etf = first.kind === "etf"
  const symbols = items.map((r) => r.symbol)
  const key = symbols.join(",")
  const [charts, store] = useState<ChartData[]>([]),
    [error, fail] = useState("")
  const section = single ? "qa-watch-section" : "qa-compare-section"
  const [tab, choose] = useState<"走势" | "指标" | "净值拆解" | "换标回测" | "财报" | "来源">(
    p.metrics ? "指标" : p.reader && sessionStorage.getItem(section) === "指标" ? "指标" : "走势",
  )
  const [attempt, again] = useState(0)
  const debounce = p.reader ? 68 : 0
  useEffect(() => {
    let done = false
    fail("")
    store([])
    const load = () =>
      void Promise.all(key.split(",").map((s) => api<ChartData>("screen/chart/" + s)))
        .then((rows) => {
          if (rows.some((d, i) => d.item.symbol !== key.split(",")[i]))
            throw new Error("返回的标的与所选代码不一致，请重新读取。")
          if (!done) store(rows)
        })
        .catch((e) => {
          if (!done) fail(err(e))
        })
    const timer = setTimeout(load, debounce)
    return () => {
      done = true
      clearTimeout(timer)
    }
  }, [key, p.reload, attempt, debounce])
  const rows = charts.length ? charts.map((d) => d.item) : items
  const disabled = p.busy || p.syncing
  const canStudy = etf && !items.some((x) => x.cash)
  const missing = charts.filter((d) => !d.chart?.rows.length).map((d) => d.item.symbol)
  const needsHistory = missing.length > 0 && !error
  const showMetrics = tab === "指标" || (tab === "走势" && needsHistory)
  const same = groupKey(first) && items.every((x) => groupKey(x) === groupKey(first))
  const subtitle = single
    ? [first.symbol, first.board, first.currency, first.tracker || first.industry, first.indexCode]
        .filter(Boolean)
        .join(" · ")
    : same
      ? [first.tracker || first.industry, first.indexCode].filter(Boolean).join(" · ")
      : etf
        ? "包含不同跟踪基准或管理方式，需分别核对风险暴露。"
        : "跨行业比较，财务数据需结合行业口径解读。"
  const reader = p.reader
  const more = (
    <>
      {reader && (
        <>
          <Button tone="quiet" onClick={reader.center}>
            数据中心
          </Button>
          <Button tone="quiet" onClick={p.configure}>
            策略偏好
          </Button>
          <Button tone="quiet" disabled={disabled} onClick={() => void p.sync("quotes")}>
            更新{etf ? "ETF" : "股票"}行情
          </Button>
          {single && studyable(first) && !p.basket.includes(first.symbol) && (
            <Button disabled={disabled} tone="quiet" onClick={() => deep(symbols, etf ? "lab" : "mixed")}>
              单独回测
            </Button>
          )}
        </>
      )}
      <Button tone="quiet" disabled={disabled} onClick={() => void p.sync("history", symbols)}>
        <RefreshCw />
        更新所选历史
      </Button>
      {!etf && (
        <Button tone="quiet" disabled={disabled} busy={p.busy} onClick={() => deep(symbols, "stock")}>
          助理复核
        </Button>
      )}
      {items.every(studyable) && (
        <Button disabled={disabled} onClick={() => deep(symbols, "append")}>
          加入股票与 ETF 方案
          <ArrowUpRight />
        </Button>
      )}
      {canStudy && (
        <>
          <Button tone="quiet" disabled={disabled} onClick={() => deep(symbols, "chart")}>
            深度行情
            <ArrowUpRight />
          </Button>
          <Button tone="quiet" disabled={disabled} onClick={() => deep(symbols, "review")}>
            助理复核
          </Button>
          {!reader && single && (
            <Button disabled={disabled} onClick={() => p.add(first)}>
              {p.basket.includes(first.symbol) ? "移出策略" : "加入策略"}
            </Button>
          )}
        </>
      )}

      {reader && !canStudy && (
        <Button tone="quiet" onClick={reader.detail}>
          深度行情
        </Button>
      )}
    </>
  )
  const content = (
    <div className="sc-detail">
      {reader && <QuoteHeader reader={reader} p={p} subtitle={subtitle} />}
      {etf && <PremiumWarning items={rows} prefs={prefs} asOf={p.asOf} day={p.day} configure={p.configure} />}
      {!reader && single && (
        <div className="sc-detail-top">
          <strong>{printed(first, "price")}</strong>
          <b className={tone(first.pct)}>{first.traded === false ? "无成交" : sign(first.pct)}</b>
          <small>{stamp(first.at)}</small>
          <IconButton
            title={p.watch.has(first.symbol) ? "取消自选" : "加入自选"}
            onClick={() => p.star(first)}
          >
            <Star fill={p.watch.has(first.symbol) ? "var(--gold)" : "none"} />
          </IconButton>
          {groupKey(first) && (
            <Button tone="soft" onClick={() => p.peer(first)}>
              {etf ? "比较同指数" : "查看同行"}
            </Button>
          )}
          {p.move && (
            <span className="sc-step">
              <IconButton title="上一只" onClick={() => p.move!(-1)}>
                <ChevronLeft />
              </IconButton>
              <IconButton title="下一只" onClick={() => p.move!(1)}>
                <ChevronRight />
              </IconButton>
            </span>
          )}
        </div>
      )}
      {!reader && single && (
        <div className="sc-quickstats">
          {(etf
            ? ["premium", "cost", "amount", "spread", "size", "r250"]
            : ["pe", "pb", "cap", "amount", "roe", "profitGrowth"]
          ).map((k) => (
            <span key={k}>
              {labels[k as Column]}
              <b>{printed(first, k as Column)}</b>
            </span>
          ))}
        </div>
      )}

      {!etf && rows.some((r) => r.blockVolume) && (
        <p className="sc-footnote">
          {rows
            .filter((r) => r.blockVolume)
            .map(
              (r) =>
                r.name +
                " 快照含大宗交易 " +
                printed(r, "blockVolume") +
                " 股、" +
                money(r.blockAmount) +
                "，剔除后成交额 " +
                money(r.auctionAmount) +
                "。",
            )
            .join("")}
          日线成交量不含上述大宗交易。
        </p>
      )}
      <div className="sc-detail-actions">
        {reader && <GridLink reader={reader} />}

        <div className="sc-switch">
          {(["走势", "指标", "净值拆解", "财报", "换标回测", "来源"] as const)
            .filter(
              (t) =>
                (t !== "财报" || !etf) &&
                (t !== "净值拆解" || canStudy) &&
                (t !== "换标回测" || (canStudy && same && !single)),
            )
            .map((t) => (
              <button
                key={t}
                aria-pressed={tab === t}
                onClick={() => {
                  if (reader) sessionStorage.setItem(section, t)
                  choose(t)
                }}
              >
                {t}
              </button>
            ))}
        </div>

        {reader && <QuoteTools p={p} reader={reader} />}
        {reader ? (
          <More label="更多行情操作">{more}</More>
        ) : (
          <ActionGroup label="更多行情操作" inline maximum={760}>
            {more}
          </ActionGroup>
        )}

        {items.every(studyable) && (!reader || (!single && !p.basket.length)) && (
          <Button
            tone={needsHistory ? "quiet" : "solid"}
            busy={p.busy}
            disabled={disabled}
            onClick={() => deep(symbols, etf ? "lab" : "mixed")}
          >
            {reader ? "全部回测 · " + items.length + " 只" : etf ? "用所选回测" : "带入策略工作台"}
          </Button>
        )}
      </div>
      {!reader && !single && canStudy && (
        <div className="sc-winners">
          <span>策略篮子</span>
          <div className="sc-scroll">
            {items.map((r, i) => (
              <button
                key={r.symbol}
                type="button"
                onClick={() => p.add(r)}
                aria-pressed={p.basket.includes(r.symbol)}
                title={r.symbol}
              >
                <i style={{ background: color(i) }} />
                {r.name} <b>{p.basket.includes(r.symbol) ? "已选" : "＋"}</b>
              </button>
            ))}
          </div>
        </div>
      )}
      {p.feedback}
      {error ? (
        <div className="sc-inline-error">
          <ErrorLine error={error} />
          <Button onClick={() => again((x) => x + 1)}>重新读取</Button>
        </div>
      ) : null}
      {needsHistory && !p.syncing && (showMetrics || tab === "净值拆解") && (
        <div className="sc-load-history">
          <div>
            <b>{single ? "本机还没有这只标的的走势" : "缺少 " + missing.length + " 只标的的日线"}</b>
            <p>
              {missing.join("、")} · {etf ? "同时核对基金费率与净值" : "仅下载所选股票的历史行情"}。
              {tab === "走势" && "可先查看下方指标。"}
            </p>
          </div>
          <Button tone="solid" disabled={disabled} onClick={() => void p.sync("history", missing)}>
            <RefreshCw />
            联网补齐 {missing.length} 只历史
          </Button>
        </div>
      )}
      {tab === "走势" &&
        !error &&
        !needsHistory &&
        (!charts.length ? (
          <div className="sc-empty">
            <LoaderCircle className="spin" />
            读取本机日线
          </div>
        ) : (
          <ComparisonChart key={key} charts={charts} prefs={prefs} reader={reader} />
        ))}
      {showMetrics && (
        <>
          {single && etf && first.peer && (
            <ScoreBreakdown r={first} prefs={prefs} ratings={ratings} day={p.day} asOf={p.asOf} />
          )}
          <ComparisonTable
            key={key}
            items={rows}
            testOne={single ? undefined : (r) => void deep([r.symbol], etf ? "lab" : "mixed")}
            disabled={disabled}
            prefs={prefs}
            ratings={ratings}
            configure={p.configure}
            day={p.day}
            asOf={p.asOf}
          />
        </>
      )}
      {tab === "换标回测" &&
        same &&
        canStudy &&
        !single &&
        (p.basket.some((s) => p.all.get(s)?.kind === "stock") ? (
          <Hint kind="warn">
            换标回测仅支持纯 ETF 组合。要保留股票，请从底部的待回测列表运行股基混合回测。
          </Hint>
        ) : (
          <Substitute p={p} />
        ))}
      {tab === "财报" && !etf && charts.length > 0 && (
        <Financials charts={charts} sync={p.sync} busy={disabled} />
      )}
      {tab === "净值拆解" && canStudy && charts.length > 0 && <Attribution charts={charts} />}
      {["财报", "净值拆解"].includes(tab) && !error && !charts.length && (
        <div className="sc-empty" role="status">
          读取比较资料…
        </div>
      )}
      {tab === "来源" &&
        charts.map(({ item: r, sources, chart }) => (
          <div className="sc-citation" key={r.symbol}>
            <h3>{r.full || r.company || r.name}</h3>
            <p>
              {r.symbol} · {r.listed} 上市 · {r.manager || r.sector} {r.area}
            </p>
            {etf && (
              <p>
                交易所跟踪代码 {r.rawIndex || "未列"} · 基金披露 {r.profileTracker || "未列"} · 资料读取{" "}
                {stamp(r.profileRead)}
              </p>
            )}
            <p>
              快照 {stamp(r.at)}，读取 {stamp(r.quoteRead)} · {r.currency}
              {r.amountIssue ? " · 成交额与价量区间不一致，隐藏量额相关字段" : ""}
            </p>
            {r.blockAmount && (
              <p>
                大宗交易量额核对使用 {stamp(r.blockAt ?? r.at)} 快照，读取 {stamp(r.blockRead ?? r.quoteRead)}
                。
              </p>
            )}
            <p>
              {r.start
                ? r.start + " 至 " + r.end + " · " + r.count + " 个交易日 · 读取 " + stamp(r.historyRead)
                : "尚无历史数据"}
              {r.volumeChecks ? " · " + r.volumeChecks + " 日成交量经" + r.volumeSource + "核对" : ""}
              {r.skipped ? " · 跳过 " + r.skipped + " 日零量记录" : ""}
              {r.unpaired ? " · " + r.unpaired + " 日净值变动待核对，未用于折溢价" : ""}
              {chart?.quoteDays?.length
                ? " · 含 " + chart.quoteDays.length + " 个收盘快照日，回测前需更新所选历史"
                : ""}
            </p>
            {r.navDay && (
              <p>
                净值截至 {r.navDay} · 读取 {stamp(r.navRead)} · 折算日剔除净值
              </p>
            )}
            {r.period && (
              <p>
                业绩报表 {r.period} · 公告 {r.published} · {r.industry}
              </p>
            )}
            {r.valueDay && (
              <p>
                指数估值 {r.indexTitle} · {r.valueBasis} · {r.valueDay} · 读取 {stamp(r.valueRead)}
              </p>
            )}
            {Object.entries(sources).map(([title, href]) => (
              <a key={title} href={href} target="_blank" rel="noreferrer">
                {title}
                <ArrowUpRight />
              </a>
            ))}
          </div>
        ))}
      {items.some((r) => r.returnIssue || r.amountIssue) && (
        <Hint kind="warn">
          {items
            .filter((r) => r.returnIssue || r.amountIssue)
            .map((x) => x.symbol + " " + (x.returnIssue || "成交额与量价范围不符，已留空"))
            .join("。")}
        </Hint>
      )}
    </div>
  )
  return reader ? (
    content
  ) : (
    <Modal
      title={single ? first.name : (etf ? "ETF 横向对比" : "股票横向对比") + " · " + items.length + " 只"}
      onDismiss={p.close}
      wide
      subtitle={subtitle}
    >
      {content}
    </Modal>
  )
}
