import { useSyncExternalStore } from "react"
import "./theme.css"

export type Theme = "light" | "dark" | "system"
export type Rise = "red" | "green"
export type Density = "regular" | "compact"

const media = matchMedia("(prefers-color-scheme: dark)")
const listeners = new Set<() => void>()
const subscribe = (notify: () => void) => {
  listeners.add(notify)
  return () => {
    listeners.delete(notify)
  }
}
const preference = (): Theme => {
  const saved = localStorage.getItem("qa-theme")
  return saved === "dark" || saved === "system" ? saved : "light"
}
export const currentRise = (): Rise => (localStorage.getItem("qa-rise") === "green" ? "green" : "red")
export const currentDensity = (): Density =>
  localStorage.getItem("qa-density") === "compact" ? "compact" : "regular"
const resolved = () => (preference() === "system" ? (media.matches ? "dark" : "light") : preference())
export const useRise = () => useSyncExternalStore(subscribe, currentRise)
export const useTheme = () => useSyncExternalStore(subscribe, preference)
export const useDark = () => useSyncExternalStore(subscribe, resolved) === "dark"

function apply() {
  const root = document.documentElement
  const theme = resolved()
  // Never tween numbers through the same grey as the background.
  if (root.dataset.theme && root.dataset.theme !== theme) {
    root.classList.add("theme-switching")
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove("theme-switching")))
  }
  root.dataset.theme = theme
  root.dataset.rise = currentRise()
  root.dataset.density = currentDensity()
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute("content", theme === "dark" ? "#101114" : "#f4f5f8")
  listeners.forEach((notify) => notify())
}
function save(key: string, value: string) {
  localStorage.setItem(key, value)
  apply()
}
export const setTheme = (theme: Theme) => save("qa-theme", theme)
export const setRise = (rise: Rise) => save("qa-rise", rise)
export const setDensity = (density: Density) => save("qa-density", density)
media.addEventListener("change", apply)
window.addEventListener("storage", (e) => {
  if (e.key === null || ["qa-theme", "qa-rise", "qa-density"].includes(e.key)) apply()
})
apply()
