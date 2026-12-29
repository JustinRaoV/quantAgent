import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { ArrowUp, Check, ChevronRight, List } from "lucide-react"
import { Modal } from "./ui"
import "./topics.css"

type Destination = { name: string; node: HTMLElement }
type Props<T extends string> = {
  label: string
  items: readonly T[]
  value: T
  select: (key: T) => void
  className: string
}

// Keep horizontally scrollable tabs reachable even without a trackpad.
// Build the index from visible headings at open time; titles change with
// dates, selected assets and holding periods.
export function Topics<T extends string>({ label, items, value, select, className }: Props<T>) {
  const row = useRef<HTMLElement>(null)
  const [sections, show] = useState<Destination[]>()
  useLayoutEffect(() => {
    const el = row.current!
    const reveal = () => {
      const current = el.querySelector<HTMLElement>('[aria-pressed="true"]')
      if (!current || !el.clientWidth) return
      const { left, right } = current.getBoundingClientRect()
      const box = el.getBoundingClientRect()
      if (left < box.left + 8 || right > box.right - 8) {
        el.scrollLeft += left - box.left + (current.offsetWidth - el.clientWidth) / 2
      }
    }
    const observer = new ResizeObserver(reveal)
    observer.observe(el)
    reveal()
    return () => observer.disconnect()
  }, [value])
  useEffect(() => {
    const close = () => show(undefined)
    window.addEventListener("popstate", close)
    return () => window.removeEventListener("popstate", close)
  }, [])
  function index() {
    const container = row.current?.closest(".cy-work,.aa-detail")
    const nodes = Array.from(container?.querySelectorAll<HTMLElement>("h2") ?? [])
    show(
      nodes
        .filter((n) => n.offsetHeight && !n.closest("dialog"))
        .map((node) => ({ node, name: node.innerText })),
    )
  }
  function to(node?: HTMLElement) {
    show(undefined)
    requestAnimationFrame(() => {
      if (!node) {
        window.scrollTo(0, 0)
        document.querySelector<HTMLElement>("main")?.focus({ preventScroll: true })
        return
      }
      node.tabIndex = -1
      node.focus({ preventScroll: true })
      node.scrollIntoView({ block: "start" })
    })
  }
  return (
    <div className="topic-bar">
      <nav
        aria-label={label}
        className={className}
        ref={row}
        onKeyDown={(e) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return
          const buttons = Array.from(row.current!.querySelectorAll("button"))
          const at = buttons.indexOf(e.target as HTMLButtonElement)
          if (at < 0) return
          e.preventDefault()
          const i =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? buttons.length - 1
                : (at + (e.key === "ArrowLeft" ? -1 : 1) + buttons.length) % buttons.length
          buttons[i].focus()
        }}
      >
        {items.map((k) => (
          <button key={k} type="button" aria-pressed={k === value} onClick={() => select(k)}>
            {k}
          </button>
        ))}
      </nav>
      <button
        className="topic-index"
        aria-label={label + "目录"}
        title="全部专题与本页目录"
        aria-expanded={!!sections}
        aria-haspopup="dialog"
        onClick={index}
      >
        <List />
        <span>目录</span>
      </button>
      {sections &&
        createPortal(
          <Modal title={label + "目录"} onDismiss={() => show(undefined)}>
            <div className="topic-menu">
              <div className="topic-grid">
                {items.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={value === k}
                    onClick={() => {
                      show(undefined)
                      select(k)
                    }}
                  >
                    {k}
                    {value === k && <Check />}
                  </button>
                ))}
              </div>
              <div className="topic-top">
                <h3>{value}</h3>
                <button type="button" onClick={() => to()}>
                  回到顶部
                  <ArrowUp />
                </button>
              </div>
              {sections.map(({ node, name }, i) => (
                <button key={i} type="button" onClick={() => to(node)}>
                  {name}
                  <ChevronRight />
                </button>
              ))}
            </div>
          </Modal>,
          document.body,
        )}
    </div>
  )
}
