import type { KeyboardEvent } from "react"

// Indices address observations. A ledger may have sparse records while a simulation includes its initial deposit.
export function moveCursor(e: KeyboardEvent, index: number, last: number, select: (next?: number) => void) {
  if (e.key === "Escape") {
    select()
    return
  }
  const next = new Map([
    ["ArrowLeft", index - 1],
    ["ArrowDown", index - 1],
    ["ArrowRight", index + 1],
    ["ArrowUp", index + 1],
    ["PageUp", index + 20],
    ["PageDown", index - 20],
    ["Home", 0],
    ["End", last],
  ]).get(e.key)
  if (next === undefined) return
  e.preventDefault()
  select(Math.max(0, Math.min(next, last)))
}
