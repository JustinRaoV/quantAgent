import { useCallback, useEffect, useRef, useState } from "react"
import { api, err } from "../core/http"
import { useDesk } from "../ui"
import { countText, type Status, type Progress, type Kind, type SyncMode } from "./model"

const resting: Progress = { running: false, failed: 0, issues: [] }

// One poller for the list, reader and data center. A backtest can continue
// only after the exact job the user approved has finished successfully.
export function useMarketSync(visible: boolean) {
  const { notify } = useDesk()
  const [reload, refresh] = useState(0)
  const pending = useRef<{ id: string; resolve: (ok: boolean) => void }>(undefined)
  const [status, put] = useState<Status>(),
    [failure, fail] = useState(""),
    [waiting, wait] = useState(false)

  const progress = useRef<Progress>(resting),
    gate = useRef(false),
    checking = useRef(false),
    epoch = useRef(0)
  const job = status?.job ?? resting

  const check = useCallback(async () => {
    if (checking.current || gate.current) return
    checking.current = true
    const id = ++epoch.current
    try {
      const value = await api<Status>("screen")
      if (id !== epoch.current) return
      fail("")
      put(value)
      const previous = progress.current
      const next = value.job
      // The directory and quotes commit independently. Let the reader start
      // filtering while slower quote and report requests continue.
      if (
        previous.running &&
        (!next.running || (next.listed && !previous.listed) || (next.quoted && !previous.quoted))
      )
        refresh((n) => n + 1)
      if (previous.running && !next.running)
        notify((next.phase ?? "已同步") + " · 核验 " + countText(next.updated ?? 0) + " 条")
      const request = pending.current
      if (request && (!next.running || request.id !== next.id)) {
        pending.current = undefined
        request.resolve(next.id === request.id && next.complete === true && !next.running)
      }
      progress.current = next
    } catch (e) {
      if (id === epoch.current) fail(err(e))
    } finally {
      checking.current = false
    }
  }, [notify])
  useEffect(() => {
    if (!visible) return
    void check()
    const onFocus = () => {
      if (!gate.current) void check()
    }
    window.addEventListener("focus", onFocus)
    return () => window.removeEventListener("focus", onFocus)
  }, [visible, check])
  useEffect(() => {
    if (!job.running) return
    const timer = window.setInterval(() => void check(), failure ? 5000 : 1600)
    return () => window.clearInterval(timer)
  }, [job, check, failure])

  async function sync(kind: Kind, mode: SyncMode, symbols?: string[]) {
    if (gate.current || progress.current.running) return false
    gate.current = true
    wait(true)
    fail("")
    epoch.current++
    try {
      const started = await api<Progress>("screen/sync", { mode, kind, symbols })
      progress.current = { ...resting, running: true, id: started.id }
      put((old) => ({ meta: old?.meta ?? {}, job: started }))
      if (!started.running || !started.id) {
        void Promise.resolve().then(check)
        return !!started.complete
      }
      const id = started.id
      return new Promise<boolean>((resolve) => {
        pending.current = { id, resolve }
      })
    } catch (e) {
      fail(err(e))
      notify(err(e))
      return false
    } finally {
      wait(false)
      gate.current = false
    }
  }
  async function stop() {
    try {
      await api("screen/stop", {})
      notify("等待当前请求结束")
      await check()
    } catch (e) {
      fail(err(e))
    }
  }

  useEffect(
    () => () => {
      pending.current?.resolve(false)
      pending.current = undefined
    },
    [],
  )
  return { status, job, failure, busy: waiting || job.running, reload, sync, stop }
}
