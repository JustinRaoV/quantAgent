import { readFile } from "node:fs/promises"
import { expect } from "@playwright/test"
import { overlays, type PriceRule } from "../src/extensions/indicators"
import { trailing } from "../src/markets/overlay"
import { test, click, field } from "./fixture"

test("price rules see only past and current closes and restart after a conversion or missing price", () => {
  const rule: PriceRule = { name: "例", window: 3, value: (x) => Math.max(...x) }
  const data = ["1", "4", "2", "500", "100", "102", "101"].map((close, i) => ({
    close,
    conversion: i === 4,
    split: null,
  }))
  expect(data.map((_, i) => trailing(data, i, rule))).toEqual([null, null, 4, 500, null, null, 102])
  expect(trailing(data.slice(0, 3), 2, rule)).toBe(trailing(data, 2, rule))
  data[1].close = ""
  expect(trailing(data, 2, rule)).toBeNull()
  expect(trailing(data, 6, { ...rule, value: () => NaN })).toBeNull()
  expect(trailing(data, 6, { ...rule, window: 0 })).toBeNull()
  expect(new Set(overlays.map((o) => o.id)).size).toBe(overlays.length)
  for (const o of overlays) {
    expect(o.id).toBeTruthy()
    expect(o.lines.length).toBeGreaterThan(0)
    for (const r of o.lines) expect(Number.isInteger(r.window) && r.window >= 1).toBe(true)
  }
})

test.describe("personal chart overlays", () => {
  test.use({ markets: true, screener: true })
  test("window warm-up survives zoom, CSV follows the chart and comparisons stay clean", async ({
    desk: p,
  }) => {
    const plot = p.locator(".watch .m-plot").first()
    await expect(plot).toBeVisible()
    await field(p, "搜索股票和 ETF").fill("513100")
    await p.getByRole("option", { name: /513100.SH/ }).click()
    const select = p.getByRole("combobox", { name: "叠加指标" })
    await select.selectOption("medium")
    const legend = p.locator(".watch .m-legend")
    await expect(legend).toContainText("MA60")
    await plot.focus()
    await plot.press("End")
    await plot.press("Shift+PageDown")
    await plot.press("Enter")
    await expect(p.locator(".sc-chart-foot")).toContainText("11 个交易日")
    const downloaded = p.waitForEvent("download")
    await click(p, "区间数据")
    const body = await readFile(await (await downloaded).path(), "utf8")
    const lines = body.trim().split("\r\n")
    expect(lines).toHaveLength(12)
    expect(lines[0]).toContain('"MA20 (未复权价格)","MA60 (未复权价格)"')
    expect(lines[1]).toMatch(/,"[\d.]+","[\d.]+"$/)
    await click(p, "日 K")
    await expect(select).toHaveValue("short")
    await select.selectOption("range")
    await expect(legend).toContainText("20 日最高收盘")
    await click(p, "收盘价")
    await expect(select).toHaveValue("medium")
    await click(p, "累计收益")
    await expect(select).toHaveCount(0)
    await expect(legend).not.toContainText("MA60")
    await click(p, "收盘价")
    await click(p, "同指数 3")
    await p.getByRole("option", { name: /513300.SH/ }).click()
    await expect(select).toHaveCount(0)
    await expect(legend).not.toContainText("MA60")
  })
})
