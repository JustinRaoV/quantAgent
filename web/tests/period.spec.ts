import { test, expect } from "@playwright/test"
import type { Detail } from "../src/markets/model"
import { pairedClose, parityValue, period, percentage } from "../src/markets/periodStats"

const sample = (length: number, polarity: number, absent = -1) => {
  let level = 1
  const bars = []
  for (let i = 0; i < length; i++) {
    if (i) level *= 1 + polarity * (i % 2 === 1 ? 0.01 : -0.01)
    if (i !== absent)
      bars.push({ day: String(i), total: level, premium: i === length - 1 && polarity === -1 ? null : i })
  }
  return { item: { name: "ETF " + polarity }, bars } as Detail
}

test("same-date statistics use a common NAV cutoff, sample volatility and signed correlation", () => {
  const items = [sample(21, 1), sample(21, -1), sample(21, 0)]
  const result = period(
    items,
    items[0].bars.map((b) => b.day),
  )
  expect(result.moves).toBe(20)
  expect(result.matched).toBe(20)
  expect(result.asof).toEqual("19")
  expect(result.rows[0].premium).toBe(9.5)
  expect(result.rows[0].current).toBe(19)
  expect(result.rows[0].volatility).toBeCloseTo(Math.sqrt((20 / 19) * 250), 5)
  expect(result.rows[0].performance).toBeCloseTo(((0.99 * 1.01) ** 10 - 1) * 100, 5)
  expect(result.rows[2].volatility).toBe(0)
  expect(result.correlations[0][1]).toBeCloseTo(-1, 12)
  expect(result.correlations[1][1]).toBeCloseTo(1, 12)
  expect(result.correlations[2]).toEqual([null, null, null])
})

test("a missing trading day is not treated as zero or as a single daily observation", () => {
  const items = [sample(22, 1), sample(22, -1, 3)]
  const result = period(
    items,
    items[1].bars.map((b) => b.day),
  )
  expect(result.moves).toBe(19)
  expect(result.rows.every((r) => r.volatility == null)).toBeTruthy()
  expect(result.correlations[0]).toEqual([null, null])
})

test("a new range resets drawdown high-water mark and percent rounding is stable", () => {
  const a = sample(5, 1)
  ;[160, 90, 120, 102.45, 105].forEach((n, i) => (a.bars[i].total = n))
  const result = period([a], ["1", "2", "3", "4"])
  expect(result.rows[0].worst).toEqual(-14.625)
  expect(result.rows[0].performance).toEqual(16.666667)
  expect(percentage(0.853750000000001 - 1)).toBe(-14.625)
})

test("parity falls back to a shared pair, never mixes dates or treats a premium as a loss percentage", () => {
  const one = sample(4, 1)
  const two = sample(4, -1)
  for (const b of [...one.bars, ...two.bars]) {
    b.close = "2.239"
    b.nav = "1.8690"
  }
  expect(pairedClose([one, two])?.day).toEqual("2")
  one.bars[2].nav = null
  expect(pairedClose([one, two])?.day).toEqual("1")
  for (const b of two.bars) b.premium = null
  expect(pairedClose([one, two])).toBeNull()
  expect(parityValue(25000, "2.239", "1.8690")).toBeCloseTo(-4131.31, 2)
  expect(parityValue(25000, "0.80", "1")).toBe(6250)
  expect(parityValue(-500, "1", "1")).toBeNull()
})
