import { presentSheet } from "./desktop"
import {
  createContext,
  useContext,
  useId,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type ButtonHTMLAttributes,
} from "react"
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  Ellipsis,
  Info,
  LoaderCircle,
  RefreshCw,
  X,
} from "lucide-react"
import {
  api,
  err,
  type BucketKey,
  type Data,
  type Entry,
  type Month,
  type Note,
  type Order,
  type Query,
  type Config,
} from "./data"

export const pages = [
  "行情与估值",
  "资产配置",
  "策略工作台",
  "策略组合",
  "月度调仓",
  "账户持仓",
  "投资研究",
  "投资记录",
] as const
export type Page = (typeof pages)[number]
export type Panel =
  | {
      name:
        | "settings"
        | "alerts"
        | "library"
        | "templates"
        | "brokers"
        | "lots"
        | "quick"
        | "newAsset"
        | "policy"
        | "import"
        | "task"
        | "scenario"
        | "log"
        | "reviewMonth"
    }
  | { name: "references"; reference?: import("./markets/References").Benchmark }
  | { name: "newAccount"; attach?: boolean }
  | { name: "plan"; draft?: Config }
  | { name: "revisit"; fromMarket?: boolean; direct?: boolean; experiment: NonNullable<Query["experiment"]> }
  | {
      name: "equitySeed"
      symbols: string[]
      direct?: boolean
      costs?: { etf_fee_bps: string; etf_min_fee: string }
    }
  | { name: "allocationJoin"; study: import("./equity/model").Study }
  | { name: "month"; item: Month }
  | { name: "login" | "statement" | "rename"; account: number }
  | { name: "quote"; symbol: string }
  | {
      name: "entry"
      order?: Order
      link?: { strategy_id: string; month: string; revision: string }
      account?: number
      symbol?: string
    }
  | { name: "void"; entry: Entry }
  | { name: "note"; run?: string; symbol?: string; content?: string; kind?: string }
  | { name: "reviewNote"; note: Note }
  | { name: "bucket"; key: BucketKey }
