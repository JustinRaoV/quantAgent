import { tone } from "../markets/model"
import { printed, type Security } from "./model"

export function Spark({ r }: { r: Security }) {
  const s = r.spark
  if (!s || s.length < 2) return <>—</>
  const lo = Math.min(...s),
    hi = Math.max(...s)
  const xy = s.map(
    (v, i) =>
      ((i * 78) / (s.length - 1) + 1).toFixed(1) +
      "," +
      (hi === lo ? 13 : 24 - ((v - lo) / (hi - lo)) * 22).toFixed(1),
  )
  return (
    <svg
      className={"sc-spark " + tone(s.at(-1)! - s[0])}
      viewBox="0 0 80 26"
      role="img"
      aria-label={"至 " + r.end + "，近 " + (s.length - 1) + " 日 " + printed(r, "r20")}
    >
      <path d={"M1,26 L" + xy.join(" L") + " L79,26 Z"} opacity={0.09} fill="currentColor" />
      <polyline
        points={xy.join(" ")}
        stroke="currentColor"
        fill="none"
        strokeWidth={1.4}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  )
}
