import { useSyncExternalStore } from "react"
import { menu, type Page } from "./allocation/history/model"

// Only public topic names enter the address bar. No credentials, portfolio
// values, custom weights or search terms belong in URLs.
const topics: Record<Page, string> = {
  持有体验: "holding",
  中债与美债: "bonds",
  经济周期: "economy",
  更早历史: "early",
  基金实测: "funds",
  稳健性: "stress",
  自选比例: "mix",
  方法与来源: "sources",
}

export const studyQuery = (key: Page) => "&study=long&topic=" + topics[key]

const changed = "quantagent:study"
const subscribe = (notify: () => void) => {
  window.addEventListener(changed, notify)
  window.addEventListener("popstate", notify)
  return () => {
    window.removeEventListener(changed, notify)
    window.removeEventListener("popstate", notify)
  }
}
const route = () => {
  const query = new URLSearchParams(location.search)
  if (query.get("study") !== "long") return
  return menu.find((key) => topics[key] === query.get("topic")) ?? menu[0]
}
export const useTopic = () => useSyncExternalStore(subscribe, route)
const update = () => {
  window.dispatchEvent(new Event(changed))
  window.scrollTo(0, 0)
}
export function startStudy(topic: Page = menu[0], initial: string[] = []) {
  if (route()) return switchTopic(topic)
  const u = new URL(location.href)
  u.searchParams.set("study", "long")
  u.searchParams.set("topic", topics[topic])
  window.history.pushState({ fromOverview: true, initial }, "", u.pathname + u.search)
  update()
}
export function switchTopic(topic: Page) {
  const u = new URL(location.href)
  u.searchParams.set("topic", topics[topic])
  window.history.replaceState(window.history.state, "", u.pathname + u.search)
  update()
}
export function endStudy() {
  if (window.history.state?.fromOverview && window.history.length > 1) {
    window.history.back()
    return
  }
  const u = new URL(location.href)
  u.searchParams.delete("study")
  u.searchParams.delete("topic")
  window.history.replaceState(null, "", u.pathname + u.search)
  update()
}
