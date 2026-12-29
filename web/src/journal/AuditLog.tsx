import { useEffect, useState } from "react"
import { api, err } from "../core/http"
import { time } from "../core/format"
import { ErrorLine, Modal } from "../ui"

export function AuditLog() {
  const [events, setEvents] = useState<{ id: number; action: string; ts: string; detail: string }[]>([])
  const [error, setError] = useState("")
  useEffect(() => {
    api<typeof events>("log")
      .then(setEvents)
      .catch((e) => setError(err(e)))
  }, [])
  return (
    <Modal title="变更记录" subtitle="最近 150 次账本及配置变更">
      <ErrorLine error={error} />
      {events.map((x) => (
        <div className="list-row" key={x.id}>
          <strong>{x.action}</strong>
          <small className="grow">#{x.id}</small>
          <span>
            {x.ts.slice(0, 4)}-{time(x.ts)}
          </span>
        </div>
      ))}
    </Modal>
  )
}
