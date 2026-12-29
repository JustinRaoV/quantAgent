import { useSyncExternalStore } from "react"

export const isMacWindow = () => navigator.userAgent.includes("QuantAgentMac/")
const key = "qa-single-keys"
const event = "qa:keymap"

export const shortcutsEnabled = () => localStorage.getItem(key) !== "off"
export function enableShortcuts(enabled: boolean) {
  localStorage.setItem(key, enabled ? "on" : "off")
  window.dispatchEvent(new Event(event))
}
function subscribe(update: () => void) {
  window.addEventListener(event, update)
  window.addEventListener("storage", update)
  return () => {
    window.removeEventListener(event, update)
    window.removeEventListener("storage", update)
  }
}
export const useShortcuts = () => useSyncExternalStore(subscribe, shortcutsEnabled)
export function singleKey(e: KeyboardEvent) {
  if (e.metaKey || e.ctrlKey || e.altKey || !shortcutsEnabled()) return ""
  if (
    e.target instanceof Element &&
    e.target.closest("input,textarea,select,[contenteditable],[role=textbox]")
  )
    return ""
  return e.key
}

// For a read-only master/detail view. Only explicit row selectors take
// part, so arrows cannot check a box, edit a weight or run an experiment.
export const browseRows = {
  onClickCapture(event: React.MouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element)) return
    const row =
      event.target.closest("tr")?.querySelector<HTMLButtonElement>("button[data-browse]") ??
      event.target.closest<HTMLButtonElement>("button[data-browse]")
    if (row) row.focus({ preventScroll: true })
  },
  onKeyDown(event: React.KeyboardEvent<HTMLElement>) {
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey ||
      event.nativeEvent.isComposing ||
      event.defaultPrevented
    )
      return
    if (!(event.target instanceof HTMLButtonElement) || !event.target.hasAttribute("data-browse")) return
    const buttons = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button[data-browse]:enabled"),
    )
    const position = buttons.indexOf(event.target)
    if (position < 0) return
    const target: Record<string, number> = {
      ArrowDown: position + 1,
      ArrowUp: position - 1,
      Home: 0,
      End: buttons.length - 1,
    }
    if (!Object.hasOwn(target, event.key)) return
    event.preventDefault()
    const next = buttons[target[event.key]]
    if (!next || next === event.target) return
    next.focus({ preventScroll: true })
    next.click()
    next.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" })
  },
}
