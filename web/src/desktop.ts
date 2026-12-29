import { useEffect, useLayoutEffect, useRef } from "react"
import { isMacWindow } from "./keys"

// Only the signed local window registers this one-way presentation channel.
// It is optional so existing windows can finish their work during an upgrade.
type Channel = { postMessage: (body: unknown) => void }
const bridge =
  typeof window === "undefined"
    ? undefined
    : (window as Window & { webkit?: { messageHandlers?: { workspace?: Channel } } }).webkit?.messageHandlers
        ?.workspace
export const appKit = !!bridge && isMacWindow()
if (appKit) document.documentElement.dataset.appkit = "true"

export type ListEntry = {
  id: string
  title: string
  subtitle: string
  price?: string
  change?: string
  amountChange?: string
  valuation?: string
  line?: number[]
  peer?: string
  studyable?: boolean
}
export type Folder = { id: string; title: string }
export type SourceList = {
  mode: "quotes" | "studies"
  entries: ListEntry[]
  groups: Folder[]
  group: string
  query: string
  order: string
  sort: Folder[]
  active: string
  marked: string[]
  saved: string[]
  staged?: string[]
  status: string
}
export type DesktopAction = { action: string; value: string }

export function sendDesktop(message: object) {
  if (appKit) bridge!.postMessage(message)
}

export function useDesktopAction(enabled: boolean, onAction: (event: DesktopAction) => void) {
  const handler = useRef(onAction)
  useLayoutEffect(() => {
    handler.current = onAction
  })
  useEffect(() => {
    if (!appKit || !enabled) return
    const receive = (event: Event) => {
      const payload: unknown = (event as CustomEvent).detail
      if (document.querySelector("dialog[open]") || !payload || typeof payload !== "object") return
      const { action, value } = payload as DesktopAction
      if (typeof action === "string" && typeof value === "string") handler.current({ action, value })
    }
    window.addEventListener("qa:action", receive)
    return () => window.removeEventListener("qa:action", receive)
  }, [enabled])
}

export function useSourceList(visible: boolean, source: SourceList, handle: (event: DesktopAction) => void) {
  useDesktopAction(visible, handle)
  const { mode, entries, active, marked, saved, staged, status, group, query, order, sort, groups } = source
  const known = useRef(new Map<string, ListEntry>())
  useLayoutEffect(() => {
    if (!appKit || !visible) return
    return () => {
      known.current.clear()
      sendDesktop({ kind: "hide", mode })
    }
  }, [visible, mode])
  // Scrolling, selecting neighbours and editing a search must not keep
  // sending the entire catalogue of sparklines through the WebKit bridge.
  useLayoutEffect(() => {
    if (!visible || !appKit) return
    if (mode === "studies") return sendDesktop({ kind: "rows", mode, entries })
    const seen = known.current
    const reset = seen.size + entries.length > 30000
    if (reset) seen.clear()
    const updates = entries.filter((entry) => seen.get(entry.id) !== entry)
    sendDesktop({ kind: "rows", mode, entries: updates, ids: entries.map((r) => r.id), reset })
    for (const entry of updates) seen.set(entry.id, entry)
  }, [visible, mode, entries])
  useLayoutEffect(() => {
    if (visible && appKit)
      sendDesktop({
        kind: "selection",
        mode,
        active,
        marked,
        saved,
        staged: staged ?? [],
        status,
        group,
        query,
        order,
        sort,
        groups,
      })
  }, [visible, mode, active, marked, saved, staged, status, group, query, order, sort, groups, entries])
}

export function presentSheet(node: HTMLDialogElement) {
  node.showModal()
  sendDesktop({ kind: "sheet", open: true })
  return () => {
    node.close()
    sendDesktop({ kind: "sheet", open: !!document.querySelector("dialog[open]") })
  }
}
