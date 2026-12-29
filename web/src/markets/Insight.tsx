import { pairedClose, parityValue } from "./periodStats"
import { useMemo, useState } from "react"
import { ArrowUpRight, ChevronRight, GitCompareArrows, Info, TriangleAlert } from "lucide-react"
import { fmt, money, pct } from "../core/format"
import { Button, useDesk } from "../ui"
import {
  basis,
  indexName,
  referenceText,
  short,
  sign,
  tone,
  totalFee,
  wideNumber,
  type Detail,
  type Item,
  type ChartMode,
} from "./model"
import { type InfoPage, Rank } from "./FundDetails"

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
