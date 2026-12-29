import { expect, type Page } from "@playwright/test"
import { readFile } from "node:fs/promises"
import AxeBuilder from "@axe-core/playwright"
import { button, click, field, test } from "./fixture"
import { initialFilters, predicate, decodeFilters } from "../src/screen/criteria"
import {
  eligibility,
  ordered,
  priorities,
  scorePeers,
  searchText,
  trial,
  switchingCost,
  premiumRisk,
  type Security,
} from "../src/screen/model"
import { reportValue, reportWindow, type Reports } from "../src/screen/financial"
import { navSeries, pairedReturns, jointDays } from "../src/screen/navReturns"
import type { ChartData } from "../src/screen/model"

const day = "2024-03-25"
const base: Security = {
  symbol: "513100.SH",
  name: "测试纳指",
  board: "沪市 ETF",
  kind: "etf",
  listed: "2021-04-01",
  currency: "CNY",
  peer: "NDX|跟踪",
  indexCode: "NDX",
  price: 2,
  end: day,
  traded: true,
  at: day + "T16:00:00+08:00",
  pairDay: day,
  med20: 200,
  spread: 1,
  cost: 0.5,
  abs20: 0.2,
}
test("NAV comparison separates changes in premium and applies cash and split once", () => {
  const sample: ChartData = {
    item: base,
    sources: {},
    reports: [],
    chart: {
      symbol: base.symbol,
      zero: [],
      rows: [
        ["2024-03-01", 2, 2, 2, 2, 1000, 1, 2],
        ["2024-03-04", 2, 2, 2, 2, 1000, 1, null],
        ["2024-03-05", 1, 1, 1, 1, 1000, 1, 1],
        ["2024-03-06", 0.99, 0.99, 0.99, 0.99, 1000, 1.1, 0.9],
        ["2024-03-07", 1.2, 1.2, 1.2, 1.2, 1000, 1.33, 1.1],
      ],
      quoteDays: ["2024-03-07"],
      dividends: [{ ex: "2024-03-06", pay: "2024-03-08", cash: ".1" }],
      splits: [{ day: "2024-03-04", ratio: "2" }],
    },
  }
  const one = navSeries(sample)
  const both = [one, one]
  const days = jointDays(both).map((d) => d.day)
  const result = pairedReturns(both, days, 1)!
  expect(days).toEqual(["2024-03-01", "2024-03-05", "2024-03-06"])
  expect(result.rows[0].navReturns).toEqual([0, 0, 0])
  expect(result.rows[0].gap).toEqual([0, 0, 0])
  expect(result.rows[0].premiumGap.at(-1)).toBeCloseTo(1000, 4)
  expect(result.count).toBe(1)
  expect(result.rows[0].volatility).toBeNull()
  sample.chart!.dividends![0].ex = "2024-03-03"
  expect(navSeries(sample).map((x) => x.day)).toEqual(["2024-03-05", "2024-03-06"])
})
test("only score eligible peers, preserve ties and surface missing inputs", () => {
  const b = { ...base, symbol: "513300.SH", cost: 0.2 },
    c = { ...base, symbol: "159941.SZ", spread: undefined }
  const scores = scorePeers([base, b, c], priorities.月度调仓, day, day)
  expect(scores.get(b.symbol)?.parts).toEqual([50, 50, 100, 50])
  expect(scores.get(base.symbol)?.score).toBe(40)
  expect(scores.size).toBe(2)
  expect(ordered([c, base, b], "score", true, scores)).toEqual([b, base, c])
  expect(ordered([c, base, b], "score", false, scores)).toEqual([base, b, c])
  expect(scorePeers([base, { ...b, peer: "H30269|跟踪" }], priorities.月度调仓, day, day).size).toBe(0)
  expect(scorePeers([base, b], [0, 0, 0, 0], day, day).size).toBe(0)
  expect(eligibility(c, day, day)).toContain("双边")
  for (const patch of [
    { traded: false },
    { amountIssue: true },
    { returnIssue: "异常" },
    { pairDay: "2024-03-19" },
    { med20: undefined },
    { cost: undefined },
    { cash: true },
  ]) {
    expect(eligibility({ ...base, ...patch }, day, day)).not.toBe("")
  }
  expect(eligibility(base, day, "2024-04-20")).toContain("更新")
})
test("cash amounts include one minimum commission and at most whole ETF lots", () => {
  expect(
    premiumRisk(
      [
        { ...base, premium: 25 },
        { ...base, premium: 1 },
      ],
      3,
      25000,
      day,
      day,
    ),
  ).toMatchObject({ count: 1, below: 1, low: 5000, high: 5000 })
  expect(premiumRisk([{ ...base, premium: 25 }], 3, 25000, day, "2024-04-10")).toBeNull()
  expect(trial(base, 25000)).toMatchObject({ shares: 12400, fee: 5, cash: 195, annual: 124 })
  expect(trial(base, 204.99)).toMatchObject({ shares: 0, fee: 0, cash: 204.99 })
  expect(trial(base, 205)).toMatchObject({ shares: 100, fee: 5, cash: 0 })
  expect(trial(base, 200, 0, 0)).toMatchObject({ shares: 100, cash: 0 })
  expect(trial({ ...base, traded: false }, 25000)).toBeNull()
  for (const px of [0.001, 0.507, 1.047, 11.253, 101.001])
    for (const budget of [1, 5000, 25000, 100000]) {
      const t = trial({ ...base, price: px }, budget)!
      expect(t.value + t.cash + t.fee).toBeCloseTo(budget, 2)
      expect(t.cash).toBeGreaterThanOrEqual(0)
      expect(t.shares % 100).toBe(0)
      const more = t.value + px * 100
      expect(more + Math.max(5, Math.round((more * 2) / 100) / 100)).toBeGreaterThan(budget)
    }
})
test("same-index fee savings account for selling, buying, and both half-spreads", () => {
  const old = { ...base, cost: 0.6, spread: 8, premium: 1.3 }
  const next = { ...base, symbol: "159632.SZ", cost: 0.2, spread: 12, premium: 0.8 }
  const value = switchingCost(old, next, 25000, 2, 5, day, day)!
  expect(value.fee).toBe(10)
  expect(value.spread).toBe(25)
  expect(value.annual).toBeCloseTo(100)
  expect(value.firstYear).toBeCloseTo(65)
  expect(value.months).toBeCloseTo(4.2)
  expect(value.premiumDelta).toBeCloseTo(-0.5)
  expect(switchingCost(next, old, 25000, 2, 5, day, day)?.months).toBeNull()
  for (const other of [
    old,
    { ...next, spread: undefined },
    { ...next, peer: "000300|跟踪" },
    { ...next, traded: false },
  ])
    expect(switchingCost(old, other, 25000, 2, 5, day, day)).toBeNull()
  expect(switchingCost(old, next, 100, 2, 5, day, day)).toBeNull()
  expect(switchingCost(old, next, 25000, 2, 5, day, "2024-04-01")).toBeNull()
})
test("filters intersect, reject missing numeric values, and keep positive PE distinct from losses", () => {
  const filter = decodeFilters({
    q: "nasdaq 513",
    unknown: 1,
    bounds: { premium: "−0.5", cost: "0.5", med: "0.02" },
  })
  const match = predicate(filter, "etf", new Set(), day, day)
  expect(match({ ...base, premium: -0.6 }, searchText(base))).toBeTruthy()
  expect(match({ ...base, premium: 0.2 }, searchText(base))).toBeFalsy()
  expect(match(base, searchText(base))).toBeFalsy()
  const stock = { ...base, kind: "stock" as const, industry: "制造" }
  const under = predicate(
    { ...initialFilters(), bounds: { pe: "15", dip: "20" } },
    "stock",
    new Set(),
    day,
    day,
  )
  expect(under({ ...stock, pe: 12, drawdown: -20 }, "")).toBeTruthy()
  expect(under({ ...stock, pe: -1, drawdown: -12 }, "")).toBeFalsy()
  expect(under({ ...stock, pe: 2, drawdown: -20.5 }, "")).toBeFalsy()
})
test("saved region filters recognize city, province and autonomous region names without guessing", () => {
  for (const [short, full] of [
    ["上海", "上海市"],
    ["广东", "广东省"],
    ["广西", "广西壮族自治区"],
    ["吉林市", "吉林市"],
    ["境外", "境外"],
  ]) {
    expect(decodeFilters({ area: short }).area).toBe(full)
    expect(decodeFilters({ area: full }).area).toBe(full)
  }
})

