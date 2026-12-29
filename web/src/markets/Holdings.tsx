import { useState, useEffect } from "react"
import { Bot, Download } from "lucide-react"
import { api, err } from "../core/http"
import { color, pct } from "../core/format"
import { Button, ErrorLine, External, Hint, Modal, useAction, useDesk } from "../ui"
import { stamp, type Item } from "./model"
import { encode, saveCsv } from "../csv"
import "./holdings.css"

interface Basket {
  day: string
  funds: { name: string; symbol: string; total: string; count: number; fetched: string; url: string }[]
  rows: { code: string; name: string; count: number; weights: (string | null)[]; common: string | null }[]
  shared: number
  weight: string | null
}
interface Disclosures {
  groups: Basket[]
  skipped: { symbol: string; name: string; reason: string; missing: boolean }[]
}
function HoldingsTable({ group: g, items }: { group: Basket; items: Item[] }) {
  const [only, choose] = useState(false)
  const compare = g.funds.length > 1
  const rows = only ? g.rows.filter((r) => r.common != null) : g.rows
  const largest = Math.max(...g.rows.flatMap((row) => row.weights.map(Number)), 1)
  const hue = (s: string) =>
    color(
      Math.max(
        0,
        items.findIndex((q) => q.symbol === s),
      ),
    )
  const first = g.funds[0]
  return (
    <section className="m-basket">
      <div className="m-hold-title">
        <h3>
          {g.day} <small>报告期末</small>
        </h3>
        {compare && (
          <div className="m-range" role="group" aria-label="披露范围">
            <button aria-pressed={!only} onClick={() => choose(false)}>
              全部 {g.rows.length}
            </button>
            <button aria-pressed={only} disabled={!g.shared} onClick={() => choose(true)}>
              共同 {g.shared}
            </button>
          </div>
        )}
      </div>
      <div className="m-hold-kpis">
        {compare ? (
          <>
            <span>
              参与比较 <b>{g.funds.length} 只</b>
            </span>
            <span>
              共同证券 <b>{g.shared} 只</b>
            </span>
            <span>
              共同权重 <b>{pct(g.weight)}</b>
            </span>
          </>
        ) : (
          <>
            <span>
              披露节选 <b>{first.count} 只</b>
            </span>
            <span>
              占基金净值 <b>{pct(first.total)}</b>
            </span>
          </>
        )}
      </div>
      <div className="m-period-table" role="region" tabIndex={0} aria-label="重仓明细，左右滚动查看更多">
        <table aria-label="报告期重仓明细">
          <thead>
            <tr>
              <th scope="col">
                证券名称<small>证券代码</small>
              </th>
              {g.funds.map((f) => (
                <th key={f.symbol} scope="col" title={f.name}>
                  <span>
                    <i style={{ background: hue(f.symbol) }} />
                    {f.name}
                  </span>
                  <small>{f.symbol}</small>
                </th>
              ))}
              {compare && (
                <th scope="col">
                  共同权重<small>逐只取低</small>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.code + r.name}>
                <th scope="row">
                  {r.name}
                  <small>{r.code}</small>
                </th>
                {r.weights.map((w, i) => (
                  <td key={g.funds[i].symbol}>
                    {w == null ? (
                      <span className="m-missing">—</span>
                    ) : (
                      <div className="m-weight">
                        <i
                          style={{
                            width: (Number(w) * 100) / largest + "%",
                            background: hue(g.funds[i].symbol),
                          }}
                        />
                        <span>{pct(w)}</span>
                      </div>
                    )}
                  </td>
                ))}
                {compare && <td>{pct(r.common)}</td>}
              </tr>
            ))}
          </tbody>
          {!only && (
            <tfoot>
              <tr>
                <th scope="row">披露合计</th>
                {g.funds.map((f) => (
                  <td key={f.symbol}>{pct(f.total)}</td>
                ))}
                {compare && <td>{pct(g.weight)}</td>}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {compare && (
        <p>
          只对照股票代码及名称都相同的证券。共同权重为每只共同证券在各基金中最低权重的合计。不同类别证券分开统计，空白项表示未列入节选，不能推断实际持股为零。
        </p>
      )}
      <details>
        <summary>天天基金 · 报告期持仓来源</summary>
        {g.funds.map((f) => (
          <p key={f.symbol}>
            <External href={f.url}>
              {f.name} · {f.symbol}
            </External>
            　{stamp(f.fetched)} 读取
          </p>
        ))}
      </details>
    </section>
  )
}
function download(groups: Basket[]) {
  const data = [
    encode([
      "报告期末",
      "基金代码",
      "基金简称",
      "证券代码",
      "证券名称",
      "占基金净值 (%)",
      "披露合计 (%)",
      "组内基金数",
      "共同证券最低权重 (%)",
      "来源",
      "读取时间",
    ]),
  ]
  for (const g of groups) {
    g.funds.forEach((f, i) => {
      for (const r of g.rows)
        if (r.weights[i] != null)
          data.push(
            encode([
              g.day,
              f.symbol,
              f.name,
              r.code,
              r.name,
              r.weights[i],
              f.total,
              g.funds.length,
              r.common,
              f.url,
              f.fetched,
            ]),
          )
    })
  }
  saveCsv(data, "ETF-重仓披露.csv")
}
export default function Holdings({
  items,
  close,
  update,
  updating,
}: {
  items: Item[]
  close: () => void
  update: (symbols: string[]) => void
  updating: boolean
}) {
  const { ask } = useDesk()
  const { busy, run, error } = useAction()
  const [result, put] = useState<Disclosures>()
  const [failure, fail] = useState("")
  const symbols = items.map((q) => q.symbol)
  const key = symbols.join(",")
  useEffect(() => {
    let off = false
    void api<Disclosures>("markets/disclosures", { symbols: key.split(",") })
      .then((x) => {
        if (!off) put(x)
      })
      .catch((e) => {
        if (!off) fail(err(e))
      })
    return () => {
      off = true
    }
  }, [key])
  const missing = result?.skipped.filter((s) => s.missing) ?? []
  return (
    <Modal
      title={items.length > 1 ? "基金重仓对照" : "基金重仓明细"}
      subtitle="各基金报告期末前十大股票 · 占当期基金净值比例"
      wide={items.length > 1}
      onDismiss={close}
    >
      <div className="m-period m-holdings">
        <ErrorLine error={failure || error} />
        {!result && !failure && <p role="status">正在读取本机披露记录…</p>}
        {result && (
          <>
            {result.groups.length > 1 && (
              <Hint kind="warn">报告期不同，已分组展示。仅同一报告期内计算重叠。</Hint>
            )}
            {result.skipped.length > 0 && (
              <p>{result.skipped.map((q) => q.name + " · " + q.reason).join("。")}</p>
            )}
            {result.groups.map((g) => (
              <HoldingsTable group={g} items={items} key={g.day} />
            ))}
            <p>
              基金定期报告存在披露时差，此处只反映已披露的股票节选，不能据此判断当前仓位或全部持仓的重叠程度。数据不参与历史回测。
            </p>
          </>
        )}
      </div>
      <div className="modal-footer m-hold-actions">
        {!!result?.groups.length && (
          <Button onClick={() => download(result.groups)} tone="quiet">
            <Download />
            导出全部重仓 CSV
          </Button>
        )}
        <Button onClick={close}>关闭</Button>
        {missing.length ? (
          <Button
            disabled={updating}
            onClick={() => {
              close()
              update(missing.map((v) => v.symbol))
            }}
          >
            更新缺失资料
          </Button>
        ) : (
          !!result?.groups.length && (
            <Button
              tone="solid"
              busy={busy}
              onClick={() =>
                void run(async () => {
                  await ask({ mode: "etf", question: "比较基金重仓与持股重合度", online: false, symbols })
                  close()
                })
              }
            >
              <Bot />
              助理复核重仓
            </Button>
          )
        )}
      </div>
    </Modal>
  )
}
