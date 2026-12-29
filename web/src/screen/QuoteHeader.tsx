import { Check, ChevronLeft, GitCompareArrows, ListFilter, Plus, Star, X } from "lucide-react"
import { color } from "../core/format"
import { Button, IconButton } from "../ui"
import { stamp, tone } from "../markets/model"
import type { InspectProps } from "./Detail"
import { studyable } from "./Selection"
import { age, groupKey, iso, labels, printed, type Column, type Security } from "./model"

export type Reader = {
  compare: (row: Security) => void
  comparing: boolean
  peerCount: number
  back?: () => void
  center: () => void
  detail: () => void
  grid: () => void
}
export function QuoteHeader({ p, reader, subtitle }: { p: InspectProps; reader: Reader; subtitle: string }) {
  const { items, basket } = p
  const first = items[0],
    single = items.length === 1,
    etf = first.kind === "etf"
  const starred = p.watch.has(first.symbol)
  const overdue = age(p.day, p.asOf) > 4
  const stale = items.filter((r) => !r.at || iso(r.at) !== p.asOf || r.price == null)
  const incomplete = items.some((r) => r.traded && r.end && r.end !== iso(r.at))
  return (
    <>
      <div className="quote-heading">
        <div className="quote-title">
          <div>
            <h2 title={single ? first.full || first.company : undefined}>
              {single ? first.name : etf ? "ETF 对比" : "股票对比"}
            </h2>
            {single && (
              <IconButton
                title={starred ? "取消自选" : "加入自选"}
                aria-pressed={starred}
                onClick={() => p.star(first)}
              >
                <Star fill={starred ? "currentColor" : "none"} className={starred ? "sc-favorite" : ""} />
              </IconButton>
            )}
          </div>
          <p>
            {subtitle}
            {single && reader.peerCount > 1 && !reader.comparing && (
              <button onClick={() => p.peer(first)}>
                {etf ? "同指数" : "同行"} {reader.peerCount}
              </button>
            )}
          </p>
        </div>
        {single && (
          <div className="quote-last" aria-live="polite" aria-atomic="true">
            <div>
              <b>{printed(first, "price")}</b>
              <strong className={first.traded === false ? "" : tone(first.pct)}>
                {first.traded === false ? "无成交" : printed(first, "pct")}
              </strong>
            </div>
            <button onClick={reader.center}>{stamp(first.at)} · 快照</button>
          </div>
        )}
        {!single && (
          <Button tone="link" onClick={p.close}>
            结束对比
          </Button>
        )}
      </div>
      {reader.comparing && (
        <div className="quote-actions choosing">
          {single ? (
            <>
              <Button tone="link" onClick={p.close}>
                <ChevronLeft />
                结束对比
              </Button>
              <span>在列表中再选一只{etf ? " ETF" : "股票"}，最多 6 只</span>
            </>
          ) : (
            <>
              {items.some(studyable) && <b className="quote-pick-label">点 ＋ 加入待回测</b>}
              {items.map((r, i) => (
                <span key={r.symbol} className="quote-pick">
                  <button
                    aria-label={
                      (basket.includes(r.symbol) ? "移出" : "加入") + "待回测 " + r.symbol + " " + r.name
                    }
                    title={r.symbol + " · " + (basket.includes(r.symbol) ? "从待回测移除" : "加入待回测")}
                    disabled={!studyable(r)}
                    onClick={() => p.add(r)}
                    aria-pressed={basket.includes(r.symbol)}
                  >
                    <i style={{ background: color(i) }} />
                    {r.name}
                    {studyable(r) && (basket.includes(r.symbol) ? <Check /> : <Plus />)}
                  </button>
                  <IconButton title={"从对比移除 " + r.symbol} onClick={() => reader.compare(r)}>
                    <X />
                  </IconButton>
                </span>
              ))}
            </>
          )}
        </div>
      )}
      {(overdue || stale.length > 0 || incomplete) && (
        <button type="button" className="quote-caution" onClick={reader.center}>
          {[
            !p.asOf ? "未读取快照" : overdue ? "快照超过 4 天" : "",
            stale.length ? stale.map((r) => r.symbol).join("、") + " 缺最新快照" : "",
            incomplete ? "日线与报价日期不一致" : "",
          ]
            .filter(Boolean)
            .join(" · ")}{" "}
          · 查看数据
        </button>
      )}
    </>
  )
}

export function GridLink({ reader }: { reader: Reader }) {
  return reader.back ? (
    <Button tone="link" onClick={reader.back}>
      <ChevronLeft />
      返回
    </Button>
  ) : (
    <Button tone="quiet" onClick={reader.grid}>
      <ListFilter />
      筛选表
    </Button>
  )
}
export function QuoteTools({ p, reader }: { p: InspectProps; reader: Reader }) {
  const first = p.items[0]
  if (p.items.length > 1) return null
  const checked = p.basket.includes(first.symbol)
  return (
    <>
      {!reader.comparing && (
        <Button tone="quiet" onClick={() => reader.compare(first)}>
          <GitCompareArrows />
          对比
        </Button>
      )}
      {studyable(first) && (
        <Button tone={checked ? "soft" : "quiet"} aria-pressed={checked} onClick={() => p.add(first)}>
          {checked ? <Check /> : <Plus />}
          {checked ? "已加入" : "加入回测"}
        </Button>
      )}
    </>
  )
}

const fund: Column[] = [
  "amount",
  "volume",
  "spread",
  "cost",
  "size",
  "med20",
  "premium",
  "pair",
  "pairDay",
  "indexPE",
  "indexPB",
  "indexYield",
]
const stock: Column[] = [
  "amount",
  "volume",
  "turnover",
  "pe",
  "pb",
  "cap",
  "roe",
  "profitGrowth",
  "salesGrowth",
  "grossMargin",
  "eps",
  "cashPerShare",
]
export function QuoteFacts({ row, reader }: { row: Security; reader: Reader }) {
  const etf = row.kind === "etf"
  const category = groupKey(row)
  return (
    <section className="quote-facts" aria-label="行情摘要">
      <dl>
        {(etf ? fund : stock).map((k) => (
          <div key={k}>
            <dt>{labels[k]}</dt>
            <dd>{printed(row, k)}</dd>
          </div>
        ))}
      </dl>
      <p>
        {etf
          ? [
              row.valueDay ? "指数估值 " + row.valueDay : "暂无指数估值日期",
              row.sizeDay && "规模 " + row.sizeDay,
              "参考净值可能滞后",
            ]
              .filter(Boolean)
              .join(" · ")
          : row.period
            ? "报告期 " + row.period + " · 公告日 " + (row.published ?? "未知") + " · ROE 为累计值"
            : "暂无财报日期"}
        {category && reader.peerCount > 1 && " · 同类 " + reader.peerCount + " 只"}
      </p>
    </section>
  )
}
