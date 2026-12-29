import { useEffect, useMemo, useState } from "react"
import { appKit, useDesktopAction, useSourceList, type ListEntry } from "../desktop"
import { Button, Modal } from "../ui"

type Entry = ListEntry & { example?: boolean }
type Props = {
  visible: boolean
  title: string
  active: string
  items: Entry[]
  open: (key: string) => void
  locked?: boolean
}

// A selection can be declined by the editor (e.g. unsaved changes).
// In that case put AppKit's selection back on the actual open document.
function Library({ visible, title, active, items, open, locked }: Props) {
  const [query, search] = useState("")
  const [scope, group] = useState("all")
  const [order, sort] = useState("recent")
  const options = useMemo(
    () => [
      { id: "all", title: "全部" + title },
      { id: "mine", title: "我的" + title },
      { id: "templates", title: "内置示例" },
    ],
    [title],
  )
  const sorting = useMemo(
    () => [
      { id: "recent", title: "最近更新" },
      { id: "title", title: "名称" },
    ],
    [],
  )
  const entries = useMemo(() => {
    const q = query.toLowerCase().trim()
    const list = items.filter(
      (r) =>
        (scope === "all" || (scope === "templates") === !!r.example) &&
        (!q || (r.title + " " + r.subtitle).toLowerCase().includes(q)),
    )
    if (order === "title") list.sort((a, b) => a.title.localeCompare(b.title, "zh-CN"))
    return list
  }, [items, scope, query, order])
  useSourceList(
    visible && appKit,
    {
      mode: "studies",
      entries,
      groups: options,
      group: scope,
      query,
      order,
      sort: sorting,
      active,
      marked: [],
      saved: [],
      status: locked ? "正在处理…" : entries.length + " 个" + title,
    },
    ({ action, value }) => {
      if (action === "search") search(value)
      if (action === "group") {
        group(value)
        search("")
      }
      if (action === "sort") sort(value)
      if (action === "select" && !locked && value !== active && entries.some((r) => r.id === value))
        open(value)
    },
  )
  return null
}

export function useSaveShortcut(enabled: boolean, request: () => void, busy: boolean, documentKey: string) {
  const [waiting, queue] = useState("")
  function show() {
    if (busy) queue(documentKey)
    else request()
  }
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
  useDesktopAction(enabled, ({ action }) => {
    if (action === "save") show()
  })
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
  }, [enabled, request, busy, documentKey])
}

type Named = { name: string }
type Document<T extends Named> = { id: string; version: number; study: T }
// The same list pattern works for different simulation engines. Never
// accept a change of document by saving or discarding in the background.
export function DocumentList<T extends Named, S extends Document<T>>({
  title,
  study,
  record,
  dirty,
  saved,
  templates,
  describe,
  choose,
  locked,
}: {
  title: string
  study: T
  record?: Pick<Document<T>, "id" | "version">
  dirty: boolean
  saved: S[]
  templates: T[]
  describe: (v: T) => string
  choose: (v: T, doc?: S) => void
  locked: boolean
}) {
  const [pending, ask] = useState("")
  const entries = useMemo(
    () => [
      ...saved.map(({ id, study }) => ({ id, title: study.name, subtitle: describe(study) })),
      ...templates.map((v, i) => ({
        id: "example-" + i,
        title: v.name,
        subtitle: "示例 · " + describe(v),
        example: true,
      })),
    ],
    [saved, templates, describe],
  )
  const sample = templates.findIndex((t) => JSON.stringify(t) === JSON.stringify(study))
  const working = !record && (dirty || sample < 0)
  const rows = useMemo(
    () =>
      working
        ? [{ id: "draft", title: study.name, subtitle: dirty ? "当前草稿 · 未保存" : "当前方案" }, ...entries]
        : entries,
    [working, study.name, dirty, entries],
  )
  const active = record
    ? saved.some((x) => x.id === record.id && record.version === x.version)
      ? record.id
      : ""
    : working
      ? "draft"
      : "example-" + sample
  function open(key: string) {
    const doc = saved.find((x) => x.id === key)
    const next = doc?.study ?? templates.find((_, i) => key === "example-" + i)
    ask("")
    if (next) {
      choose(next, doc)
      window.scrollTo(0, 0)
    }
  }
  return (
    <>
      <Library
        visible
        title={title}
        active={active}
        items={rows}
        locked={locked || !!pending}
        open={(key) => (dirty ? ask(key) : open(key))}
      />
      {pending && (
        <Modal title={"切换" + title} onDismiss={() => ask("")}>
          <p>
            打开「{entries.find((row) => row.id === pending)?.title}」会放弃「{study.name}」未保存的修改。
          </p>
          <div className="modal-footer">
            <Button onClick={() => ask("")}>取消</Button>
            <Button
              tone="danger"
              disabled={locked || !entries.some((row) => row.id === pending)}
              onClick={() => open(pending)}
            >
              放弃修改并打开
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}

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