interface Desk {
  data: Data
  open: (panel: Panel) => void
  close: () => void
  refresh: () => Promise<void>
  switchStrategy: (id: string) => Promise<void>
  notify: (message: string) => void
  navigate: (page: Page, keepTopic?: boolean) => void
  market: (symbol?: string, compare?: string[], scope?: "计划" | "持仓") => void
  viewRun: (id: string | null) => void
  selectedRun: string | null
  ask: (req: Query) => Promise<void>
}
export const Context = createContext<Desk | null>(null)
export function useDesk() {
  const value = useContext(Context)
  if (!value) throw new Error("工作台尚未就绪")
  return value
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("")
  const gate = useRef(false)
  const mounted = useRef(true)
  useLayoutEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const { refresh, close, notify } = useDesk()
  async function run(action: () => Promise<unknown>) {
    if (gate.current) return
    setError("")
    setBusy(true)
    gate.current = true
    try {
      await action()
    } catch (e) {
      setError(err(e))
    } finally {
      gate.current = false
      setBusy(false)
    }
  }
  function save(path: string, body: unknown, msg: string, method?: string) {
    return run(async () => {
      await api(path, body, method)
      // A new plan opened immediately after this sheet must see the saved accounts.
      // If the user dismissed the sheet, leave their next editor alone.
      await refresh()
      if (mounted.current) close()
      notify(msg)
    })
  }
  return { busy, error, setError, run, save }
}
// On macOS a mouse click in WebKit can focus a container. Remember
// only the opener until the next interaction. Don't force focus on every
// click or interrupt typing in controls that deliberately keep focus.
let opener: HTMLButtonElement | null = null
if (typeof document !== "undefined") {
  const clear = () => {
    opener = null
  }
  for (const event of ["keydown", "pointerdown", "focusin"]) document.addEventListener(event, clear, true)
  document.addEventListener(
    "click",
    (e) => {
      opener = e.target instanceof Element ? e.target.closest("button") : null
    },
    true,
  )
}
export function dialogOrigin() {
  const active = document.activeElement
  if (opener?.isConnected && active?.contains(opener)) return opener
  return active instanceof HTMLElement ? active : null
}
export function Modal({
  title,
  children,
  wide = false,
  onDismiss,
  subtitle,
}: {
  title: string
  children: ReactNode
  wide?: boolean
  onDismiss?: () => void
  subtitle?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const desk = useContext(Context)
  function close() {
    if (onDismiss) onDismiss()
    else desk?.close()
  }
  useEffect(() => {
    const node = ref.current!
    const before = dialogOrigin()
    const dismiss = presentSheet(node)
    const name = node.querySelector<HTMLInputElement>("input[data-select-name]")
    if (name) {
      name.focus({ preventScroll: true })
      name.select()
    }
    node.scrollTop = 0
    return () => {
      dismiss()
      before?.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      className={wide ? "wide" : ""}
      onCancel={(e) => {
        // React propagates the native cancel event to parent dialogs, too.
        e.stopPropagation()
        e.preventDefault()
        close()
      }}
    >
      <header className="modal-header">
        <div>
          <h2 id={titleId}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <IconButton title="关闭" onClick={close}>
          <X />
        </IconButton>
      </header>
      <div className="modal-content">{children}</div>
    </dialog>
  )
}
export function Button({
  children,
  busy = false,
  tone = "",
  className = "",
  ...attr
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  busy?: boolean
  tone?: "solid" | "quiet" | "danger" | "link" | "soft" | ""
}) {
  return (
    <button
      type="button"
      {...attr}
      aria-busy={busy || undefined}
      disabled={busy || attr.disabled}
      className={["button", tone, className].join(" ")}
    >
      {busy && <LoaderCircle className="spin" />}
      {children}
    </button>
  )
}
export function Sync() {
  const { ask, data } = useDesk()
  const { run, busy, error } = useAction()
  const updating = data.runs.some(
    (r) => r.request.mode === "sync" && ["queued", "running", "cancelling"].includes(r.state),
  )
  return (
    <div>
      <Button
        tone="link"
        title="查询月度标的、持仓、报价跟踪列表的公开报价以及参考汇率"
        busy={busy || updating}
        onClick={() => void run(() => ask({ mode: "sync", online: true }))}
      >
        <RefreshCw />
        联网更新行情
      </Button>
      <ErrorLine error={error} />
    </div>
  )
}
export function IconButton({
  title,
  children,
  ...attr
}: ButtonHTMLAttributes<HTMLButtonElement> & { title: string }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      {...attr}
      className={"icon-button " + (attr.className || "")}
    >
      {children}
    </button>
  )
}
export function Submit({
  busy = false,
  error,
  children = "保存",
  danger = false,
  extra,
}: {
  busy?: boolean
  error?: string
  children?: ReactNode
  danger?: boolean
  extra?: ReactNode
}) {
  const { close } = useDesk()
  return (
    <div className="modal-footer">
      <ErrorLine error={error} />
      {extra}
      <Button tone="quiet" onClick={close} disabled={busy}>
        取消
      </Button>
      <Button type="submit" busy={busy} tone={danger ? "danger" : "solid"}>
        {children}
      </Button>
    </div>
  )
}
export function ErrorLine({ error }: { error?: string }) {
  return error ? (
    <p className="error-line" role="alert">
      <AlertCircle />
      {error}
    </p>
  ) : null
}
export function Hint({ children, kind = "info" }: { children: ReactNode; kind?: "info" | "warn" | "good" }) {
  const Icon = kind === "good" ? CheckCircle2 : kind === "warn" ? AlertCircle : Info
  return (
    <div className={"hint " + kind}>
      <Icon />
      <div>{children}</div>
    </div>
  )
}
export function Field({
  label,
  children,
  hint,
  wide = false,
}: {
  label: ReactNode
  children: ReactNode
  hint?: ReactNode
  wide?: boolean
}) {
  return (
    <label className={"field" + (wide ? " full" : "")}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  )
}
export function External({
  href,
  children,
  className = "",
}: {
  href: string
  children: ReactNode
  className?: string
}) {
  return /^https:\/\//.test(href) ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className={className}>
      {children}
      <ArrowUpRight aria-hidden="true" />
    </a>
  ) : (
    <>{children}</>
  )
}
// When the toolbar wraps, let it scroll normally instead of obscuring the
// results. Hidden workspaces report zero width and don't reserve any space.
function dock(node: HTMLDivElement | null) {
  if (!node) return
  const observer = new ResizeObserver(([entry]) => {
    const rect = entry.borderBoxSize?.[0]
    const h = rect?.blockSize ?? node.offsetHeight
    node.toggleAttribute("data-dock", h > 0 && h <= 48)
  })
  observer.observe(node)
  return () => observer.disconnect()
}
export function Header({
  title,
  meta,
  children,
}: {
  title: ReactNode
  meta?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="titlebar" ref={dock}>
      <div className="heading">
        <h1>{title}</h1>
        {meta}
      </div>
      <div className="actions">{children}</div>
    </div>
  )
}
export function Empty({
  title,
  children,
  action,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}
export function Inputs({ items }: { items: Record<string, string> }) {
  return (
    <>
      {Object.entries(items).map(([k, label]) => (
        <option key={k} value={k}>
          {label}
        </option>
      ))}
    </>
  )
}
export function Amount({
  label,
  name,
  value,
  required = true,
  positive = false,
  precision = 2,
  placeholder = "0.00",
  hint,
  disabled,
}: {
  label: ReactNode
  name: string
  value?: number | string | null
  required?: boolean
  positive?: boolean
  precision?: number
  placeholder?: string
  hint?: string
  disabled?: boolean
}) {
  return (
    <Field label={label} hint={hint}>
      <input
        type="number"
        min={positive ? 10 ** -precision : 0}
        step={10 ** -precision}
        name={name}
        inputMode="decimal"
        placeholder={placeholder}
        defaultValue={value ?? ""}
        required={required}
        disabled={disabled}
      />
    </Field>
  )
}

// Keep a row of controls on a wide screen. On a phone, render the same
// actions once, in a native modal sheet with text labels and a focus trap.
export function useNarrow(maximum = 760) {
  const query = "(max-width: " + maximum + "px)"
  const [small, resize] = useState(() => matchMedia(query).matches)
  useEffect(() => {
    const media = matchMedia(query)
    const update = () => resize(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [query])
  return small
}

export function ActionGroup({
  label,
  children,
  maximum,
  inline = false,
  sheet = false,
}: {
  label: string
  children: ReactNode
  maximum?: number
  inline?: boolean
  sheet?: boolean
}) {
  const small = useNarrow(maximum) || sheet
  const [visible, show] = useState(false)
  useEffect(() => {
    if (!small) show(false)
  }, [small])
  if (!small && inline) return <>{children}</>
  if (!small)
    return (
      <div role="group" className="action-group" aria-label={label}>
        {children}
      </div>
    )
  return (
    <>
      <IconButton
        className="actions-more"
        title={label}
        aria-haspopup="dialog"
        aria-expanded={visible}
        onClick={() => show(true)}
      >
        <Ellipsis />
      </IconButton>
      {visible && (
        <Modal title={label} onDismiss={() => show(false)}>
          <div
            className="action-sheet"
            onClick={(e) => {
              if (e.target instanceof Element && e.target.closest("button:not(:disabled)")) show(false)
            }}
          >
            {children}
          </div>
        </Modal>
      )}
    </>
  )
}
