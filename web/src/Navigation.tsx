import { useEffect, useState } from "react"
import {
  Bell,
  BookOpenText,
  Bot,
  CalendarRange,
  CandlestickChart,
  ChartNoAxesCombined,
  ChartPie,
  ChartSpline,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Keyboard,
  Landmark,
  Layers3,
  Moon,
  PanelTop,
  Search,
  Settings2,
  Sun,
  WalletCards,
} from "lucide-react"
import { Modal, pages, useDesk, type Page } from "./ui"
import { appKit, sendDesktop, useDesktopAction } from "./desktop"
import { useRise } from "./theme"
import mark from "./mark.svg"
import { enableShortcuts, isMacWindow, useShortcuts } from "./keys"

export const viewIds = [
  "markets",
  "allocation",
  "lab",
  "portfolios",
  "plans",
  "ledger",
  "research",
  "journal",
]
// Opening a workspace copies the browser session, never a token in the URL.
// The app intercepts this same local navigation in its WebKit delegate.
function openWorkspace(id: string, native: boolean) {
  const next = window.open("/?view=" + id, "_blank")
  if (next) next.opener = null
  return !!next || native
}

const entries = [
  [CandlestickChart, "行情", "投研"],
  [ChartPie, "配置", ""],
  [ChartSpline, "策略", ""],
  [Layers3, "组合", ""],
  [CalendarRange, "调仓", "管理"],
  [Landmark, "持仓", ""],
  [Bot, "研究", "助理"],
  [BookOpenText, "记录", ""],
] as const
export type SimpleView = "overview" | "compare"
type Props = {
  page: Page
  visit: (tab: Page) => void
  ordinary: SimpleView | null
  everyday: (key: SimpleView) => void
  switchDesk: () => void
  dark: boolean
  toggleTheme: () => void
  find: () => void
  factors: boolean
  selectStudy: (next: boolean) => void
  showStudies: boolean
  running?: boolean
}

