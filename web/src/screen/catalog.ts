import { companyArea, decodeFilters, type Filters } from "./criteria"
import { useEffect, useRef, useState } from "react"
import { api, err } from "../core/http"
import { useDesk } from "../ui"
import type { Kind, List, Security } from "./model"

// Normalize at the read boundary, including snapshots saved by older releases.
// The original exchange data stays intact for source checks.
export async function marketList(kind: Kind) {
  const list = await api<List>("screen/list/" + kind)
  if (kind === "stock") {
    for (const row of list.items) if (row.area) row.area = companyArea(row.area)
  }
  return list
}

// One snapshot per venue type per window, shared by the reader and the grid.
// A watch edit may finish while an earlier read is still on the way.
export function useCatalog(kind: Kind, visible: boolean, reload: number) {
  const { notify } = useDesk()
  const [board, put] = useState<List>()
  const [failure, fail] = useState("")
  const [attempt, again] = useState(0)
  const version = useRef(0)
  const changing = useRef(false)
  const retry = () => again((n) => n + 1)
  const watchEvent = "qa-watch-updated-" + kind
  useEffect(() => {
    if (!visible) return
    const refresh = (e: StorageEvent) => {
      if (e.key === watchEvent) retry()
    }
    window.addEventListener("storage", refresh)
    return () => window.removeEventListener("storage", refresh)
  }, [visible, watchEvent])
  useEffect(() => {
    if (!visible) return
    let done = false
    const before = version.current
    fail("")
    void marketList(kind)
      .then((next) => {
        if (!done) put((old) => (old && before !== version.current ? { ...next, watch: old.watch } : next))
      })
      .catch((e) => {
        if (!done) fail(err(e))
      })
    return () => {
      done = true
    }
  }, [kind, visible, reload, attempt])
  async function star(r: Security) {
    if (!board || changing.current || kind !== r.kind) return
    changing.current = true
    try {
      const watching = !board.watch.includes(r.symbol)
      const watch = await api<string[]>(kind === "etf" ? "markets/watch" : "screen/watch", {
        symbol: r.symbol,
        watching,
      })
      version.current++
      put((old) => (old ? { ...old, watch } : old))
      localStorage.setItem(watchEvent, String(Date.now()))
      notify(r.name + (watching ? " 已加入自选" : " 已移出自选"))
    } catch (e) {
      fail(err(e))
    } finally {
      changing.current = false
    }
  }
  return { board, failure, retry, star }
}
export type Catalog = ReturnType<typeof useCatalog>
export interface Reading {
  restore?: ReaderState
  symbols: string[]
  from?: Kind
  results?: string[]
  metrics?: boolean
  peek?: boolean
}
export interface GridQuery {
  kind: Kind
  text: string
  peer?: string
  watch?: boolean
  filters?: Filters
}

export type Peer = { kind: Kind; key: string; name: string }
export type ReaderState = {
  query: string
  group: string
  order: string
  picked: string
  marked: string[]
  peer?: Peer
}
type Preset = { name: string; filters: Filters }
export const storeName = (kind: Kind) => "qa-screen-" + kind + "-saved"
export function readSaved(kind: Kind): Preset[] {
  try {
    const arr = JSON.parse(localStorage.getItem(storeName(kind)) || "[]")
    return Array.isArray(arr)
      ? arr
          .filter((x) => typeof x?.name === "string")
          .map((x) => ({ name: x.name, filters: decodeFilters(x.filters) }))
      : []
  } catch {
    return []
  }
}

// Use the exact same filters as the grid, with today's local snapshot.
function allScreens() {
  return (["etf", "stock"] as const).flatMap((kind) =>
    readSaved(kind).map((p) => ({
      id: kind + ":" + p.name,
      title: (kind === "etf" ? "ETF" : "股票") + " · " + p.name,
      kind,
      filters: p.filters,
    })),
  )
}
export function useScreens() {
  const [saved, set] = useState(allScreens)
  useEffect(() => {
    const read = () => set(allScreens())
    const changed = (e: StorageEvent) => {
      if (!e.key || e.key === storeName("etf") || e.key === storeName("stock")) read()
    }
    window.addEventListener("storage", changed)
    window.addEventListener("qa:screens", read)
    return () => {
      window.removeEventListener("storage", changed)
      window.removeEventListener("qa:screens", read)
    }
  }, [])
  return saved
}
