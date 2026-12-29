import { pairedClose, parityValue } from "./periodStats"
import { useMemo, useState } from "react"
import { ArrowUpRight, ChevronRight, GitCompareArrows, Info, TriangleAlert } from "lucide-react"
import { api } from "../core/http"
import { form, fmt, money, pct } from "../core/format"
import { Button, ErrorLine, Field, External, Hint, Modal, useDesk, useAction } from "../ui"
import {
  amountLabel,
  basis,
  indexName,
  noticeUrl,
  referenceText,
  short,
  sign,
  stamp,
  tone,
  totalFee,
  wideNumber,
  type Detail,
  type Item,
  type ChartMode,
} from "./model"
import { Percentile } from "./Universe"

export type InfoPage = "概况" | "折溢价计算" | "分红折算" | "基金公告" | "数据来源"
const pages: InfoPage[] = ["概况", "折溢价计算", "分红折算", "基金公告", "数据来源"]

function Rank({ q }: { q: Item }) {
  const p = q.premium
  if (!p || p.rank == null) return null
  return (
    <div className="m-rank">
      <div>
        同日折溢价分位 <span>近 {p.count} 个配对日</span>
        <b>{pct(p.rank, 1)}</b>
      </div>
      <div className="m-band">
        <i style={{ width: pct(p.rank) }} />
        <em style={{ left: pct(p.rank) }} />
      </div>
    </div>
  )
}
function Indicator({
  q,
  mode,
  show,
}: {
  q: Item
  mode: (v: ChartMode) => void
  show: (s: InfoPage) => void
}) {
  const { open } = useDesk()
  const ref = q.ref
  const macro = q.index === "AU9999" || q.index === "CGB5Y" ? q.index : null
  const equity = ref && !ref.five && !ref.gold
  return (
    <div className="m-indicator">
      <div className="m-panel-title">
        <h2>{macro ? "市场参考" : "指数估值"}</h2>
        <button
          type="button"
          onClick={() =>
            macro
              ? open({ name: "references", reference: macro })
              : equity
                ? mode("valuation")
                : show("数据来源")
          }
          title={indexName(q)}
        >
          <span>{indexName(q)}</span>
          <ChevronRight />
        </button>
      </div>
      {!ref ? (
        <div className="m-no-data">
          {macro
            ? "更新资料后查看参考行情"
            : q.index
              ? "更新资料后查看估值"
              : "尚未核实估值来源，暂不展示倍数"}
        </div>
      ) : ref.gold ? (
        <dl className="m-facts two">
          <div>
            <dt>Au99.99 收盘</dt>
            <dd>
              {fmt(ref.gold)}
              <small>元/克</small>
            </dd>
          </div>
          <div>
            <dt>基金规模</dt>
            <dd>
              {fmt(q.profile?.size)}
              <small>亿元</small>
            </dd>
          </div>
        </dl>
      ) : ref.five ? (
        <dl className="m-facts two">
          <div>
            <dt>人民币国债 · 5 年</dt>
            <dd>{pct(ref.five, 4)}</dd>
          </div>
          <div>
            <dt>人民币国债 · 10 年</dt>
            <dd>{pct(ref.ten, 4)}</dd>
          </div>
        </dl>
      ) : (
        <dl className="m-facts">
          <div>
            <dt>
              PE <span>TTM</span>
            </dt>
            <dd>
              {fmt(ref.pe)}
              <small>分位 {pct(ref.pe_rank, 1)}</small>
            </dd>
          </div>
          <div>
            <dt>
              PB <span>MRQ</span>
            </dt>
            <dd>
              {fmt(ref.pb)}
              <small>分位 {pct(ref.pb_rank, 1)}</small>
            </dd>
          </div>
          <div>
            <dt>指数股息率</dt>
            <dd>
              {pct(ref.dividend)}
              <small>{short(ref.day)}</small>
            </dd>
          </div>
        </dl>
      )}
      {ref && !equity && (
        <small>
          {basis(q)} · {ref.day}
          {ref.gold && q.profile?.size_day ? " · 规模 " + q.profile.size_day : ""}
        </small>
      )}
    </div>
  )
}
function Parity({ details, open }: { details: Detail[]; open: (q: Item) => void }) {
  const [value, setValue] = useState("25000")
  const matched = useMemo(() => pairedClose(details), [details])
  const amount = Number(value)
  const valid = amount > 0 && amount <= 1e10
  if (!matched)
    return (
      <p className="small">
        {details.length ? "缺少所有标的都有收盘价与单位净值的共同日期。请更新所选资料。" : "等待所选标的资料"}
      </p>
    )
  const effects = matched.rows.map((b) => parityValue(amount, b.close, b.nav!) ?? 0)
  const same = details.every((d) => d.item.index && d.item.index === details[0].item.index)
  return (
    <>
      <label className="m-parity-input">
        每只市值（元）
        <input
          type="number"
          inputMode="decimal"
          min="0"
          max="10000000000"
          step="0.01"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          aria-invalid={!valid}
        />
      </label>
      {valid ? (
        <>
          <div className="m-peer-row m-peer-head m-parity">
            <span>名称</span>
            <span>折溢价</span>
            <span>市值变化</span>
          </div>
          {details.map(({ item }, i) => (
            <button
              key={item.symbol}
              className="m-peer-row m-parity"
              onClick={() => open(item)}
              title={"单独查看 " + item.name}
            >
              <span>
                {item.name}
                <small>{item.symbol}</small>
              </span>
              <span>{sign(matched.rows[i].premium)}</span>
              <span className={tone(effects[i])}>
                {effects[i] > 0 ? "+" : ""}
                {money(effects[i])}
              </span>
            </button>
          ))}
          {same && (
            <div className="m-spread">
              同等市值下，变化额最多相差 <b>{money(Math.max(...effects) - Math.min(...effects))}</b>
            </div>
          )}
        </>
      ) : (
        <p className="small">请输入大于 0 且不超过 100 亿元的金额。</p>
      )}
      <small>
        最近共同配对日 {matched.day}。假设各自净值不变，收盘价回到净值。市值变化 = 每只市值 ×（单位净值 ÷
        收盘价 − 1）。不计费用，不读取持仓。
      </small>
    </>
  )
}

