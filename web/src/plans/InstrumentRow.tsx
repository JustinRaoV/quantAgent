import { useState } from "react"
import { ChevronDown, Search, Trash2 } from "lucide-react"
import { api } from "../core/http"
import { fmt, time } from "../core/format"
import { fullSymbol, type Route, type Target } from "../data"
import { Button, ErrorLine, External, Field, Hint, IconButton, useAction, useDesk } from "../ui"
import { examples, matchesSample } from "./Strategies"

export type EditRow = Route & { uid: string; name: string }
type Candidate = { symbol: string; name: string; kind: string }
type Matches = { items: Candidate[]; total: number; source: string; fetched: string; url: string }
type Profile = { title: string; url: string; day: string; symbol: string; content: Record<string, string> }
function FindFund({ row, select }: { row: EditRow; select: (s: string, n: string) => void }) {
  const { busy, run, error, setError } = useAction()
  const [show, setShow] = useState(false)
  const [query, setQuery] = useState(
    row.symbol ||
      ({ nasdaq: "纳斯达克", dividend: "红利低波", treasury: "美债", gold: "黄金", cgb: "国债" }[
        row.bucket
      ] ??
        "ETF"),
  )
  const [matches, setMatches] = useState<Matches>()
  const [profile, setProfile] = useState<Profile>()
  function search() {
    setShow(true)
    setProfile(undefined)
    setMatches(undefined)
    void run(async () => setMatches(await api<Matches>("funds/search", { query })))
  }
  function inspect(item: Candidate) {
    setProfile(undefined)
    void run(async () => setProfile(await api<Profile>("funds/profile", { symbol: item.symbol })))
  }
  if (!show)
    return (
      <Button
        tone="link"
        className="find-fund"
        aria-label="联网查找沪深 ETF"
        title="联网查找沪深 ETF"
        onClick={search}
      >
        <Search />
        <span aria-hidden="true">联网查找</span>
      </Button>
    )
  return (
    <div className="panel-surface stack tight finder">
      <div className="row">
        <input
          aria-label="查找基金名称或代码"
          value={query}
          maxLength={60}
          onChange={(e) => {
            setQuery(e.target.value)
            setMatches(undefined)
            setProfile(undefined)
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault()
              if (query.trim() && !busy) search()
            }
          }}
        />
        <Button disabled={!query.trim()} busy={busy} onClick={search}>
          查找
        </Button>
        <Button
          tone="quiet"
          onClick={() => {
            setShow(false)
            setError("")
          }}
        >
          收起
        </Button>
      </div>
      <ErrorLine error={error} />
      {matches && (
        <>
          <small>
            {matches.source} · {time(matches.fetched)} 读取 · {matches.total} 项
            {matches.total > 50 ? "，显示前 50 项" : ""} · 按代码排序
          </small>
          {matches.total === 0 ? (
            <Hint>
              目录里没有匹配的场内简称。请向券商核对产品、市场和交易资格，也可直接填写已确认的代码。
              {row.bucket === "treasury" ? "境内国债与美国国债的风险敞口不同。" : ""}
            </Hint>
          ) : (
            <>
              <div className="fund-choices">
                {matches.items.map((item) => (
                  <button
                    type="button"
                    key={item.symbol}
                    onClick={() => inspect(item)}
                    aria-pressed={item.symbol === profile?.symbol}
                    disabled={busy}
                  >
                    <span>{item.symbol}</span>
                    <span>{item.name}</span>
                    <span>查资料</span>
                  </button>
                ))}
              </div>
              {!profile && <small>点击候选会按代码查询公开基金资料。核对基准和账户权限后再选择。</small>}
            </>
          )}
        </>
      )}
      {profile && (
        <div className="stack tight" aria-live="polite">
          <strong>
            {profile.title} · {profile.symbol}
          </strong>
          <div>{profile.content["跟踪标的"] || profile.content["业绩比较基准"] || "请查阅基金合同"}</div>
          <small>
            管理费率 {profile.content["管理费率"] || "待核对"} · 托管费率{" "}
            {profile.content["托管费率"] || "待核对"}
          </small>
          <div className="row spread">
            <External href={profile.url}>基金概况 · {profile.day}</External>
            <Button
              tone="solid"
              onClick={() => {
                select(profile.symbol, profile.content["基金简称"] || profile.title.slice(0, 60))
                setShow(false)
              }}
            >
              填入代码
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

interface InstrumentProps {
  target: Target
  row: EditRow
  options: { id: number; name: string; currency: string }[]
  update: (changes: Partial<EditRow>) => void
  remove?: () => void
  applyFees?: () => void
}

export function InstrumentRow({ target: b, row: r, options, update, remove, applyFees }: InstrumentProps) {
  const { data } = useDesk()
  const gold = b.kind === "deposit"
  const listed = /\.(SH|SZ)$/.test(fullSymbol(r.symbol))
  const label = b.label + " "
  const excluded = r.account !== 0 && !options.some((a) => a.id === r.account)
  const sample = !gold && matchesSample(b) ? examples[b.key] : undefined
  const hasSample = sample && (!r.symbol || fullSymbol(r.symbol) === sample.code)
  const charge = Number(r.fee_bps) > 0 || Number(r.min_fee) > 0
  const fees = charge ? "佣金万" + fmt(r.fee_bps, 2, 0) + " · 最低 " + fmt(r.min_fee, 2, 0) : "未计佣金"
  const foreign = !gold && !listed && /\.[A-Z]{2,}$/.test(r.symbol)
  const field = (k: "min_buy" | "fee_bps" | "min_fee" | "lot", text: string, step: string) => (
    <Field label={text}>
      <input
        type="number"
        min={k === "lot" ? step : 0}
        step={step}
        value={r[k] ?? ""}
        placeholder={k === "lot" ? "待确认" : "0"}
        onChange={(e) => update({ [k]: e.target.value })}
      />
    </Field>
  )
  return (
    <div className="route">
      <div className="row">
        {gold ? (
          <span className="gold-name">兴业银行积存金</span>
        ) : (
          <input
            aria-label={label + "代码"}
            placeholder="ETF 代码"
            maxLength={24}
            value={r.symbol}
            onChange={(e) => update({ symbol: e.target.value.toUpperCase(), name: "" })}
            onBlur={() => {
              if (r.symbol) update({ symbol: fullSymbol(r.symbol) })
            }}
            list="etf-options"
          />
        )}
        <select
          aria-label={label + "账户"}
          value={r.account}
          onChange={(e) => update({ account: Number(e.target.value) })}
        >
          <option value={0}>{options.length ? "选择账户" : "请先勾选账户"}</option>
          {excluded && <option value={r.account}>该账户已移出，保存时解除绑定</option>}
          {options.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} · {a.currency}
            </option>
          ))}
        </select>
        {gold && field("lot", "交易步长 (克)", "0.00000001")}
        {foreign && field("lot", "每手份数", "1")}
        {!gold && remove && (
          <IconButton title="移除此项" onClick={remove}>
            <Trash2 />
          </IconButton>
        )}
      </div>
      {hasSample && !r.symbol && (
        <Button
          tone="link"
          className="sample-shortcut"
          title={"填入示例 " + sample.name + " " + sample.code}
          onClick={() => update({ symbol: sample.code, name: sample.name })}
        >
          示例 {sample.code}
        </Button>
      )}
      {hasSample && !!r.symbol && <External href={sample.url}>{sample.name}</External>}
      {!gold && <FindFund row={r} select={(symbol, name) => update({ symbol, name, lot: null })} />}
      <details>
        <summary>
          {gold ? "费用和起购条件" : listed ? fees : "名称、交易单位与费用"}
          <ChevronDown />
        </summary>
        {listed && <small>沪深 ETF 每手 100 份。费用按账户实际费率填写。</small>}
        <div className="form-grid">
          {!gold && !data.assets.some((a) => a.symbol === fullSymbol(r.symbol)) && (
            <Field label="标的名称（可选）">
              <input
                maxLength={60}
                value={r.name}
                onChange={(e) => update({ name: e.target.value })}
                placeholder={b.label}
              />
            </Field>
          )}
          {!gold && !listed && !foreign && field("lot", "每手份数", "1")}
          {field("fee_bps", "佣金（万分之）", "0.01")}
          {field("min_fee", "单笔最低费用", "0.01")}
          {field("min_buy", "最低买入金额", "0.01")}
        </div>
        {applyFees && (
          <Button tone="link" onClick={applyFees}>
            将佣金和最低费用用于同账户其他 ETF
          </Button>
        )}
      </details>
    </div>
  )
}
