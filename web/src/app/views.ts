// One route catalog for the toolbar, shortcuts, bookmarks and start-page preferences.
const expert = {
  markets: "行情与估值",
  allocation: "资产配置",
  lab: "策略工作台",
  portfolios: "策略组合",
  plans: "月度调仓",
  ledger: "账户持仓",
  research: "投资研究",
  journal: "投资记录",
} as const
export type Page = (typeof expert)[keyof typeof expert]
export type SimpleView = "overview" | "compare"
export const pages = Object.values(expert)
export const viewIds = Object.keys(expert)
const preference = "qa-start"
export const startOptions = [
  ["", "沿用最近模式"],
  ["overview", "普通 · 我的资产"],
  ["compare", "普通 · 组合对比"],
  ...Object.entries(expert),
]

export function startPreference() {
  const saved = localStorage.getItem(preference)
  return startOptions.some(([id]) => id === saved) ? saved! : ""
}
export function setStart(id: string) {
  if (id && startOptions.some(([value]) => id === value)) localStorage.setItem(preference, id)
  else localStorage.removeItem(preference)
}

function view() {
  // A link to a study or ticker always wins over the browser's start preference.
  if (location.search) return new URLSearchParams(location.search).get("view") || "markets"
  return startPreference()
}
export function currentPage(): Page {
  return pages[viewIds.indexOf(view())] ?? pages[0]
}
export function defaultMode(): SimpleView | null {
  const id = view()
  if (id === "overview" || id === "compare") return id
  if (id || localStorage.getItem("qa-desk-mode") !== "simple") return null
  return localStorage.getItem("qa-simple-page") === "overview" ? "overview" : "compare"
}
