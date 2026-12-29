// Add a price overlay here. Values are in the same units as unadjusted closing prices.
// A rule sees only its trailing window, including the current close. This is a display
// extension, not an order signal. See docs/development.md for an end-to-end example.
export interface PriceRule {
  name: string
  window: number
  value: (closes: readonly number[]) => number | null
}

export interface PriceOverlay {
  id: string
  label: string
  lines: readonly PriceRule[]
}

const mean = (window: number): PriceRule => ({
  name: "MA" + window,
  window,
  value: (closes) => closes.reduce((sum, v) => sum + v, 0) / closes.length,
})

export const overlays: readonly PriceOverlay[] = [
  { id: "short", label: "5 / 20 日均线", lines: [mean(5), mean(20)] },
  { id: "medium", label: "20 / 60 日均线", lines: [mean(20), mean(60)] },
  {
    id: "range",
    label: "20 日收盘范围",
    lines: [
      { name: "20 日最高收盘", window: 20, value: (closes) => Math.max(...closes) },
      { name: "20 日最低收盘", window: 20, value: (closes) => Math.min(...closes) },
    ],
  },
]
