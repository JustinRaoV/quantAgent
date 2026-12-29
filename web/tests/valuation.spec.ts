import { expect } from "@playwright/test"
import type { Point } from "../src/data"
import { closest, valuationWindow } from "../src/ledger/valuation"
import { click, test } from "./fixture"

const day = (day: string, value: number | null, estimated = false): Point => ({
  day,
  value,
  net: 1000,
  twr: value == null ? null : 100 * (value / 1000 - 1),
  drawdown: value == null ? null : 0,
  estimated,
  flow: 0,
})

test("a single commission does not stretch a flat portfolio to the full chart height", () => {
  const rows = [
    { ...day("2026-01-01", 1000), value: 100000, net: 100000 },
    { ...day("2026-01-02", 1000), value: 99995, net: 100000, twr: -0.005, drawdown: -0.005 },
  ]
  const assets = valuationWindow(rows, "value", 0, true)
  expect(assets.max - assets.min).toBeCloseTo(1000)
  expect(assets.points[1].row.value).toBe(99995)
  const drawdown = valuationWindow(rows, "drawdown", 0, false)
  expect(drawdown.max).toBe(0)
  expect(drawdown.min).toBe(-0.5)
  expect(valuationWindow(rows, "twr", 0, false).min).toBeLessThan(-0.2)
})

test("scale anchors, missing days and deposits are not additional ledger observations", () => {
  const series = [
    day("2026-01-01", 1000),
    day("2026-01-02", 1001),
    day("2026-01-03", null, true),
    day("2026-01-10", 1006, true),
    day("2026-02-01", 1010),
  ]
  expect(valuationWindow([], "value", 0, false).valid).toBe(0)
  for (const metric of ["twr", "value", "drawdown"] as const) {
    expect(valuationWindow(series.slice(0, 1), metric, 30, true).valid).toBe(1)
    const window = valuationWindow(series, metric, 0, true)
    expect(window.valid).toBe(4)
    expect(window.missing).toBe(1)
    expect(window.estimates).toBe(1)
    expect(window.longest).toBe(22)
    expect(window.solid.match(/M/g)).toHaveLength(1)
    expect(window.dashed.match(/M/g)).toHaveLength(1)
    expect(window.net.includes("H")).toBe(metric === "value")
    expect(closest(window.points, 7)).toBe(0)
    expect(closest(window.points, 400)).toBe(3)
    expect(closest(window.points, 820)).toBe(4)
    const recent = valuationWindow(series, metric, 30, false)
    expect(recent.valid).toBe(2)
    expect(recent.points).toHaveLength(3)
    expect(recent.net).toBe("")
    expect(recent.points.at(-1)?.row.twr).toBeCloseTo(1, 6)
  }
})

test.describe("personal ledger", () => {
  test.use({ populated: true, markets: true })
  test("one cursor, same valuation count and concealed amounts in both normal and enlarged views", async ({
    desk: p,
  }) => {
    await click(p, "账户持仓")
    const chart = p.getByRole("region", { name: "账本走势" })
    await expect(chart).toContainText("3 个记录日")
    await expect(chart).toContainText("含 1 个估算日")
    await expect(chart).toContainText("最长相隔 165 天")
    const cursor = chart.getByRole("slider")
    await expect(cursor).toHaveCount(1)
    await cursor.press("Home")
    await expect(cursor).toHaveAttribute("aria-valuetext", /净投入 ¥100,000.00.*当日净资金流/)
    await cursor.press("ArrowRight")
    await expect(cursor).toHaveAttribute("aria-valuetext", /估算/)
    await click(p, "收益率")
    await expect(chart).toContainText("3 个记录日")
    await expect(chart).not.toContainText("净投入")
    await p.getByLabel("工作台模式").selectOption("ordinary")
    await expect(chart).toContainText("3 个记录日")
    await expect(chart).not.toContainText("¥")
    await expect(chart.getByRole("button", { name: "总资产" })).toHaveCount(0)
    await click(p, "放大图表")
    const dialog = p.getByRole("dialog", { name: "放大账本走势图表" })
    await expect(dialog).toBeVisible()
    await dialog.getByRole("slider").press("Home")
    await expect(dialog.getByRole("slider")).not.toHaveAttribute("aria-valuetext", /¥|净投入|资金流/)
    await expect(dialog).not.toContainText("¥")
    await dialog.getByRole("slider").press("Escape")
    await expect(dialog).toHaveCount(0)
    await click(p, "显示金额")
    await click(p, "总资产")
    await expect(chart).toContainText("¥106,718.30")
    await click(p, "隐藏金额")
    await expect(chart).not.toContainText("¥")
    await click(p, "30 天")
    await expect(chart).toContainText("2 个记录日")
    await expect(chart).toContainText("范围只裁剪图表")
  })
})
