import { ArrowUpRight, CircleStop, Database, LoaderCircle, RefreshCw } from "lucide-react"
import { Button, Modal } from "../ui"
import { stamp } from "../markets/model"
import { age, countText, iso, type Kind, type List, type Progress, type Sync, type SyncMode } from "./model"

export interface Actions {
  kind: Kind
  sync: Sync
  stop: () => void
  job: Progress
  busy: boolean
}
export function ProgressLine({ job, stop }: { job: Progress; stop: () => void }) {
  if (!job.running) return null
  return (
    <div className="sc-progress" role="status">
      <LoaderCircle className="spin" />
      <span>{job.phase}</span>
      {!!job.total && (
        <>
          <progress value={job.done || 0} max={job.total} />
          <span>
            {countText(job.done || 0)} / {countText(job.total)}
          </span>
        </>
      )}
      <Button tone="link" onClick={stop}>
        <CircleStop />
        停止更新
      </Button>
    </div>
  )
}
export function DataCenter({
  actions: p,
  board,
  asOf,
  close,
}: {
  actions: Actions
  board?: List
  asOf: string
  close: () => void
}) {
  const { job, kind, sync, stop, busy } = p
  const etf = kind === "etf"
  const rows = board?.items ?? [],
    total = rows.length
  const meta = board?.meta
  const tag = etf ? "ETF" : "股票"
  const count = (field: "price" | "end" | "cost" | "period" | "pairDay") =>
    countText(rows.filter((r) => r[field] != null).length)
  const quote = rows.filter((r) => asOf && iso(r.at) === asOf).length
  const chart = rows.filter((r) => asOf && r.end === asOf).length
  const pending = rows.filter((r) => r.pendingChecks).length
  const fields = etf
    ? ["管理与托管费", count("cost"), "净值可配对", count("pairDay")]
    : ["最新报表", count("period"), "前复权", countText(rows.filter((r) => r.spark).length)]
  function task(mode: SyncMode, label: string, note: string, date?: string) {
    return (
      <div className="sc-task">
        <div>
          <b>{label}</b>
          <p>{note}</p>
          {date && <small>最近写入 {stamp(date)}</small>}
        </div>
        <Button
          tone={mode === "listings" && !total ? "solid" : ""}
          disabled={busy || (!total && mode !== "all" && mode !== "listings")}
          onClick={() => void sync(mode)}
        >
          <RefreshCw />
          {mode === "history" || mode === "profiles" ? "补齐" : "更新"}
          {mode === "all" ? "全部" : ""}
        </Button>
      </div>
    )
  }
  return (
    <Modal title="全市场数据中心" subtitle="本机公开行情库 · 北京时间 · 行情可能延迟" onDismiss={close} wide>
      <div className="sc-center">
        <div className="sc-coverage">
          {[
            [tag + " 名单", countText(total)],
            ["行情快照", count("price")],
            ["历史日线", count("end")],
            fields.slice(0, 2),
            fields.slice(2),
          ].map(([key, n]) => (
            <span key={key}>
              {key}
              <b>{n}</b>
            </span>
          ))}
        </div>
        {asOf && (
          <p>
            最新快照日 {asOf}，{countText(quote)} 只行情、{countText(chart)}{" "}
            只日线截至当日。无成交的证券可能停留在上一次交易日。
            {pending > 0 && countText(pending) + " 只含收盘快照补入的交易日。可用「历史数据」逐只复核。"}
          </p>
        )}
        {meta?.counts && (
          <div className="sc-exchanges">
            {Object.entries(meta.counts)
              .filter(([k]) => k.includes("ETF") === etf)
              .map(([k, n]) => (
                <span key={k}>
                  {k} <b>{countText(n)}</b>
                </span>
              ))}
          </div>
        )}
        <ProgressLine job={job} stop={stop} />
        {job.finished && !job.running && (
          <div className="sc-sync-result">
            <b>{job.phase}</b> · {stamp(job.finished)} · 核验 {countText(job.updated ?? 0)} 条
            {job.advanced != null ? " · 衔接 " + countText(job.advanced) + " 只日线" : ""}
            {job.failed > 0 && (
              <details open>
                <summary>{job.failed} 条异常 · 保留原有可用数据，最多列出 20 条</summary>
                {job.issues.map((x, i) => (
                  <p key={i}>{x}</p>
                ))}
              </details>
            )}
          </div>
        )}
        {task(
          "listings",
          (etf ? "沪深 ETF" : "沪深北股票") + "名单与报价",
          etf
            ? "包含新上市 ETF，不下载股票和财报。基金费率、历史日线可另外补齐。"
            : "包含沪深 B 股和北交所。需要看股票基本面时，可另外更新财报。",
          meta?.directoryForKind,
        )}
        {task(
          "all",
          "全市场名单、快照与最新财报",
          "核对沪深场内 ETF 和沪深北股票，包含沪深 B 股。同步收盘后可验证的增量日线。",
          meta?.directory,
        )}
        {task(
          "quotes",
          tag + " 行情快照",
          "批量读取最新报价。收盘后复核交易日和昨收，遇到除权或缺口时需单独补历史。",
          meta?.quoteForKind,
        )}
        {etf
          ? task(
              "profiles",
              "基金概况与费率",
              "补全缺失或超过 28 天的资料。基金规模取披露日期，不代表当日净资产。",
              meta?.profile,
            )
          : task(
              "financials",
              "股票业绩报表",
              "获取最新报告期营收、归母净利和加权 ROE 等累计数据，按人民币披露。",
              meta?.report,
            )}
        {!etf &&
          task(
            "quarters",
            "股票历史财报",
            "展示最近 16 个报告期，另取前一期计算单季值。各公司披露进度不同，可中途停止后继续。",
            meta?.quarters,
          )}
        {etf &&
          task(
            "valuation",
            "指数估值 · " + countText(rows.filter((r) => r.indexPE != null).length) + " 只有 PE",
            "按跟踪代码更新国证、蛋卷基金和中证指标表。首次逐个指数补齐需十余分钟，非权益基准或未披露指标留空。",
            meta?.valuation,
          )}
        {task(
          "history",
          tag + " 历史数据",
          etf
            ? "补齐日线、净值、分红与折算记录。货币类仅取交易行情。"
            : "补齐未复权日线和前复权资料。科创板缺少因子时逐日核对腾讯前复权价。最多展示 1,350 个交易日。",
          meta?.chart,
        )}
        <p>
          大批量补历史可能需要数小时。随时可停止，已核验的记录会保留。只需少数标的时，在详情或比较窗口更新所选历史即可。访问公开来源只发送标的代码和查询参数。
        </p>
        <details>
          <summary>数据口径与来源</summary>
          {etf ? (
            <>
              <p>
                分类用于浏览。比较组按交易所跟踪代码和管理方式区分，沪深 300 与中证 500
                使用跨所对应代码，现货黄金按 Au99.99 和上海金分别比较。主题相近仍可能有不同的风险暴露。
              </p>
              <p>
                参考折溢价取同一笔行情快照中的参考净值。同日折溢价用同日收盘价除以基金单位净值再减一，剔除折算日。分位用最近至多
                250 个配对日计算。跨境时差、汇率和停市会影响解读。
              </p>
              <p>
                分红率为最近 12
                个月除息的每份分红合计除以最新日线收盘价，期间发生折算或未满一年则不列。基金年费只含管理与托管。
              </p>
            </>
          ) : (
            <p>
              价格、成交额以交易币种显示，B
              股注意美元和港元。财务指标为最新报告期累计值，各公司公告日期可能不同。市盈率与市净率沿用行情源披露值。
            </p>
          )}
          {etf && (
            <p>
              中证 PE1、股息率 1 使用总股本，PE2、股息率 2
              使用计算用股本。国证使用滚动市盈率，部分境外指数取蛋卷基金披露值。按估值口径筛选后再比较，同一指数下多只
              ETF 共享一组估值。
            </p>
          )}
          <p>
            收益按{etf ? "基金除息日收盘再投资、折算调整" : "股票前复权价格"}计算，回撤与年化波动基于最近 250
            个交易日收益。历史成交额为收盘价乘成交量的估算值。零成交日跳过，异常量额与缺失字段留空。仅覆盖当前上市名单，不能据此回测历史选股全市场。
          </p>
          {Object.entries(board?.sources ?? {}).map(([t, url]) => (
            <a key={t} href={url} target="_blank" rel="noreferrer">
              {t}
              <ArrowUpRight />
            </a>
          ))}
        </details>
      </div>
    </Modal>
  )
}

