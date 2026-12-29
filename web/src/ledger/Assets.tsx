import { QuoteUpdate } from "../QuoteUpdate"
import { Radio, Undo2 } from "lucide-react"
import { useEffect, useState } from "react"
import { form, number, time } from "../core/format"
import { api, err } from "../core/http"
import { categories, currencies, golden, researchable, type Quote } from "../data"
import {
  Amount,
  Button,
  ErrorLine,
  External,
  Field,
  Hint,
  IconButton,
  Inputs,
  Modal,
  Submit,
  useAction,
  useDesk,
} from "../ui"

export function Assets() {
  const { data, open, refresh, notify, ask, market } = useDesk()
  const { run, busy, error } = useAction()
  return (
    <>
      <div className="table-caption">
        <span>联网更新包含月度标的、持仓和开启跟踪的标的。行情页星标只用于研究。</span>
        <QuoteUpdate />
      </div>
      <ErrorLine error={error} />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>报价跟踪 / 名称</th>
              <th>类别</th>
              <th>报价（原币）</th>
              <th>日期 / 来源</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {data.assets.map((a) => (
              <tr key={a.symbol}>
                <td>
                  <div className="row">
                    <IconButton
                      title={(a.watching ? "取消报价跟踪 " : "跟踪报价 ") + a.symbol}
                      aria-pressed={!!a.watching}
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api("assets/" + a.symbol + "/watch", { watching: !a.watching }, "PUT")
                          await refresh()
                          notify(
                            a.watching ? "已取消额外跟踪。持仓和月度标的仍会参与更新。" : "已加入报价跟踪",
                          )
                        })
                      }
                    >
                      <Radio className={a.watching ? "tracking" : ""} />
                    </IconButton>
                    <div>
                      {researchable(a) ? (
                        <button
                          className="asset-market"
                          title={"查看行情 " + a.symbol}
                          onClick={() => market(a.symbol)}
                        >
                          {a.name}
                        </button>
                      ) : (
                        <strong>{a.name}</strong>
                      )}
                      <small>{a.symbol}</small>
                    </div>
                  </div>
                </td>
                <td>
                  {categories[a.category]}
                  <small>{a.online ? "支持行情" : "手动报价"}</small>
                </td>
                <td>
                  {number(a.quote?.price)} {a.currency}
                </td>
                <td>
                  {a.quote?.day || "—"}
                  <small>{a.quote?.source}</small>
                </td>
                <td>
                  <div className="actions">
                    <Button tone="link" onClick={() => open({ name: "quote", symbol: a.symbol })}>
                      报价
                    </Button>
                    <Button
                      disabled={busy}
                      tone="link"
                      onClick={() =>
                        void run(() =>
                          ask({
                            mode: "research",
                            symbols: [a.symbol],
                            question: "核对 " + a.name + " 已有资料",
                          }),
                        )
                      }
                    >
                      研究
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

export function AssetFields({ currency }: { currency?: string }) {
  return (
    <div className="form-grid">
      <Field label="代码">
        <input name="newSymbol" required maxLength={24} placeholder="例 000001.OF 或自定义编号" />
      </Field>
      <Field label="标的名称">
        <input name="newName" required maxLength={60} placeholder="产品全称或简称" />
      </Field>
      <Field label="类别">
        <select name="category" defaultValue="etf">
          <Inputs items={categories} />
        </select>
      </Field>
      <Field label="计价币种">
        {currency ? (
          <input name="currency" readOnly value={currency} />
        ) : (
          <select name="currency">
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
      </Field>
      <Field label="到期日（可选）">
        <input name="maturity" type="date" />
      </Field>
    </div>
  )
}

export function assetPayload(f: Record<string, string>) {
  return {
    name: f.newName,
    symbol: f.newSymbol.trim().toUpperCase(),
    category: f.category,
    currency: f.currency,
    maturity: f.maturity || null,
  }
}

export function AssetForm() {
  const { busy, error, save } = useAction()
  return (
    <Modal title="添加标的" subtitle="登记到账本并参与报价跟踪，不会新增实际持仓">
      <form className="stack" onSubmit={(e) => void save("assets", assetPayload(form(e)), "已添加标的")}>
        <AssetFields />
        <Hint>
          沪深股票或 ETF 使用 .SH、.SZ 后缀，场外基金使用 .OF，港美股使用
          .HK、.US。理财可使用自定英文代号，按实际净值更新。
        </Hint>
        <Submit busy={busy} error={error}>
          登记标的
        </Submit>
      </form>
    </Modal>
  )
}

export function QuoteForm({ symbol }: { symbol: string }) {
  const { data, refresh, notify } = useDesk()
  const { busy, error, run, save, setError } = useAction()
  const [marks, setMarks] = useState<Quote[]>([]),
    [voidKey, setVoidKey] = useState<number>()
  const fx = symbol.startsWith("FX.")
  const asset = data.assets.find((a) => a.symbol === symbol)
  useEffect(() => {
    let alive = true
    api<{ marks: Quote[] }>("prices/" + symbol)
      .then((res) => {
        if (alive) setMarks(res.marks)
      })
      .catch((e) => {
        if (alive) setError(err(e))
      })
    return () => {
      alive = false
    }
  }, [symbol, data.status.revision, setError])
  return (
    <Modal
      title={fx ? symbol.slice(3) + " 参考汇率" : asset?.name + " · 报价"}
      subtitle={symbol + " · 同一天手动估值优先于公开报价"}
    >
      <div className="stack">
        {symbol === golden && (
          <Hint>手动估值使用客户赎回价。月度计划需在「核对持仓」中单独核对今日双向报价。</Hint>
        )}
        <form className="stack" onSubmit={(e) => void save("prices", { ...form(e), symbol }, "估值已记录")}>
          <div className="form-grid">
            <Field label="估值日">
              <input type="date" max={data.today} defaultValue={data.today} name="day" required />
            </Field>
            <Amount
              name="price"
              label={fx ? "1 " + symbol.slice(3) + " 折合人民币" : "价格 (" + asset?.currency + ")"}
              positive
              precision={8}
            />
          </div>
          <Field label="数据来源">
            <input name="source" required maxLength={100} placeholder="例：基金公司公布净值" />
          </Field>
          <Submit busy={busy} error={error}>
            记录估值
          </Submit>
        </form>
        <h3>历史报价</h3>
        <div>
          {marks.slice(0, 90).map((q) => (
            <div className="list-row quote-row" key={q.id}>
              <div className="grow">
                <strong>{q.day}</strong>
                <small>
                  {q.url ? <External href={q.url}>{q.source}</External> : q.source} · {time(q.fetched)} 记录
                </small>
              </div>
              <strong>{number(q.price)}</strong>
              {!!q.manual &&
                (voidKey === q.id ? (
                  <Button
                    tone="danger"
                    busy={busy}
                    onClick={() =>
                      void run(async () => {
                        await api("prices/" + q.id + "/void", {})
                        setVoidKey(undefined)
                        await refresh()
                        notify("已撤销手动报价")
                      })
                    }
                  >
                    确认撤销
                  </Button>
                ) : (
                  <IconButton title="撤销手动报价" onClick={() => setVoidKey(q.id)}>
                    <Undo2 />
                  </IconButton>
                ))}
            </div>
          ))}
          {!marks.length && <p className="small">暂无独立报价。</p>}
        </div>
      </div>
    </Modal>
  )
}
