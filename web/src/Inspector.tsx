import { useCallback, useRef, useState, type CSSProperties } from "react"
import { PanelRightClose, PanelRightOpen } from "lucide-react"
import { IconButton, useNarrow } from "./ui"
import { useShortcuts } from "./keys"
import "./inspector.css"

type Options = {
  id: string
  label: string
  // Minimum usable widths of the main view and the trailing pane, in px.
  main: number
  min: number
  max: number
  initial: number
  breakpoint?: number
  defaultOpen?: boolean
}

// A splitter only controls presentation. Never unmount a draft to hide its
// inspector, and never persist an automatic clamp caused by resizing the window.
export function useInspector({
  id,
  label,
  main,
  min,
  max,
  initial,
  breakpoint = 1080,
  defaultOpen = true,
}: Options) {
  const singles = useShortcuts()
  const key = "qa-pane-" + id
  const narrow = useNarrow(breakpoint)
  const [preference, prefer] = useState<boolean | undefined>(() => {
    const saved = localStorage.getItem(key)
    return saved === null ? undefined : saved === "open"
  })
  const [requested, request] = useState(() => {
    const width = Number(localStorage.getItem(key + "-width"))
    return width >= min && width <= max ? width : initial
  })
  const [space, size] = useState(0)
  const measure = useCallback((el: HTMLDivElement | null) => {
    if (!el) return
    const observer = new ResizeObserver(([entry]) => {
      const n = Math.floor(entry.contentRect.width)
      if (n > 0) size(n)
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  // Until ResizeObserver has delivered a width, render the saved/default
  // split. Starting at the minimum moves the handle under the pointer.
  const upper = space ? Math.max(min, Math.min(max, space - main - 18)) : max
  const clamp = (w: number) => Math.max(min, Math.min(upper, Math.round(w)))
  const width = clamp(requested)
  const available = !narrow && (!space || space >= main + min + 18)
  const open = available && (preference ?? defaultOpen)
  const drag = useRef<{ x: number; width: number; id: number }>(undefined)
  function show(value: boolean) {
    prefer(value)
    localStorage.setItem(key, value ? "open" : "closed")
  }
  function commit(value: number) {
    request(value)
    localStorage.setItem(key + "-width", String(value))
  }
  const hint = (open ? "收起" : "显示") + label
  const toggle = available ? (
    <IconButton
      data-inspector={id}
      aria-expanded={open}
      title={hint}
      aria-keyshortcuts={singles ? "]" : undefined}
      className="inspector-toggle"
      onClick={() => show(!open)}
    >
      {open ? <PanelRightClose /> : <PanelRightOpen />}
    </IconButton>
  ) : null
  const divider = open ? (
    <div
      className="inspector-divider"
      tabIndex={0}
      role="separator"
      aria-orientation="vertical"
      aria-label={label + "宽度"}
      aria-valuemin={min}
      aria-valuemax={upper}
      aria-valuenow={width}
      aria-valuetext={width + " 像素"}
      title="拖动或用方向键调整宽度，双击或回车恢复默认"
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        e.currentTarget.setPointerCapture(e.pointerId)
        drag.current = { x: e.clientX, width, id: e.pointerId }
      }}
      onPointerMove={(e) => {
        const prev = drag.current
        if (prev?.id === e.pointerId) request(clamp(prev.width + prev.x - e.clientX))
      }}
      onPointerUp={(e) => {
        const prev = drag.current
        if (prev?.id !== e.pointerId) return
        if (Math.abs(prev.x - e.clientX) > 1) commit(clamp(prev.width + prev.x - e.clientX))
        drag.current = undefined
      }}
      onLostPointerCapture={() => {
        if (drag.current) request(drag.current.width)
        drag.current = undefined
      }}
      onDoubleClick={() => commit(initial)}
      onKeyDown={(e) => {
        if (e.metaKey || e.ctrlKey || e.altKey) return
        const delta = e.shiftKey ? 36 : 12
        const next: Record<string, number> = {
          ArrowLeft: clamp(width + delta),
          ArrowRight: clamp(width - delta),
          Home: min,
          End: upper,
          Enter: initial,
        }
        if (!Object.hasOwn(next, e.key)) return
        e.preventDefault()
        commit(next[e.key])
      }}
    >
      <i />
    </div>
  ) : null
  const layout = {
    ref: measure,
    "data-pane": available ? (open ? "open" : "closed") : undefined,
    style: { "--inspector": width + "px" } as CSSProperties,
  }
  return { layout, divider, toggle, show, open, available }
}