export function EmptyBoard({ actions: { kind, job, busy, sync } }: { actions: Actions }) {
  const etf = kind === "etf"
  const label = etf ? "ETF" : "股票"
  const updating = job.running && (job.mode === "all" || job.kind === kind)
  return (
    <div className="card sc-empty sc-start">
      <Database />
      <h2>
        {updating ? "正在获取" : "先获取"}
        {etf ? "沪深 ETF 名单和报价" : "沪深北股票名单和报价"}
      </h2>
      <p>
        {updating
          ? "名单就绪后即可筛选，报价会自动填入。可以切换页面，进度会保留。"
          : etf
            ? "先按指数、成交额和折溢价筛选。选定后再补历史，比较走势或回测。"
            : "先按行业、市值和估值筛选。需要盈利和成长指标时，再到数据中心更新财报。"}
      </p>
      {!updating && (
        <div>
          <Button tone="solid" disabled={busy} onClick={() => void sync("listings")}>
            <RefreshCw />
            只同步{etf ? " " : ""}
            {label}
          </Button>
          <Button tone="link" disabled={busy} onClick={() => void sync("all")}>
            同步全市场和最新财报
          </Button>
        </div>
      )}
      <small>仅联网获取公开数据，可在数据中心核对来源。</small>
      {!job.running && job.failed > 0 && <span role="alert">{job.issues[0]}</span>}
    </div>
  )
}

export function Coverage({
  board,
  asOf,
  open,
  job,
}: {
  board: List
  asOf: string
  open: () => void
  job: Progress
}) {
  const stale = !!asOf && age(board.day, asOf) > 4
  const missing = board.items.filter((r) => !asOf || iso(r.at) !== asOf).length
  const issues = !job.running && (job.mode === "all" || job.kind === board.items[0]?.kind) && job.failed > 0
  if (!stale && !missing && !issues) return null
  if (!asOf && job.running) return null
  const headline = !asOf
    ? "暂无报价"
    : stale
      ? "快照超过 4 天，同类评分已暂停"
      : missing
        ? countText(missing) + " 只缺最新快照"
        : job.phase
  return (
    <button
      type="button"
      className={"sc-coverage-link" + (stale || !asOf ? " stale" : "")}
      onClick={open}
      title="查看数据进度与异常明细"
    >
      {headline} · 查看明细
    </button>
  )
}
