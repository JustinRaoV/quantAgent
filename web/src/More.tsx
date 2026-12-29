import { ActionGroup } from "./ui"
import { useId, useRef, useState, type ReactNode } from "react"
import { Ellipsis } from "lucide-react"

// A light dismissing menu for secondary actions; native Tab order, no
// modal focus trap. Keep actions within the current viewport at any zoom.
export function More({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const list = useRef<HTMLDivElement>(null)
  const [shown, show] = useState(false)
  const byKey = useRef(false)
  if (typeof HTMLElement.prototype.showPopover !== "function")
    return (
      <ActionGroup sheet label={label}>
        {children}
      </ActionGroup>
    )
  return (
    <>
      <button
        type="button"
        className="icon-button overflow-btn"
        title={label}
        aria-label={label}
        aria-controls={id}
        aria-expanded={shown}
        popoverTarget={id}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault()
            if (!shown) e.currentTarget.click()
            else list.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus()
          }
        }}
        onClick={(e) => {
          byKey.current = e.detail === 0
          const box = e.currentTarget.getBoundingClientRect()
          const menu = list.current!
          menu.style.right = Math.max(8, Math.min(innerWidth - 238, innerWidth - box.right)) + "px"
          if (box.bottom + 284 > innerHeight && box.top > 280) {
            menu.style.bottom = innerHeight - box.top + 5 + "px"
            menu.style.top = "auto"
          } else {
            menu.style.top = box.bottom + 6 + "px"
            menu.style.bottom = "auto"
          }
        }}
      >
        <Ellipsis />
      </button>
      <div
        ref={list}
        id={id}
        className="desk-options"
        role="group"
        aria-label={label}
        popover="auto"
        onToggle={(e) => {
          show(e.newState === "open")
          if (e.newState === "open" && byKey.current)
            list.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus()
        }}
        onClick={(e) => {
          if (e.target instanceof Element && e.target.closest("button:not([disabled])"))
            list.current?.hidePopover()
        }}
        onKeyDown={(e) => {
          if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return
          const choices = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"))
          const i = choices.indexOf(e.target as HTMLButtonElement)
          choices[(i + (e.key === "ArrowDown" ? 1 : -1) + choices.length) % choices.length]?.focus()
          e.preventDefault()
        }}
      >
        {children}
      </div>
    </>
  )
}
