import type { D } from "../data"

const palette = [
  "var(--line)",
  "var(--gold)",
  "var(--cyan)",
  "var(--purple)",
  "var(--rose)",
  "#54983e",
  "#84aa57",
  "#ea7852",
  "#a87da5",
  "#445079",
  "#709a8a",
  "#b67817",
]
export const color = (index: number) => palette[index % palette.length]
export const fmt = (v: D | undefined, precision = 2, minimum = precision) =>
  v == null || v === ""
    ? "—"
    : Number(v).toLocaleString("zh-CN", { minimumFractionDigits: minimum, maximumFractionDigits: precision })
export const money = (v: D | undefined, cur = "CNY", digits = cur === "JPY" ? 0 : 2) =>
  v == null || v === ""
    ? "—"
    : (Number(v) < 0 ? "−" : "") +
      ({ CNY: "¥", USD: "$", HKD: "HK$", EUR: "€", GBP: "£" }[cur] || cur + " ") +
      fmt(Math.abs(Number(v)), digits)
export const number = (v: D | undefined) => fmt(v, 8, 0)
export const pct = (v: D | undefined, p = 2) => (v == null ? "—" : fmt(v, p) + "%")
export const signed = (v: D | undefined) => (v == null ? "—" : (Number(v) > 0 ? "+" : "") + fmt(v))
export function bytes(n: number) {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let i = 0
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000
    i++
  }
  return fmt(n, i === 0 || n >= 100 ? 0 : n >= 10 ? 1 : 2, 0) + " " + units[i]
}
export const time = (v?: string | null) =>
  !v
    ? "—"
    : new Intl.DateTimeFormat("zh-CN", {
        timeZone: "Asia/Shanghai",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(new Date(v))
export const dateLabel = (s: string) => s.slice(0, 4) + " 年 " + Number(s.slice(5, 7)) + " 月"
export function form(e: React.FormEvent<HTMLFormElement>) {
  e.preventDefault()
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>
}