function PeerSnapshot({
  stocks,
  rows,
  details,
  focus,
  show,
  open,
}: {
  stocks: () => void
  rows: Item[]
  details: Detail[]
  focus: Item
  show: (s: InfoPage) => void
  open: (q: Item) => void
}) {
  const days = new Set(rows.map((row) => row.premium?.day))
  const shared = days.size === 1 && rows.every((q) => q.premium != null)
  const same = rows.every((q) => q.index && q.index === rows[0].index)
  const rates = rows.map((q) => q.premium?.pct ?? 0)
  const [tab, view] = useState<"fees" | "cash" | "parity">("fees")
  const cash = tab === "cash"
  const multipleDays = new Set(rows.map((q) => q.day)).size > 1
  const payouts = rows.some((q) => !!q.distribution.count || q.distribution.pending)
  return (
    <aside className="card m-insight m-peer">
      <div className="m-panel-title">
        <h2>
          {same ? "同标的比较" : "标的比较"} <small>{rows.length} 只</small>
        </h2>
        {rows.some((q) => q.stock) && (
          <button className="m-show-stocks" onClick={stocks}>
            重仓对照
          </button>
        )}
        <button onClick={() => show("数据来源")}>
          口径
          <Info />
        </button>
      </div>
      {same && (
        <div className="m-peer-basis">
          <b>{indexName(rows[0])}</b>
          <span>{referenceText(rows[0])}</span>
        </div>
      )}
      <div className="m-range" role="group" aria-label="横向比较字段">
        <button aria-pressed={tab === "fees"} onClick={() => view("fees")}>
          价差与费用
        </button>
        <button aria-pressed={tab === "parity"} onClick={() => view("parity")}>
          折溢价归零
        </button>
        {payouts && (
          <button aria-pressed={cash} onClick={() => view("cash")}>
            近 12 月分红
          </button>
        )}
      </div>
      {tab === "parity" ? (
        <Parity details={details} open={open} />
      ) : (
        <>
          <div className="m-peer-row m-peer-head">
            <span>名称</span>
            {cash ? (
              <>
                <span>每份现金</span>
                <span>次数</span>
                <span>分红率</span>
              </>
            ) : (
              <>
                <span>同日折溢价</span>
                <span>费率合计</span>
                <span>成交额</span>
              </>
            )}
          </div>
          {rows.map((q) => (
            <button
              className="m-peer-row"
              type="button"
              data-focus={q.symbol === focus.symbol}
              key={q.symbol}
              onClick={() => open(q)}
              title={"单独查看 " + q.name}
            >
              <span>
                {q.name}
                <small>{q.symbol}</small>
              </span>
              {cash ? (
                <>
                  <span>{fmt(q.distribution.cash, 4)}</span>
                  <span>{q.distribution.count ?? "—"}</span>
                  <span>
                    {pct(q.distribution.ratio)}
                    <small>{short(q.end)}</small>
                  </span>
                </>
              ) : (
                <>
                  <span className={tone(q.premium?.pct)}>
                    {sign(q.premium?.pct)}
                    {!shared && <small>{short(q.premium?.day)}</small>}
                  </span>
                  <span>{pct(totalFee(q))}</span>
                  <span>
                    {wideNumber(q.amount)}
                    {multipleDays && <small>{short(q.day)}</small>}
                  </span>
                </>
              )}
            </button>
          ))}
          {!cash && shared && same && (
            <div className="m-spread">
              {rows[0].premium?.day} 折溢价极差 <b>{fmt(Math.max(...rates) - Math.min(...rates))} 个百分点</b>
            </div>
          )}
          {cash ? (
            <small>
              按各自日线末日回看 12
              个月，除息日每份现金分红（元）合计除以期末收盘价。份额有折算或历史不足一年时不算分红率。
            </small>
          ) : (
            <small>
              {shared
                ? "折溢价按 " + rows[0].premium?.day + " 收盘价与净值计算。"
                : "净值配对日不一致或有缺失，不能直接比较价差。"}
              费率合计为管理费率和托管费率之和。
            </small>
          )}
        </>
      )}
    </aside>
  )
}
export function Insight({
  stocks,
  q,
  show,
  mode,
  peers,
  onPeers,
  comparison,
  details,
  open,
  refresh,
  busy,
}: {
  q: Item
  show: (s: InfoPage) => void
  mode: (v: ChartMode) => void
  stocks: () => void
  peers: number
  onPeers: () => void
  comparison: Item[]
  details: Detail[]
  open: (q: Item) => void
  refresh: () => void
  busy: boolean
}) {
  const p = q.premium
  if (comparison.length > 1)
    return (
      <PeerSnapshot
        key={comparison.map((x) => x.symbol).join()}
        stocks={stocks}
        rows={comparison}
        details={details}
        focus={q}
        show={show}
        open={open}
      />
    )
  return (
    <aside className="card m-insight">
      <div className="m-panel-title">
        <h2>折溢价</h2>
        <button type="button" onClick={() => show("折溢价计算")}>
          计算明细
          <ChevronRight />
        </button>
      </div>
      <div className="m-pair">
        <div>
          <span>
            参考折溢价 <small>{short(q.at ? q.day : null)}</small>
          </span>
          <b className={tone(q.indicative)}>{sign(q.indicative)}</b>
          <small>参考净值 {fmt(q.iopv, 4)}</small>
        </div>
        <div>
          <span>
            同日折溢价 <small>{short(p?.day)}</small>
          </span>
          <b className={tone(p?.pct)}>{sign(p?.pct)}</b>
          <small>单位净值 {fmt(p?.nav, 4)}</small>
        </div>
      </div>
      <Rank q={q} />
      {q.alert ? (
        <button className="m-notice" type="button" title={q.alert.title} onClick={() => show("基金公告")}>
          <TriangleAlert />
          <span>{q.alert.topic}</span>
          <time>{short(q.alert.day)}</time>
          <ChevronRight />
        </button>
      ) : !q.premium || !q.profile ? (
        <Button disabled={busy} onClick={refresh}>
          补充净值及基金资料
        </Button>
      ) : (
        <button type="button" className="m-middle" onClick={() => mode("premium")}>
          中位 {sign(p?.median)}
          <span>
            {sign(p?.min)} 至 {sign(p?.max)}
          </span>
          <ChevronRight />
        </button>
      )}
      <Indicator q={q} mode={mode} show={show} />
      <div className="m-panel-foot">
        <button type="button" onClick={() => show("概况")}>
          基金档案
          <ArrowUpRight />
        </button>
        <button type="button" onClick={() => show("分红折算")}>
          分红记录
        </button>
        {q.stock && (
          <button type="button" onClick={stocks}>
            重仓明细
          </button>
        )}
        {peers > 1 ? (
          <button type="button" onClick={onPeers}>
            <GitCompareArrows />
            同标的比较 · {peers} 只
          </button>
        ) : (
          <button type="button" onClick={() => show("基金公告")}>
            查看公告
            <ChevronRight />
          </button>
        )}
      </div>
    </aside>
  )
}
function Estimate({ q }: { q: Item }) {
  const [amount, change] = useState("25000")
  const p = q.premium
  return (
    <div className="m-explain stack">
      <p>折溢价率 =（市场价格 ÷ 净值 − 1）× 100%。正值为溢价，负值为折价。</p>
      <div className="m-formulas">
        <h3>
          参考折溢价{" "}
          <small>
            {stamp(q.at)} {q.at && "北京时间"}
          </small>
        </h3>
        <p>
          {q.iopv
            ? fmt(q.price, 3) + " ÷ " + fmt(q.iopv, 4) + " − 1 = " + sign(q.indicative)
            : "快照未提供可复核的参考净值"}
        </p>
        <small>行情源同步返回市价及参考净值。跨境 ETF 受时差、休市和汇率影响，参考值可能滞后。</small>
        <h3>
          同日折溢价 <small>{p?.day}</small>
        </h3>
        <p>{p ? fmt(p.close, 3) + " ÷ " + fmt(p.nav, 4) + " − 1 = " + sign(p.pct) : "尚无同日净值配对"}</p>
        <small>
          只配对同一日期的不复权收盘价和披露的单位净值。
          {p && p.day !== q.day && q.day + " 暂无可比净值，以上保留上一个有效配对日。"}
        </small>
      </div>
      {p && (
        <>
          <Rank q={q} />
          <small>
            {p.start} 至 {p.day}，{p.count} 个配对日中，最低 {sign(p.min)}，中位 {sign(p.median)}，最高{" "}
            {sign(p.max)}。分位为小于或等于当前值的天数占比，少于 20 个配对日不计算。
          </small>
          <div className="m-estimate">
            <h3>如果折溢价回到零</h3>
            <label>
              持有市值（元）
              <input
                type="number"
                inputMode="decimal"
                value={amount}
                min="0"
                max="10000000000"
                step="0.01"
                onChange={(e) => change(e.target.value)}
              />
            </label>
            {Number(amount) > 0 && Number(amount) <= 1e10 ? (
              <div>
                市值变化{" "}
                <strong className={tone(-p.pct)}>{money(parityValue(Number(amount), p.close, p.nav))}</strong>
              </div>
            ) : (
              <small>请输入有效的正数金额</small>
            )}
            <small>
              情景假设 {p.day} 单位净值不动，价格从 {fmt(p.close, 3)} 回到 {fmt(p.nav, 4)}
              。不计交易成本，未读取真实持仓。
            </small>
          </div>
        </>
      )}
    </div>
  )
}
function Sources({ detail: d }: { detail: Detail }) {
  const { item: q, meta, sources } = d
  return (
    <div className="stack m-sources">
      <div className="m-list">
        {q.at && (
          <p>
            <External href={sources.quote}>腾讯行情 · 快照及参考净值</External>
            <small>
              {stamp(q.at)} 行情，{stamp(q.fetched.price)} 读取
            </small>
          </p>
        )}
        <p>
          <External href={meta.quotes_url}>新浪财经 · 不复权日线</External>
          <small>
            {meta.start} 至 {meta.end}，{meta.count} 条 · {stamp(meta.fetched)} 读取
          </small>
        </p>
        <p>
          <External href={meta.events_url}>天天基金 · 分红与折算</External>
          <small>
            区间内 {meta.dividends} 笔分红，{meta.splits} 次份额折算
          </small>
        </p>
        {meta.rights_citations?.map((link) => (
          <p key={link}>
            <External href={link}>基金管理人拆分结果与分配口径</External>
          </p>
        ))}
        {meta.volume_checks.map((c) => (
          <p key={c.url}>
            <External href={c.url}>
              {c.url.startsWith("https://www.szse.cn/") ? "深交所" : "腾讯行情"} · 成交量复核
            </External>
            <small>{c.days.join("、")}</small>
          </p>
        ))}
        <p>
          <External href={sources.nav}>天天基金 · 单位净值</External>
          <small>
            最新 {q.nav?.day ?? "—"}，同日配对 {q.premium?.matched ?? 0} 条 · {stamp(q.fetched.nav)} 读取
          </small>
        </p>
        <p>
          <External href={sources.profile}>天天基金 · 基金概况及费率</External>
          <small>{stamp(q.profile?.fetched)} 读取</small>
        </p>
        {q.ref && sources.ref && (
          <p>
            <External href={sources.ref}>{basis(q)}</External>
            <small>
              {q.ref.day} 数据 · {stamp(q.ref.fetched)} 读取
            </small>
          </p>
        )}
        {sources.sheet && (
          <p>
            <External href={sources.sheet}>中证指数 · 指数单张 PDF</External>
            <small>按月披露，更新日与估值算法可能不同。</small>
          </p>
        )}
      </div>
      <small>
        均为北京时间。快照可能延迟。快照成交量以手折算为份，标注约数。日线成交量以份计，缺口采用复核后的手数估算。价格图不复权，MA5
        和 MA20 为最近 5、20 个交易日收盘价均值。
      </small>
      <small>
        折溢价剔除份额折算日。总收益在除息日计入每份现金分红并考虑份额折算，按收盘再投资，不含交易费用。回撤取相对区间内历史高点的最大跌幅。年化波动率为日收益样本标准差乘以
        √250。
      </small>
      {q.excluded.length > 0 && <small>折算日未计算价差 · {q.excluded.join("、")}</small>}
      {q.ref?.pe && (
        <small>
          指数估值来自雪球基金，PE 取滚动市盈率，PB
          取最近一期市净率。分位使用提供方最长近十年数据，样本较短时使用可用历史。曲线按提供方采样，估值数据日与海外交易日可能不同。
        </small>
      )}
      {q.ref?.five && (
        <Hint>中债收益率是市场参照，与基金到期收益率和持有回报含义不同。511010 跟踪人民币国债。</Hint>
      )}
      {q.ref?.gold && <Hint>上金所 Au99.99 按克报价。黄金 ETF 按份报价，折溢价以基金净值为准。</Hint>}
    </div>
  )
}

