import { readSequence } from "../core/reads"
import { useCallback, useEffect, useRef, useState } from "react"
import { api, err } from "../core/http"
import { endpoint, type Design, type Info, type Progress, type Report, type Slot } from "./model"

// The cached paths are about a megabyte each. Poll only job metadata, and load
// the chosen path once when its version / reveal state changes.
export function useReport(slot: Slot, visible = true) {
  const [info, setInfo] = useState<Info>()
  const [data, setData] = useState<Report | null>()
  const [problem, fail] = useState("")
  const [fetchProblem, failed] = useState("")
  const [busy, working] = useState(false)
  const [reload, retry] = useState(0)
  const [reads] = useState(readSequence)
  const fetching = useRef(false)
  const refresh = useCallback(async () => {
    const current = reads.begin()
    try {
      const r = await api<Info>(endpoint)
      if (current()) {
        setInfo(r)
        fail("")
      }
    } catch (e) {
      if (current()) fail(err(e))
    }
  }, [reads])
  const running = !!info?.job.running
  useEffect(() => {
    if (!visible) return
    void refresh()
    const refetch = () => {
      if (!document.hidden && !fetching.current) void refresh()
    }
    window.addEventListener("focus", refetch)
    return () => {
      reads.invalidate()
      window.removeEventListener("focus", refetch)
    }
  }, [visible, refresh, reload, reads])
  useEffect(() => {
    if (!running || !visible) return
    const handle = window.setInterval(() => {
      if (!fetching.current) void refresh()
    }, 1400)
    return () => clearInterval(handle)
  }, [running, visible, refresh])
  const record = info?.cache[slot]
  const known = !!info
  const checkStamp = slot === "custom" ? null : info?.checks
  useEffect(() => {
    if (!visible || !known) return
    let live = true
    failed("")
    setData(undefined)
    if (!record?.id && !record?.invalid) {
      setData(null)
      return
    }
    void api<Report | null>(endpoint + "/result?slot=" + slot)
      .then((r) => {
        if (live) setData(r)
      })
      .catch((e) => {
        if (live) {
          setData(null)
          failed(err(e))
        }
      })
    return () => {
      live = false
    }
  }, [visible, slot, record?.id, record?.as_of, record?.invalid, record?.revealed, checkStamp, known, reload])
  async function action<T>(fn: () => Promise<T>): Promise<T | undefined> {
    if (fetching.current) return
    fetching.current = true
    reads.invalidate()
    working(true)
    fail("")
    try {
      return await fn()
    } finally {
      working(false)
      fetching.current = false
    }
  }
  const update = (job: Progress) => {
    setInfo((i) => (i ? { ...i, job } : i))
    return job
  }
  const run = (design: Design, fingerprint: string, compare_controls = false) =>
    action(async () => update(await api<Progress>(endpoint, { design, fingerprint, compare_controls })))
  const cancel = () =>
    action(async () => update(await api<Progress>(endpoint, {}, "DELETE"))).catch((e) => fail(err(e)))
  const reveal = (id: string) =>
    action(async () => {
      const r = await api<Report>(endpoint + "/reveal", { id })
      setData(r)
      await refresh()
    }).catch((e) => fail(err(e)))
  const report =
    data && data.slot === slot && data.id === record?.id && data.revealed === record?.revealed
      ? data
      : undefined
  return {
    report,
    info,
    run,
    cancel,
    reveal,
    busy,
    refresh: () => retry((n) => n + 1),
    loading: !known || data === undefined || (!!data && !report),
    problem: problem || fetchProblem,
    job: info?.job,
  }
}
