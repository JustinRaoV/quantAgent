import { ChevronLeft, ChevronRight, Undo2 } from "lucide-react"
import { useEffect, useState } from "react"
import { form, money, number } from "../core/format"
import { api, err } from "../core/http"
import { kinds, type Entry } from "../data"
import { Button, Empty, ErrorLine, Field, Hint, IconButton, Modal, Submit, useAction, useDesk } from "../ui"

export function Entries() {
  const { data, open } = useDesk()
  const [page, setPage] = useState(0),
    [account, setAccount] = useState(""),
    [symbol, setSymbol] = useState("")
  const [log, setLog] = useState<{ items: Entry[]; total: number } | null>(null),
    [error, setError] = useState("")
  const limit = 40
  useEffect(() => {
    let live = true
    const params = new URLSearchParams({ offset: String(page * limit), limit: String(limit) })
    if (account) params.set("account", account)
    if (symbol) params.set("symbol", symbol)
    api<{ items: Entry[]; total: number }>("entries?" + params.toString())
      .then((items) => {
        if (live) {
          setLog(items)
          setError("")
        }
      })
      .catch((e) => {
        if (live) setError(err(e))
      })
    return () => {
      live = false
    }
  }, [data.status.revision, page, account, symbol])
  const lookup = (id: number) => data.portfolio.accounts.find((a) => a.id === id)?.name
  return (
    <>
      <div className="filters">
        <select
          aria-label="筛选账户"
          value={account}
          onChange={(e) => {
            setAccount(e.target.value)
            setPage(0)
          }}
        >
          <option value="">全部账户</option>
          {data.portfolio.accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select
          aria-label="筛选标的"
          value={symbol}
          onChange={(e) => {
            setSymbol(e.target.value)
            setPage(0)
          }}
        >
          <option value="">全部标的</option>
          {data.assets.map((a) => (
            <option key={a.symbol}>{a.symbol}</option>
          ))}
        </select>
      </div>
      <ErrorLine error={error} />
      {log && !log.items.length ? (
        <Empty title="这里还没有流水" />
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>日期 / 账户</th>
                <th>记录</th>
                <th>份额 × 单价</th>
                <th>金额 / 成交额</th>
                <th>费用</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {log?.items.map((e) => (
                <tr key={e.id} className={e.voided ? "voided" : ""}>
                  <td>
                    {e.day}
                    <small>
                      {lookup(e.account)} {e.destination && " → " + lookup(e.destination)}
                    </small>
                  </td>
                  <td>
                    {kinds[e.kind]} {e.symbol}
                    <small className="clip" title={e.note || e.ref}>
                      {e.note || e.ref}
                    </small>
                  </td>
                  <td>
                    {e.quantity != null ? number(e.quantity) + (e.price ? " × " + number(e.price) : "") : "—"}
                  </td>
                  <td>{money(e.amount ?? e.gross, e.currency)}</td>
                  <td>{money(e.fee, e.currency)}</td>
                  <td>
                    {e.voided ? (
                      <small title={e.void_reason || ""}>已撤销</small>
                    ) : (
                      <Button tone="quiet" onClick={() => open({ name: "void", entry: e })}>
                        <Undo2 />
                        撤销
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {log && log.total > limit && (
        <div className="pager">
          <IconButton disabled={page === 0} title="上一页" onClick={() => setPage(page - 1)}>
            <ChevronLeft />
          </IconButton>
          <span>
            {page + 1} / {Math.ceil(log.total / limit)}
          </span>
          <IconButton
            title="下一页"
            disabled={(page + 1) * limit >= log.total}
            onClick={() => setPage(page + 1)}
          >
            <ChevronRight />
          </IconButton>
        </div>
      )}
    </>
  )
}

export function VoidEntry({ entry }: { entry: Entry }) {
  const { busy, error, save } = useAction()
  return (
    <Modal
      title="撤销流水"
      subtitle={entry.day + " · " + kinds[entry.kind] + " · " + (entry.symbol || "现金")}
    >
      <form
        className="stack"
        onSubmit={(e) => void save("entries/" + entry.id + "/void", form(e), "流水已撤销，账本已重新计算")}
      >
        <Hint kind="warn">将重算此后全部持仓和收益，原始记录保留。撤销流水无法撤销机构的真实成交。</Hint>
        <Field label="更正原因">
          <textarea name="reason" required maxLength={300} rows={3} />
        </Field>
        <Submit busy={busy} error={error} danger>
          确认撤销
        </Submit>
      </form>
    </Modal>
  )
}
