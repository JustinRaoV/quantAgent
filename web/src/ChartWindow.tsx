import { presentSheet } from "./desktop"
import { useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Maximize2, Minimize2 } from "lucide-react"

// Keep the embedded chart's space in the page. Native dialog focus containment
// and an explicit return target make zooming a round trip, even deep in a study.
export function useChartWindow() {
  const [wide, expand] = useState(false)
  const [height, size] = useState(0)
  const dialog = useRef<HTMLDialogElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const original = useRef(0)
  const restore = useRef(false)
  function close() {
    restore.current = true
    expand(false)
  }
  useLayoutEffect(() => {
    if (!wide) {
      if (restore.current) trigger.current?.focus({ preventScroll: true })
      restore.current = false
      return
    }
    const node = dialog.current!
    const update = () => size(Math.max(258, Math.min(820, Math.floor(window.innerHeight * 0.85) - 216)))
    update()
    const dismiss = presentSheet(node)
    node.querySelector<HTMLElement>("[role=slider]")?.focus({ preventScroll: true })
    const back = () => expand(false)
    window.addEventListener("popstate", back)
    window.addEventListener("resize", update)
    return () => {
      dismiss()
      window.removeEventListener("popstate", back)
      window.removeEventListener("resize", update)
    }
  }, [wide])
  const label = wide ? "收起图表" : "放大图表"
  const button = (
    <button
      type="button"
      className="chart-size"
      ref={wide ? undefined : trigger}
      title={label}
      aria-label={label}
      aria-haspopup={wide ? undefined : "dialog"}
      onClick={(e) => {
        if (wide) return close()
        original.current = e.currentTarget.closest<HTMLElement>("[data-chart-frame]")?.offsetHeight ?? 0
        expand(true)
      }}
    >
      {wide ? <Minimize2 /> : <Maximize2 />}
    </button>
  )
  function present(content: ReactNode, title: string, detail?: string, customClass?: string) {
    if (!wide) return content
    return (
      <dialog
        className={customClass || "chart-window"}
        aria-label={"放大" + title + "图表"}
        ref={dialog}
        onCancel={(e) => {
          e.preventDefault()
          e.stopPropagation()
          close()
        }}
      >
        {detail && (
          <div className="chart-window-heading">
            <h2>{title}</h2>
            <span>{detail}</span>
          </div>
        )}
        {content}
      </dialog>
    )
  }
  const frame = { "data-chart-frame": "", style: wide ? { minHeight: original.current } : undefined }
  return { wide, frame, present, button, close, height: wide ? height || 300 : undefined }
}
