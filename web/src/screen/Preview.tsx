import { useEffect, useMemo, useState } from "react"
import { ArrowUpRight, LoaderCircle, RotateCcw, Star } from "lucide-react"
import { api } from "../core/http"
import { Button, IconButton } from "../ui"
import { Interactive } from "../markets/Interactive"
import { tone } from "../markets/model"
import { pricePlot, ranges, type Zoom } from "../markets/plot"
import { adapt } from "./chart"
import { iso, labels, printed, type ChartData, type Column, type Security } from "./model"

type Snapshot = {
  row: Security
  asOf: string
  starred: boolean
  star: () => void
  open: () => void
  history?: (symbol: string) => void
  months: number
  period: (m: number) => void
}

function MiniChart({
  row,
  months,
  period,
  history,
}: Pick<Snapshot, "row" | "months" | "period" | "history">) {
  const [zoom, select] = useState<Zoom | null>(null)
  const [loaded, put] = useState<{ source: Security; data?: ChartData }>()
  // Only fetch local history when the selection settles. Never show a late
  // response for another security, or a quote from the previous refresh.
  useEffect(() => {
    let alive = true
    const timer = window.setTimeout(() => {
      api<ChartData>("screen/chart/" + row.symbol)
        .then((data) => {
          if (alive) put({ source: row, data: data.item.symbol === row.symbol ? data : undefined })
        })
        .catch(() => {
          if (alive) put({ source: row })
        })
    }, 90)
    return () => {
      alive = false
      window.clearTimeout(timer)
    }
  }, [row])
  const live = loaded?.source === row ? loaded : null
  const data = live?.data
  const chart = useMemo(() => {
    if (!data?.chart?.rows.length) return null
    const plot = pricePlot({ bars: adapt(data).bars, item: {} }, "price", months, zoom)
    plot.volumeUnit = row.kind === "etf" ? "份" : "股"
    return plot.days.length ? plot : null
  }, [data, months, zoom, row.kind])
  return (
    <div className="sc-peek-curve">
      {chart && (
        <div className="segments" role="group" aria-label="预览周期">
          {ranges
            .filter(([n]) => n !== 36 && n !== 60)
            .map(([n, label]) => (
              <button
                key={n}
                aria-label={"预览 " + label}
                aria-pressed={!zoom && n === months}
                onClick={() => {
                  period(n)
                  select(null)
                }}
              >
                {label}
              </button>
            ))}
          {zoom && (
            <IconButton title="恢复预览范围" onClick={() => select(null)}>
              <RotateCcw />
            </IconButton>
          )}
        </div>
      )}
      {chart ? (
        <>
          <Interactive data={chart} candles={false} zoom={select} tall={false} />
          <p className="sc-peek-range">
            <span>
              {chart.days[0]} 至 {chart.days.at(-1)}
            </span>{" "}
            <span>未复权 · 日线</span>
          </p>
        </>
      ) : (
        <div className="sc-peek-empty" role="status">
          {!live ? (
            <>
              <LoaderCircle className="spin" />
              读取日线
            </>
          ) : data ? (
            <>
              <b>还没有这只标的的日线</b>
              <Button tone="soft" disabled={!history} onClick={() => history?.(row.symbol)}>
                联网补齐 {row.symbol} 走势
              </Button>
            </>
          ) : (
            "未能读取本机日线，可打开详情重试"
          )}
        </div>
      )}
    </div>
  )
}

const fund: Column[] = ["amount", "cost", "premium", "iopv", "indexPE", "indexPB"]
const stock: Column[] = ["amount", "turnover", "pe", "pb", "roe", "profitGrowth"]
export function Preview({ row: r, asOf, star, starred, open, months, period, history }: Snapshot) {
  const etf = r.kind === "etf"
  const warning = !r.price
    ? "快照缺少价格"
    : !r.at || iso(r.at) !== asOf
      ? "非最新行情"
      : r.amountIssue
        ? "量额异常"
        : r.blockVolume
          ? "含大宗交易"
          : ""
  const category = etf ? r.tracker : r.industry
  return (
    <aside className="sc-peek" aria-label="行情预览" tabIndex={0}>
      <div className="sc-peek-head">
        <div>
          <h2 title={r.full || r.company || r.name}>{r.name}</h2>
          <p title={category}>
            {r.symbol}
            {category && " · " + category}
          </p>
        </div>
        <IconButton
          title={starred ? "从自选移除当前标的" : "将当前标的加入自选"}
          aria-pressed={starred}
          onClick={star}
        >
          <Star className={starred ? "sc-favorite" : ""} fill={starred ? "currentColor" : "none"} />
        </IconButton>
        <Button tone="soft" onClick={open} aria-label="查看当前标的详情">
          详情
          <ArrowUpRight />
        </Button>
      </div>
      <div className="sc-peek-price" aria-live="polite" aria-atomic="true">
        <span className="sr-only">{r.name}</span>
        <b>{printed(r, "price")}</b>
        <strong className={r.traded === false ? "" : tone(r.pct)}>
          {r.traded === false ? "无成交" : printed(r, "pct")}
        </strong>
        <small>
          {r.currency} · {r.at?.slice(0, 16).replace("T", " ") ?? "时间未知"}
        </small>
      </div>
      {warning && <strong className="sc-peek-warning">{warning}</strong>}
      <MiniChart row={r} months={months} period={period} history={history} />
      <dl>
        {(etf ? fund : stock).map((k) => (
          <div key={k}>
            <dt>{labels[k]}</dt>
            <dd>{printed(r, k)}</dd>
          </div>
        ))}
      </dl>
      <p className="sc-peek-note">
        {etf
          ? (r.valueDay
              ? "指数估值 " + r.valueDay + (r.valueBasis ? " · " + r.valueBasis : "")
              : "暂无指数估值日期") + "。参考净值可能滞后。"
          : (r.period ? "报告期 " + r.period + " · 公告日 " + (r.published ?? "未知") : "暂无财报日期") +
            "。ROE 为报告期累计值。"}
      </p>
    </aside>
  )
}