function Distributions({ detail }: { detail: Detail }) {
  const d = detail.item.distribution
  return (
    <div className="stack m-distributions">
      <div className="m-formulas">
        <h3>基金现金分红 · 近 12 个月</h3>
        <small>
          {d.start} 至 {d.end} · 按除息日
        </small>
        {d.cash != null ? (
          <>
            <p>
              {d.count} 次 · 每份 {fmt(d.cash, 6, 4)} 元
            </p>
            <small>
              每份现金合计 ÷ 期末收盘价 {fmt(d.close, 3)} 元 = {pct(d.ratio)}
            </small>
          </>
        ) : (
          <p>{d.converted ? "区间含份额折算，暂不合计每份现金。" : "日线不足一年，暂不计算分红率。"}</p>
        )}
      </div>
      {d.pending && <Hint>日线截至 {d.end}。其后预告的分红单列，未纳入上方统计。</Hint>}
      <small>
        指数股息率反映成分股分红。基金现金分红按公告折算到每份，基金净值会受除息影响，不能再加到含分红的总收益上。
      </small>
      {detail.dividends.length ? (
        <div className="m-div-list">
          <table aria-label="基金分红明细">
            <thead>
              <tr>
                <th scope="col">除息日</th>
                <th scope="col">发放日</th>
                <th scope="col">现金 (元/份)</th>
              </tr>
            </thead>
            <tbody>
              {detail.dividends.map((it) => (
                <tr key={it.ex}>
                  <th scope="row">
                    {it.ex}
                    {it.ex > d.end ? <small>未计入</small> : it.ex < d.start ? <small>区间外</small> : null}
                  </th>
                  <td>{it.pay}</td>
                  <td>{fmt(it.cash, 6, 4)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="small">公开分红表暂无现金分红记录。</p>
      )}
      {detail.splits.length > 0 && (
        <div className="mini-table">
          <h3>份额折算</h3>
          {detail.splits.map((it) => (
            <div key={it.day}>
              <span>{it.day}</span>
              <b>每份折为 {fmt(it.ratio, 6, 2)} 份</b>
            </div>
          ))}
        </div>
      )}
      <External href={detail.meta.events_url}>天天基金 · 分红与折算明细</External>
    </div>
  )
}

export function Facts({
  detail: d,
  initial,
  close,
  refresh,
  busy,
}: {
  detail: Detail
  initial: InfoPage
  close: () => void
  refresh: () => void
  busy: boolean
}) {
  const [tab, select] = useState(initial)
  const { item: q } = d
  const p = q.profile
  return (
    <Modal title={q.name + " · " + q.symbol} onDismiss={close}>
      <div className="m-nav m-info-tabs" role="group" aria-label="资料分类">
        {pages.map((x) => (
          <button key={x} type="button" aria-pressed={tab === x} onClick={() => select(x)}>
            {x}
          </button>
        ))}
      </div>
      {q.issues.map((s) => (
        <Hint kind="warn" key={s}>
          {s}
        </Hint>
      ))}
      {tab === "分红折算" && <Distributions detail={d} />}
      {tab === "概况" && (
        <div className="stack">
          {p ? (
            <>
              <h3>{p.full}</h3>
              <dl className="m-props">
                <div>
                  <dt>跟踪标的</dt>
                  <dd>{p.tracker || "—"}</dd>
                </div>
                <div>
                  <dt>基金管理人</dt>
                  <dd>{p.manager || "—"}</dd>
                </div>
                <div>
                  <dt>类别</dt>
                  <dd>{p.kind}</dd>
                </div>
                <div>
                  <dt>成立日期</dt>
                  <dd>{p.established ?? "—"}</dd>
                </div>
                <div>
                  <dt>净资产规模</dt>
                  <dd>
                    {p.size ? fmt(p.size) + " 亿元" : "—"}
                    <small>{p.size_day}</small>
                  </dd>
                </div>
                <div>
                  <dt>年管理费 / 托管费</dt>
                  <dd>
                    {pct(p.fee)} / {pct(p.custody)}
                  </dd>
                </div>
                <div>
                  <dt>成交量 / 成交额</dt>
                  <dd>
                    {amountLabel(q)} / {wideNumber(q.amount, "元")}
                  </dd>
                </div>
                <div>
                  <dt>日线区间</dt>
                  <dd>
                    {q.start} 至 {q.end}
                  </dd>
                </div>
                {q.ref?.pe && (
                  <>
                    <div>
                      <dt>PE 分位</dt>
                      <dd>
                        <Percentile rank={q.ref.pe_rank} />
                      </dd>
                    </div>
                    <div>
                      <dt>PB 分位</dt>
                      <dd>
                        <Percentile rank={q.ref.pb_rank} />
                      </dd>
                    </div>
                  </>
                )}
              </dl>
              <External href={d.sources.profile}>查阅完整基金资料</External>
            </>
          ) : (
            <Hint>未取得可验证的概况，请更新资料。</Hint>
          )}
        </div>
      )}
      {tab === "折溢价计算" && <Estimate q={q} />}
      {tab === "基金公告" && (
        <div className="stack tight">
          <small>
            东方财富 · 最近收录的基金公告（最多 8 条）
            {q.fetched.notices ? " · " + stamp(q.fetched.notices) + " 读取" : ""}
            。按标题分类，当日交易状态请核对原文和券商终端。
          </small>
          <div className="m-list">
            {d.notices.length ? (
              d.notices.map((n) => (
                <p key={n.code}>
                  <small>
                    {n.day}
                    {n.topic ? " · " + n.topic : ""}
                  </small>
                  <External href={noticeUrl(q.symbol, n)}>{n.title}</External>
                </p>
              ))
            ) : (
              <p>暂无已核验公告</p>
            )}
          </div>
        </div>
      )}
      {tab === "数据来源" && <Sources detail={d} />}
      <div className="modal-footer">
        <Button onClick={close}>关闭资料</Button>
        <Button tone="solid" busy={busy} onClick={refresh}>
          更新本只资料
        </Button>
      </div>
    </Modal>
  )
}

export function Monitor({ q, close }: { q: Item; close: () => void }) {
  const { data, refresh, notify, navigate } = useDesk()
  const { error, busy, run } = useAction()
  const [direction, choose] = useState("above")
  const active = data.tasks.filter((t) => t.request.mode === "etf" && t.request.symbols?.includes(q.symbol))
  return (
    <Modal
      title="设置折溢价提醒"
      subtitle={q.name + " · " + q.symbol}
      onDismiss={() => {
        if (!busy) close()
      }}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          const fields = form(event)
          const condition = (direction === "above" ? " ≥ " : " ≤ ") + fields.limit + "%"
          void run(async () => {
            if (
              active.some(
                (t) =>
                  t.request.trigger === direction &&
                  Number(t.request.premium_limit) === Number(fields.limit) &&
                  t.schedule.time === fields.time,
              )
            )
              throw new Error("已有同条件任务，可在投资研究中恢复或查看。")
            await api("tasks", {
              title: (q.name + " 参考折溢价" + condition).slice(0, 60),
              request: {
                mode: "etf",
                strategy_id: data.strategy.id,
                symbols: [q.symbol],
                online: true,
                use_model: false,
                trigger: direction,
                premium_limit: fields.limit,
                question: q.name + " · 检查参考折溢价" + condition,
              },
              schedule: { frequency: "weekdays", time: fields.time },
            })
            close()
            notify("已保存提醒，可在「投资研究」管理")
            await refresh()
          })
        }}
      >
        <Hint>
          {q.indicative != null
            ? stamp(q.at) + " 参考折溢价 " + sign(q.indicative) + "。"
            : "当前没有可复核的行情快照。"}
          按行情源同期市价和参考净值检查，跨境标的可能滞后。
        </Hint>
        <div className="form-grid">
          <Field label="触发方向">
            <select value={direction} onChange={(e) => choose(e.target.value)}>
              <option value="above">达到或高于 ≥</option>
              <option value="below">达到或低于 ≤</option>
            </select>
          </Field>
          <Field label="参考折溢价阈值 (%)">
            <input
              type="number"
              name="limit"
              min="-99"
              max="999"
              step="0.01"
              required
              placeholder="溢价填正数，折价填负数"
            />
          </Field>
        </div>
        <Field label="周一至五检查时间（北京时间）">
          <input type="time" required name="time" defaultValue="16:30" />
        </Field>
        <small>
          仅在工作台服务运行时检查，重新启动会合并补跑。查询失败、没有当日快照或盘中行情过旧时不判断条件。满足条件会在提醒中心显示，不会下单。
        </small>
        {active.length > 0 && (
          <Button
            tone="link"
            onClick={() => {
              close()
              navigate("投资研究")
            }}
          >
            查看已有 {active.length} 项监控
          </Button>
        )}
        <label className="check">
          <input type="checkbox" required />
          允许按上述时间联网查询该 ETF 的公开快照
        </label>
        <ErrorLine error={error} />
        <div className="modal-footer">
          <Button disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" tone="solid" busy={busy}>
            保存提醒
          </Button>
        </div>
      </form>
    </Modal>
  )
}