test("period comparison uses adjacent YTD records, never carries a gap forward", () => {
  const reports: Reports = new Map(
    ["2022-12-31", "2023-03-31", "2023-06-30", "2023-12-31", "2024-03-31"].map((period, j) => [
      period,
      { period, published: period, profit: (j + 1) * 1e8 },
    ]),
  )
  expect(reportValue(reports, "2024-03-31", "qProfit")).toBe(5)
  expect(reportValue(reports, "2023-06-30", "qProfit")).toBe(1)
  expect(reportValue(reports, "2023-12-31", "qProfit")).toBeNull()
  expect(reportWindow([reports], "历年同期")).toEqual(["2023-03-31", "2024-03-31"])
  expect(reportWindow([reports], "年报")).toEqual(["2022-12-31", "2023-12-31"])
})

const audit = async (page: Page) => {
  const data = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
  expect(data.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy()
}
const rows = (page: Page) => page.getByRole("region", { name: "全市场行情表" }).locator("tbody tr")
test.describe("local market research", () => {
  test.use({ markets: true, screener: true })
  test.beforeEach(async ({ desk }) => {
    await click(desk, "筛选表")
  })
  test("screen, change strategy assumptions, bookmark a filter, and export every match", async ({
    desk: p,
  }) => {
    await expect(rows(p)).toHaveCount(5)
    await click(p, "纳指 100")
    await expect(rows(p)).toHaveCount(3)
    const score = p.getByRole("region", { name: "同指数策略匹配" })
    await expect(score).toContainText("100.00")
    await click(p, "策略偏好")
    await field(p, "金额（元）").fill("50000")
    await click(p, "应用偏好")
    await expect(score).toContainText("200.00")
    await click(p, "展开筛选条件")
    await click(p, "更多条件")
    await field(p, "管理费＋托管费≤").fill("0.20")
    await expect(rows(p)).toHaveCount(2)
    await expect(score).toContainText("3 只参与评分")
    await click(p, "筛选方案")
    await field(p, "筛选方案名称").fill("费用观察")
    await click(p, "保存当前")
    await p.keyboard.press("Escape")
    await click(p, "重置")
    await expect(rows(p)).toHaveCount(5)
    await click(p, "筛选方案")
    await p.getByRole("button", { name: /费用观察.*套用/ }).click()
    await expect(rows(p)).toHaveCount(2)
    const downloaded = p.waitForEvent("download")
    await click(p, "导出 CSV")
    const body = await readFile(await (await downloaded).path(), "utf8")
    expect(body.split("\r\n")).toHaveLength(3)
    expect(body).toContain("159941.SZ")
    expect(body).not.toContain("513100.SH")
    await click(p, "加入自选 159941.SZ")
    await click(p, "自选 1")
    await expect(rows(p)).toHaveCount(1)
    await p.reload()
    await expect(button(p, "自选 1")).toBeVisible()
    await audit(p)
  })
  test("ETF comparison and fixed-slot replacement create a reproducible local draft", async ({ desk: p }) => {
    await click(p, "加入待回测 518880.SH")
    await click(p, "纳指 100")
    await click(p, "比较前 3 只")
    const d = p.locator(".watch .sc-detail")
    await expect(p.getByRole("dialog")).toHaveCount(0)
    await expect(d.locator(".m-plot")).toBeVisible()
    await click(p, "放大收益差")
    await d.getByLabel("对照标的").selectOption("1")
    await expect(d).toContainText("收益差 bp")
    await click(p, "净值拆解")
    await click(p, "市价与净值收益差")
    await expect(d.getByRole("region", { name: "净值与市价收益拆解" })).toContainText("相对波动率")
    const reference = d.getByRole("combobox", { name: "净值对照", exact: true })
    await reference.selectOption("2")
    await expect(reference).toHaveValue("2")
    await audit(p)
    await click(p, "指标")
    await expect(d).toContainText("预算与成本")
    await click(p, "换仓成本")
    await d.getByRole("combobox", { name: "假设换出" }).selectOption("2")
    await expect(d).toContainText("首年净节省")
    await expect(d.locator(".sc-breakeven td").last()).toHaveText("基准")
    await click(p, "换标回测")
    await click(p, "运行换标回测")
    await expect(d.locator(".sc-swap tbody tr")).toHaveCount(3)
    await expect(d).toContainText("候选占 50%")
    await audit(p)
    await d.locator(".sc-swap tbody tr").first().getByRole("button", { name: "打开" }).click()
    await expect(p.getByRole("dialog", { name: "用所选标的回测" })).toContainText("518880.SH 50%")
    await click(p, "打开为草稿")
    await expect(p.locator(".curve").first()).toBeVisible()
  })
  test("the same company region from two venues is one option and one searchable group", async ({
    desk: p,
  }) => {
    await p.getByRole("button", { name: /^股票筛选/ }).click()
    await click(p, "展开筛选条件")
    const area = field(p, "公司地区")
    await expect(area.locator("option")).toHaveText(["公司地区", "上海市"])
    await area.selectOption("上海市")
    await field(p, "搜索全市场股票").fill("上海市")
    await expect(rows(p)).toHaveCount(2)
    await click(p, "估值与规模")
    await expect(rows(p).getByText("上海市", { exact: true })).toHaveCount(2)
    const dl = p.waitForEvent("download")
    await click(p, "导出 CSV")
    const csv = await readFile(await (await dl).path(), "utf8")
    expect(csv.match(/上海市/g)).toHaveLength(2)
  })

  test("compare stocks across venues, navigate quarterly charts, export and check mobile layout", async ({
    desk: p,
  }) => {
    await p.getByRole("button", { name: /^股票筛选/ }).click()
    await expect(rows(p)).toHaveCount(2)
    await click(p, "低估值盈利")
    await expect(rows(p)).toHaveCount(1)
    await expect(rows(p)).toContainText("600001")
    await click(p, "同行 2 只 600001.SH")
    await expect(rows(p)).toHaveCount(2)
    await p.setViewportSize({ width: 390, height: 844 })
    await field(p, "对比 600001.SH").check()
    await field(p, "对比 920001.BJ").check()
    await click(p, "横向对比")
    const d = p.getByRole("dialog")
    await expect(d.locator(".m-plot")).toBeVisible()
    await expect(d.getByText("换标回测")).toHaveCount(0)
    await click(p, "财报")
    await expect(d.locator(".m-plot")).toBeVisible()
    await field(p, "财报指标").selectOption("profitGrowth")
    await expect(d.getByRole("region", { name: "历史财报表" })).toContainText("8.00%")
    await audit(p)
    const downloaded = p.waitForEvent("download")
    await click(p, "导出财报")
    const body = await readFile(await (await downloaded).path(), "utf8")
    expect(body.split("\r\n")).toHaveLength(7)
    expect(body).toContain("920001.BJ")
    await p.keyboard.press("Escape")
    await click(p, "加入自选 920001.BJ")
    await expect(button(p, "自选 1")).toBeVisible()
    await audit(p)
  })
})