export function Navigation({
  page,
  visit,
  ordinary,
  everyday,
  switchDesk,
  dark,
  toggleTheme,
  running,
  find,
  factors,
  selectStudy,
  showStudies,
}: Props) {
  const { data, navigate, open } = useDesk()
  const [small, collapse] = useState(() => localStorage.getItem("qa-compact") === "yes")
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 1260px)").matches)
  const [guide, help] = useState(false)
  const singles = useShortcuts()
  const native = isMacWindow()
  const modifier = /mac|iphone|ipad/i.test(navigator.platform) ? "⌘" : "Ctrl"
  const [more, showMore] = useState(false)
  const MoreIcon = pages.indexOf(page) >= 4 ? entries[pages.indexOf(page)][0] : Ellipsis
  const unread = data.alerts.filter((a) => !a.seen).length
  const rise = useRise()
  useEffect(() => {
    if (!appKit) return
    sendDesktop({
      kind: "workspace",
      page: pages.indexOf(page),
      ordinary: ordinary ?? "",
      unread,
      dark,
      rise,
      factors,
      showStudies: !!showStudies,
    })
  }, [page, ordinary, unread, dark, rise, factors, showStudies])
  useDesktopAction(true, ({ action }) => {
    if (action === "mode") switchDesk()
    if (action === "theme") toggleTheme()
    if (ordinary) {
      if (action === "overview" || action === "compare") everyday(action)
      if (action === "factors" && showStudies) selectStudy(!factors)
    } else {
      if (action === "alerts") open({ name: "alerts" })
      if (action === "keys") help(true)
    }
  })
  useEffect(() => {
    const rail = matchMedia("(max-width: 1260px)")
    const narrowChanged = () => setNarrow(rail.matches)
    rail.addEventListener("change", narrowChanged)
    const tablet = matchMedia("(min-width: 620px)")
    const close = () => {
      if (tablet.matches) showMore(false)
    }
    tablet.addEventListener("change", close)
    return () => {
      tablet.removeEventListener("change", close)
      rail.removeEventListener("change", narrowChanged)
    }
  }, [])
  useEffect(() => {
    showMore(false)
    help(false)
  }, [page, ordinary])
  const identity = (
    <button
      className="wordmark"
      onClick={() => (ordinary ? everyday("compare") : navigate("行情与估值"))}
      aria-label="QuantAgent 首页"
    >
      <img src={mark} width="33" height="33" alt="" />
      <span>QuantAgent</span>
    </button>
  )
  const mode = (
    <label className="qa-mode">
      <select aria-label="工作台模式" value={ordinary ? "ordinary" : "expert"} onChange={switchDesk}>
        <option value="ordinary">普通模式</option>
        <option value="expert">专业模式</option>
      </select>
      <ChevronDown />
    </label>
  )
  const search = (
    <button
      className="quick-find"
      aria-label="搜索与快速前往"
      aria-keyshortcuts={"Control+Shift+k Meta+Shift+k" + (singles ? " /" : "")}
      aria-haspopup="dialog"
      title={singles ? "搜索标的和页面（/）" : "搜索标的和页面"}
      onClick={find}
    >
      <Search />
      <span>搜索与快速前往</span>
      <kbd
        aria-hidden="true"
        data-keys={page === "行情与估值" ? (singles ? "/" : modifier + " ⇧ K") : modifier + " K"}
      />
    </button>
  )
  const tools = (
    <div className="rail-tools">
      <button
        aria-label={dark ? "切换浅色模式" : "切换深色模式"}
        title={dark ? "浅色模式" : "深色模式"}
        onClick={toggleTheme}
      >
        {dark ? <Sun /> : <Moon />}
      </button>
      {!ordinary && (
        <>
          <button
            aria-label={"提醒中心" + (unread ? " " + unread + " 条未读" : "")}
            title="提醒中心"
            onClick={() => open({ name: "alerts" })}
          >
            <Bell />
            {unread > 0 && <b>{unread > 99 ? "99+" : unread}</b>}
          </button>
          <button
            className="shortcut-help"
            aria-label="键盘快捷键"
            title={singles ? "键盘快捷键（?）" : "键盘快捷键"}
            aria-haspopup="dialog"
            aria-keyshortcuts={singles ? "Shift+/" : undefined}
            onClick={() => help(true)}
          >
            <Keyboard />
          </button>
          <button aria-label="设置与备份" title="设置与备份" onClick={() => open({ name: "settings" })}>
            <Settings2 />
          </button>
        </>
      )}
    </div>
  )
  if (ordinary)
    return appKit ? null : (
      <header className="rail qa-normal-rail">
        {identity}
        {showStudies && (
          <div className="segments quick-studies" role="group" aria-label="组合研究类型">
            <button aria-pressed={!factors} onClick={() => selectStudy(false)}>
              资产配置
            </button>
            <button aria-pressed={factors} onClick={() => selectStudy(true)}>
              因子选股
            </button>
          </div>
        )}
        <nav aria-label="工作台">
          <button
            aria-current={ordinary === "compare" ? "page" : undefined}
            onClick={() => everyday("compare")}
          >
            <ChartNoAxesCombined />
            组合对比
          </button>
          <button
            aria-current={ordinary === "overview" ? "page" : undefined}
            onClick={() => everyday("overview")}
          >
            <WalletCards />
            我的资产
          </button>
        </nav>
        {mode}
        {tools}
      </header>
    )
  return (
    <>
      {guide && (
        <Modal title="键盘快捷键" onDismiss={() => help(false)}>
          <div className="shortcut-list">
            <h3>窗口与导航</h3>
            <Shortcut
              label={appKit ? "在新标签页打开标的" : "在新标签页打开页面"}
              keys={[modifier, "点按"]}
            />
            {native && (
              <>
                <Shortcut label="新建工作台窗口" keys={["⌘", "N"]} />
                <Shortcut label="新建标签页" keys={["⌘", "T"]} />
                <Shortcut label="切换证券或策略列表" keys={["⌃", "⌘", "S"]} />
                <Shortcut label="搜索证券" keys={["⌥", "⌘", "F"]} />
                <Shortcut label="后退与前进" keys={["⌘", "[ / ]"]} />
                <Shortcut label="切换工作区" keys={["⌘", "1–8"]} />
                <Shortcut label="设置与备份" keys={["⌘", ","]} />
                <Shortcut label="关闭当前窗口" keys={["⌘", "W"]} />
              </>
            )}
            <h3>搜索与浏览</h3>
            <Shortcut label="搜索标的或前往页面" keys={[modifier, "Shift", "K"]} />
            <Shortcut label="行情页聚焦搜索框，其他页面打开搜索" keys={[modifier, "K"]} />
            <Shortcut label="在行情、因子或方案列表中切换" keys={["↑", "↓"]} either />
            <Shortcut label="勾选行情标的进行对比" keys={["空格"]} />
            <Shortcut label="打开当前结果" keys={["Enter"]} />
            <Shortcut label="打开策略或组合保存窗口" keys={[modifier, "S"]} />
            <Shortcut label="关闭弹窗或退出当前操作" keys={["Esc"]} />
            <h3>分栏与图表</h3>
            <Shortcut label="选中分隔条后调宽或调窄" keys={["←", "→"]} either />
            <Shortcut label="恢复分隔条的默认位置" keys={["Enter"]} />
            <Shortcut label="在行情图上测量区间" keys={["Shift", "← / → 或拖动"]} />
            <Shortcut label="放大所选区间，双击图表复原" keys={["Enter"]} />
            <Shortcut label="在资产配置图上测量区间" keys={["Shift", "← / →"]} />
            <label className="shortcut-pref">
              <input type="checkbox" checked={singles} onChange={() => enableShortcuts(!singles)} />
              启用单键快捷操作
            </label>
            <p>仅在输入框、下拉菜单和弹窗外生效。</p>
            <div data-enabled={singles}>
              <Shortcut label="搜索标的或页面" keys={["/"]} />
              <Shortcut label={native ? "显示或隐藏边栏" : "切换导航文字长度（宽窗口）"} keys={["["]} />
              <Shortcut label="切换右侧预览或参数栏" keys={["]"]} />
              <Shortcut label="打开本页说明" keys={["?"]} />
            </div>
          </div>
        </Modal>
      )}
      {!appKit && (
        <header className={"rail pro-rail" + (small || narrow ? " compact" : "")}>
          <div className="rail-head">
            {identity}
            <button
              className="rail-fold"
              aria-label={small ? "展开导航文字" : "精简导航文字"}
              title={small ? "展开导航文字" : "精简导航文字"}
              aria-expanded={!small}
              aria-keyshortcuts={singles ? "[" : undefined}
              onClick={() => {
                localStorage.setItem("qa-compact", small ? "no" : "yes")
                collapse(!small)
              }}
            >
              <PanelTop />
            </button>
          </div>
          {search}
          <nav aria-label="工作台">
            {pages.map((item, i) => {
              const [Icon, short] = entries[i]
              return (
                <div className={"nav-item" + (i >= 4 ? " secondary" : "")} key={item}>
                  <button
                    aria-label={item}
                    title={
                      item +
                      (native ? "  ⌘" + (i + 1) : "") +
                      " · " +
                      modifier +
                      " 点按在新" +
                      (native ? "窗口" : "标签页") +
                      "打开"
                    }
                    aria-keyshortcuts={native ? "Meta+" + (i + 1) : undefined}
                    aria-current={page === item ? "page" : undefined}
                    onClick={(event) => {
                      if ((event.metaKey || event.ctrlKey) && openWorkspace(viewIds[i], native)) return
                      visit(item)
                    }}
                    onAuxClick={(event) => {
                      if (event.button === 1) openWorkspace(viewIds[i], native)
                    }}
                  >
                    <Icon />
                    <span>{item}</span>
                    <span className="mini">{short}</span>
                    {item === "投资研究" && running && <i className="active-task" />}
                  </button>
                </div>
              )
            })}
            <button
              className="nav-more"
              aria-label="更多页面"
              aria-haspopup="dialog"
              aria-expanded={more}
              aria-current={pages.indexOf(page) >= 4 ? "page" : undefined}
              onClick={() => showMore(true)}
            >
              <MoreIcon />
              <span>更多</span>
            </button>
          </nav>
          {mode}
          {tools}
        </header>
      )}
      {more && (
        <Modal title="更多页面" onDismiss={() => showMore(false)}>
          <div className="nav-sheet">
            {pages.slice(4).map((item, index) => {
              const [Icon] = entries[index + 4]
              return (
                <button
                  key={item}
                  aria-current={page === item ? "page" : undefined}
                  onClick={() => {
                    showMore(false)
                    visit(item)
                  }}
                >
                  <Icon />
                  {item}
                  <ChevronRight />
                </button>
              )
            })}
          </div>
        </Modal>
      )}
    </>
  )
}

function Shortcut({ label, keys, either = false }: { label: string; keys: string[]; either?: boolean }) {
  return (
    <div className="shortcut">
      <span>{label}</span>
      {keys.map((key, i) => (
        <span className="shortcut-key" key={key}>
          {!!i && (either ? " 或 " : " + ")}
          <kbd>{key}</kbd>
        </span>
      ))}
    </div>
  )
}
