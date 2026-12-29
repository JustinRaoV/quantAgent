import { useEffect, useEffectEvent, useState } from "react"

export function useSaveShortcut(enabled: boolean, request: () => void, busy: boolean, documentKey: string) {
  const [waiting, queue] = useState("")
  const show = useEffectEvent(() => {
    if (busy) queue(documentKey)
    else request()
  })
  // A fast ⌘S during a calculation should still open the naming sheet.
  // Never carry a save request across a switch of documents, or submit it.
  useEffect(() => {
    if (!waiting) return
    if (!enabled || waiting !== documentKey) queue("")
    else if (!busy) {
      queue("")
      if (!document.querySelector("dialog[open]")) request()
    }
  }, [waiting, busy, enabled, documentKey, request])
  useEffect(() => {
    if (!enabled) return
    function saveKey(e: KeyboardEvent) {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        !(e.metaKey || e.ctrlKey) ||
        e.altKey ||
        e.shiftKey ||
        e.key.toLowerCase() !== "s"
      )
        return
      e.preventDefault()
      if (!e.repeat && !document.querySelector("dialog[open]")) show()
    }
    window.addEventListener("keydown", saveKey)
    return () => window.removeEventListener("keydown", saveKey)
  }, [enabled])
}

type Named = { name: string }
type Destination<T> = { id: string; study: T; draft?: boolean }
export function JoinOptions<T extends Named>({
  items,
  describe,
  choose,
}: {
  items: Destination<T>[]
  describe: (t: T) => string
  choose: (t: T) => void
}) {
  if (!items.length) return null
  return (
    <details className="join-options">
      <summary>加入已有组合 · {items.length}</summary>
      <p>另建草稿，不改动已保存的组合。新增策略时，原有比例等比缩小。</p>
      <div className="picker-list">
        {items.map(({ id, study, draft }) => (
          <button key={id} type="button" onClick={() => choose(study)}>
            <span>
              <b>{study.name}</b>
              <small>
                {draft ? "当前草稿 · " : ""}
                {describe(study)}
              </small>
            </span>
            <span>加入</span>
          </button>
        ))}
      </div>
    </details>
  )
}
