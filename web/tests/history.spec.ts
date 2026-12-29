import { expect, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { readFile } from "node:fs/promises"
import path from "node:path"
import { click, field, test } from "./fixture"
import { simulate, track, holds, type Report } from "../src/allocation/history/model"

const exact = (p: Page, name: string) => p.locator(".cy-work").getByRole("button", { name, exact: true })
const tab = async (p: Page, name: string) =>
  p.locator(".cy-nav").getByRole("button", { name, exact: true }).click()
const pick = (p: Page, name: string) =>
  p.locator(".cy-work:visible").getByRole("combobox", { name, exact: true })
const show = async (p: Page) => {
  await click(p, "长周期研究")
  await expect(p.getByRole("heading", { name: "长周期资产配置" })).toBeVisible()
}
const area = (p: Page, name: string) => p.getByRole("region", { name, exact: true })
async function audit(p: Page) {
  const results = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()
  expect(results.violations.map((r) => [r.id, r.nodes[0].target])).toEqual([])
  expect(await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
}

test("empty research stays local, retry and back work", async ({ desk: p }) => {
  await click(p, "资产配置")
  await show(p)
  await expect(p.locator(".cy-work")).toContainText("尚未生成")
  await exact(p, "重新读取").click()
  await expect(exact(p, "同步沪深历史库")).toBeVisible()
  await expect(p.locator(".cy-work")).not.toContainText("./start")
  await audit(p)
  await exact(p, "返回资产配置").click()
  await expect(p.locator(".cy-work")).toHaveCount(0)
})

test("research resumes only on demand and remains stoppable after navigating back", async ({ desk: p }) => {
  const writes: unknown[] = []
  let job: { running: boolean; slot: string; phase?: string; cancelled?: boolean } = {
    running: false,
    slot: "cycles",
  }
  await p.route("**/api/lab/allocation/cycles/job", async (route) => {
    const request = route.request()
    if (request.method() === "GET") {
      await route.fulfill({
        json: {
          inputs: { market: null, funds: true, sealed: false, partial: true },
          sync: { running: false },
          job,
        },
      })
      return
    }
    writes.push([request.method(), request.postDataJSON()])
    job =
      request.method() === "POST"
        ? { slot: "cycles", running: true, phase: "下载公开资料 21/267" }
        : { slot: "cycles", running: false, cancelled: true }
    await route.fulfill({ json: job })
  })
  await click(p, "资产配置")
  await show(p)
  await expect(exact(p, "继续下载并生成")).toBeVisible()
  expect(writes).toEqual([])
  await exact(p, "继续下载并生成").click()
  await expect(p.locator(".cy-operation")).toContainText("21/267")
  await exact(p, "返回资产配置").click()
  await show(p)
  await expect(p.locator(".cy-operation")).toContainText("21/267")
  await exact(p, "停止计算").click()
  await expect(p.locator(".cy-operation")).toContainText("已停止")
  await expect(exact(p, "继续下载并生成")).toBeVisible()
  expect(writes).toEqual([
    ["POST", { mode: "download" }],
    ["DELETE", {}],
  ])
})

test("simulation respects funding, drift, flat cash and purchase power", () => {
  const r = {
    months: ["1999-12", "2000-01", "2000-02"],
    monthly: { ndx: [10, -10, 10], cash: [0, 0, 0] },
  }
  const w = { ndx: 50, cash: 50 }
  const t = track(simulate(r, w, 0, 3, 12, 0), 100)
  expect(t.end).toBeCloseTo(105 * (0.5 + 0.5 * 0.9 * 1.1), 8)
  expect(holds(track([10, -10, 20], 100), 2).n).toBe(2)
  expect(track([10], 100, [100, 110]).end).toBeCloseTo(100, 8)
  expect(track(simulate(r, { cash: 100 }, 0, 3, 1, 2)).drawdown).toBe(0)
  expect(track(simulate(r, { ndx: 100 }, 0, 3, 1, 0, true)).end).toBeCloseTo(100000, 6)
})

if (process.env.QA_PUBLIC_STUDY && process.env.QA_CYCLE_STUDY) {
  test.describe("fixed long history", () => {
    test.use({ allocation: true, monthly: false })
    test("the custom engine agrees with the independent Python calculations", async () => {
      const d = JSON.parse(
        await readFile(path.join(process.env.QA_CYCLE_STUDY!, "cycle-study/research.json"), "utf-8"),
      ) as Report
      for (const [k, plan] of Object.entries(d.plans)) {
        const end = d.months.length
        const base = track(simulate(d, plan, 0, end, 1, 0))
        expect(base.cagr).toBeCloseTo(d.windows.all.rows[k].cagr, 4)
        expect(base.drawdown).toBeCloseTo(d.windows.all.rows[k].drawdown, 4)
        expect(track(simulate(d, plan, 0, end, 1, 0), 100000, d.cpi).cagr).toBeCloseTo(
          d.windows.all.rows[k].real,
          4,
        )
        if (!d.sensitivity.standard[k]) continue
        for (const [freq, fee, scenario] of [
          [1, 1, "fee1"],
          [1, 2, "fee2"],
          [3, 0, "every3"],
          [6, 0, "every6"],
          [12, 0, "every12"],
          [1, 0, "bothFlat"],
        ] as const) {
          const got = track(simulate(d, plan, 0, end, freq, fee, scenario === "bothFlat"))
          const expected = d.sensitivity.standard[k][scenario]
          expect(got.end).toBeCloseTo(expected.final, 1)
          expect(got.drawdown).toBeCloseTo(expected.drawdown, 4)
        }
      }
    })
    test("read-only comparison, CPI, rolling windows and CSV", async ({ desk: p }) => {
      const writes: string[] = []
      p.on("request", (r) => {
        if (r.method() !== "GET") writes.push(r.method())
      })
      await show(p)
      await expect(p.locator(".cy-explainer")).toContainText("这 7.5% 配入黄金")
      await exact(p, "知道了").click()
      await pick(p, "主方案").selectOption("equal")
      await pick(p, "对照方案").selectOption("weather")
      await expect(p.locator(".cy-totals")).toContainText("11.98%")
      await expect(p.locator(".cy-hold")).toContainText("192 个起投月")
      await expect(p.locator(".cy-overlap")).toContainText("0 / 192")
      await pick(p, "同跌持有年数").selectOption("1")
      await expect(p.locator(".cy-overlap")).toContainText("7 / 240")
      await expect(area(p, "同期盈亏分组")).toContainText("-18.91%")
      await exact(p, "查看逐期明细").click()
      await expect(area(p, "逐期盈亏明细").locator("tbody tr")).toHaveCount(7)
      await exact(p, "实际购买力").click()
      await expect(p.locator(".cy-overlap")).toContainText("10 / 240")
      await expect(area(p, "逐期盈亏明细")).toContainText("2011-01")
      await pick(p, "计划持有年数").selectOption("5")
      await expect(area(p, "逐期盈亏明细")).toHaveCount(0)
      await pick(p, "到期盈亏分组").selectOption("1")
      await expect(area(p, "逐期盈亏明细").locator("tbody tr")).toHaveCount(16)
      await exact(p, "收起逐期明细").click()
      await expect(p.locator(".cy-totals")).toContainText("9.69%")
      await exact(p, "滚动年化").click()
      const plot = p.locator(".cy-plot").first()
      await plot.press("Home")
      await expect(plot).toHaveAttribute("aria-valuetext", /2010-12/)
      await plot.press("ArrowRight")
      await plot.press("Enter")
      await expect(p.locator(".cy-chart-caption")).toContainText("已固定")
      await pick(p, "计划持有年数").selectOption("10")
      await expect(p.locator(".cy-hold")).toContainText("132 个起投月")
      await pick(p, "对照区间").selectOption("covid")
      await expect(p.locator(".cy-totals")).toContainText("不足一年")
      await exact(p, "2021 年前").click()
      await exact(p, "名义金额").click()
      await expect(p.locator(".cy-totals")).toContainText("12.23%")
      const saved = p.waitForEvent("download")
      await exact(p, "导出对照表").click()
      const csv = await readFile(await (await saved).path(), "utf-8")
      expect(csv.split("\r\n")).toHaveLength(106)
      expect(csv).not.toContain("token")
      expect(writes).toEqual([])
      await audit(p)
      await exact(p, "返回资产配置").click()
      await expect(p.locator(".aa-legend")).toContainText("81.07%")
    })
    test("country controls, macro, proxies, simulation and premium", async ({ desk: p }) => {
      await show(p)
      await tab(p, "中债与美债")
      await expect(area(p, "同期限对照")).toContainText("2.28%")
      await expect(area(p, "可比利率起点")).toContainText("0 / 189")
      await expect(area(p, "可比利率起点")).toContainText("2.538%")
      await exact(p, "简化全天候").click()
      await expect(area(p, "永久组合现金替代")).toContainText("8.16%")
      await exact(p, "沪深 300").click()
      await expect(area(p, "永久组合现金替代")).toContainText("6.84%")
      await expect(area(p, "同期限对照")).toContainText("8.19%")
      const fx = p.getByRole("slider", { name: "美元兑人民币一年变动" })
      await fx.press("End")
      await expect(fx).toHaveAttribute("aria-valuetext", "+15.00%")
      await exact(p, "5 年").click()
      await expect(area(p, "平价债券压力")).toContainText("-3.29%")
      await audit(p)
      await tab(p, "经济周期")
      await expect(area(p, "同月压力")).toContainText("-1.81%")
      await pick(p, "经济分组").selectOption("rates10")
      await expect(area(p, "季度分组")).toContainText("-1.11%")
      await p.locator(".cy-calendar button").first().click()
      await expect(p.locator(".cy-quarter")).toContainText("缺少上季末")
      await pick(p, "经济分组").selectOption("rates")
      await p.locator(".cy-calendar button").last().click()
      await expect(p.locator(".cy-quarter")).toContainText("2026 Q3")
      await tab(p, "更早历史")
      await pick(p, "历史代理区间").selectOption("whole")
      await expect(area(p, "早期项目总览")).toContainText("9.78%")
      await pick(p, "历史代理区间").selectOption("growth")
      await expect(area(p, "早期事件")).toContainText("1987 年股灾")
      if (await pick(p, "历史代理区间").locator("option[value=annual]").count()) {
        await pick(p, "历史代理区间").selectOption("annual")
        await expect(area(p, "年度环境对照")).toContainText("大萧条")
        await audit(p)
      }
      await tab(p, "基金实测")
      await expect(area(p, "期末溢价影响")).toContainText("242,420")
      await expect(area(p, "模拟仓位偏差")).toContainText("20.25%")
      await expect(area(p, "国债整手试算")).toContainText("14.15%")
      await p.getByRole("slider", { name: "整手试算本金" }).press("Home")
      await expect(area(p, "国债整手试算")).toContainText("0 手")
      await exact(p, "回到 10 万").click()
      await expect(area(p, "独立起投")).toContainText("7 / 83")
      await pick(p, "模拟建仓时长").selectOption("60")
      await expect(area(p, "独立起投")).toContainText("158,421")
      await expect(area(p, "成交频率对照").locator("tbody tr")).toHaveCount(4)
      await expect(area(p, "国债合并预算")).toHaveCount(0)
      await pick(p, "实测方案").selectOption("weather")
      await expect(area(p, "国债合并预算")).toContainText("54,954.80")
      await expect(area(p, "国债合并预算")).toContainText("41,352.20")
      await expect(area(p, "国债合并预算")).toContainText("45.20")
      await p.getByRole("slider", { name: "整手试算本金" }).press("Home")
      await expect(area(p, "国债合并预算")).toContainText("27,205.20")
      await expect(area(p, "国债合并预算")).not.toContainText("54,954.80")
      await exact(p, "回到 10 万").click()
      await audit(p)
      await pick(p, "实测方案").selectOption("equal")
      await pick(p, "基金实测区间").selectOption("previous")
      await expect(area(p, "期末溢价影响")).toContainText("173,742")
      await pick(p, "基金实测区间").selectOption("commodity")
      await pick(p, "实测方案").selectOption("weatherLocal")
      await expect(p.locator(".cy-page:visible")).not.toContainText("NaN")
      await tab(p, "稳健性")
      await pick(p, "压力测试方案").selectOption("equalUS")
      await expect(area(p, "叠加压力").locator("tbody tr")).toHaveCount(7)
      await tab(p, "方法与来源")
      await expect(p.locator(".cy-fingerprints")).toContainText("b637cfe0f7813")
    })
    test("mobile theme, controls, ordinary and custom modes", async ({ desk: p }) => {
      test.setTimeout(60000)
      await p.setViewportSize({ width: 375, height: 812 })
      await click(p, "切换深色模式")
      await field(p, "工作台模式").selectOption("ordinary")
      await show(p)
      await expect(exact(p, "自选比例")).toHaveCount(0)
      await audit(p)
      await tab(p, "经济周期")
      await audit(p)
      await tab(p, "中债与美债")
      await audit(p)
      await exact(p, "返回组合对比").click()
      await field(p, "工作台模式").selectOption("expert")
      await show(p)
      await tab(p, "自选比例")
      await pick(p, "载入配置比例").selectOption("equal")
      const ndx = p.getByRole("spinbutton", { name: "纳指 100权重" })
      await ndx.fill("42")
      await expect(p.locator(".cy-error")).toContainText("117")
      await ndx.fill("12.5")
      await expect(p.locator(".cy-inputs")).toContainText("12.50%")
      await pick(p, "调仓频率").selectOption("6")
      await pick(p, "模拟成本").selectOption("1")
      await p.locator(".cy-check input").check()
      await p.setViewportSize({ width: 320, height: 770 })
      await audit(p)
      await tab(p, "持有体验")
      await audit(p)
      await tab(p, "自选比例")
      await expect(ndx).toHaveValue("12.5")
      await field(p, "工作台模式").selectOption("ordinary")
      await expect(p.locator(".cy-custom:visible")).toHaveCount(0)
      await expect(exact(p, "自选比例")).toHaveCount(0)
    })
  })
}
