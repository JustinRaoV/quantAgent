import { useState, useCallback, useEffect } from "react"
import { api, err } from "../core/http"
import { updateHistory, type SyncIssue } from "../lab/history"
import { useAction, useDesk } from "../ui"
import {
  participants,
  type CadenceLaunch,
  type CadenceStudy,
  type Budget,
  type Frequency,
} from "./cadenceData"
import { root } from "./model"
type Criteria = { source: "auto" | "local" | "sample"; years: number }
const initial: Criteria = { source: "auto", years: 0 }
const path = root + "/cadence"

export function useCadence(visible: boolean, ordinary: boolean, launch?: CadenceLaunch) {
  const [budget, replace] = useState<Budget | undefined>(() =>
    launch ? { capital: launch.capital, weights: launch.weights } : undefined,
  )
  const [editing, edit] = useState(false)
  const { data } = useDesk()
  const [criteria, set] = useState(initial)
  const [report, receive] = useState<CadenceStudy>()
  const [selected, select] = useState<Frequency>(launch?.frequency ?? "monthly")
  const [problem, fail] = useState("")
  const [pending, loading] = useState(true)
  const [sync, phase] = useState("")
  const [failed, retain] = useState<SyncIssue[]>([])
  const { run, busy, error, setError } = useAction()
  const preview = data.status.preview === "sample"
  const change = useCallback(
    (options: Criteria) => {
      setError("")
      set({ ...options })
    },
    [setError],
  )
  useEffect(() => {
    if (!visible) return
    let active = true
    loading(true)
    fail("")
    api<CadenceStudy>(path + "?source=" + criteria.source + "&years=" + criteria.years, budget)
      .then((d) => {
        if (active) receive(d)
      })
      .catch((e) => {
        if (active) fail(err(e))
      })
      .finally(() => {
        if (active) loading(false)
      })
    return () => {
      active = false
    }
  }, [criteria, visible, budget])

  function refresh(retry = false) {
    if (!report || ordinary || preview || pending) return
    const symbols = retry ? failed : report.missing.length ? report.missing : participants(report)
    void run(async () => {
      const result = await updateHistory(
        symbols.map((item) => item.symbol),
        phase,
      )
      retain(result.failed)
      if (result.failed.length) {
        // A partial refresh must not relabel an earlier comparison as current.
        if (report.synthetic && report.missing.length) change(initial)
        return
      }
      change({ source: "local", years: report.years })
    })
  }

  function adjust(next: Budget) {
    if (!report || pending || busy) return
    edit(false)
    retain([])
    replace({ capital: next.capital, weights: next.weights })
    change({ source: report.synthetic ? "auto" : "local", years: report.years })
  }
  return {
    report,
    selected,
    select,
    problem,
    pending,
    sync,
    failed,
    busy,
    error,
    preview,
    refresh,
    adjust,
    editing,
    edit,
    today: data.today,
    reset: () => change(initial),
    sample: () => change({ source: "sample", years: 0 }),
    period: (years: number) => change({ source: "local", years }),
  }
}
