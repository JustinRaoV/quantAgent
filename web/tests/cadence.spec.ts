import { expect } from "@playwright/test"
import { click, field, test } from "./fixture"
import type { CadenceStudy } from "../src/allocation/cadenceData"
import type { Result } from "../src/lab/model"

const section = "四资产调仓对比"

test("a clean book can explore without a quote request or fake calendar dates", async ({ desk: p }) => {
  const requests: string[] = []
  p.on("request", (r) => {
    if (r.method() !== "GET") requests.push(r.url())
  })
  await p.getByLabel("工作台模式").selectOption("ordinary")
  await expect(p.getByRole("heading", { name: "还没有录入资产" })).toBeVisible()
  await expect(p.getByText("合成练习 · 非真实行情")).toHaveCount(0)
  await click(p, "组合对比")
  const exercise = p.getByRole("region", { name: section })
  await expect(exercise).toContainText("合成练习 · 非真实行情")
  const slider = exercise.getByRole("slider", { name: "按模拟日查看合成曲线" })
  await slider.press("Home")
  await expect(slider).toHaveAttribute("aria-valuetext", /起始资金.*100,000/)
  await slider.press("ArrowRight")
  await expect(slider).toHaveAttribute("aria-valuetext", /第 1 日/)
  await slider.press("End")
  await expect(slider).toHaveAttribute("aria-valuetext", /第 522 日/)
  await click(p, "回撤")
  await exercise.getByRole("button", { name: /买入持有/ }).click()
  await expect(exercise).toContainText("与每月调仓相比")
  await exercise.getByText("计算口径与数据来源").click()
  await expect(exercise).toContainText("人民币国债 511010.SH")
  await expect(exercise).not.toContainText(/20\d\d-\d\d-\d\d/)
  await click(p, "在专业模式获取行情")
  await expect(p.getByRole("button", { name: "获取四只 ETF 行情并对比" })).toBeVisible()
  expect(requests).toEqual([])
})

test.describe("starter budget handoff", () => {
  test.use({ markets: true })

  test("keeps budget and selection in memory, excludes zero allocations and flags missed lots", async ({
    desk: p,
  }) => {
    const writes = new Set<string>()
    p.on("request", (request) => {
      if (request.method() !== "GET") writes.add(new URL(request.url()).pathname)
    })
    await field(p, "模拟调仓周期").selectOption("quarterly")
    await expect(field(p, "模拟调仓周期")).toHaveValue("quarterly")
    await click(p, "调整配置")
    await field(p, "模拟本金（元）").fill("81234")
    await field(p, "纳指模拟权重").fill("40")
    await field(p, "黄金模拟权重").fill("30")
    await field(p, "人民币国债模拟权重").fill("0")
    await field(p, "红利低波模拟权重").fill("30")
    await click(p, "应用配置")
    const budget = p.getByRole("region", { name: "配置试算" })
    await expect(budget).toContainText("¥81,234")
    await expect(budget).not.toContainText("人民币国债")
    await click(p, "对比调仓方式")
    const view = p.getByRole("region", { name: section })
    await expect(view).toContainText("投入 ¥81,234")
    await expect(view).toContainText("纳指 40%、黄金 30%、红利低波 30%")
    await expect(view.getByRole("button", { name: /^每季度调仓/ })).toHaveAttribute("aria-pressed", "true")
    await expect(view.getByRole("button", { name: "获取 3 只 ETF 行情并对比" })).toBeVisible()
    expect(p.url()).not.toContain("81234")
    await view.getByRole("button", { name: "调整配置" }).click()
    await field(p, "模拟本金（元）").fill("13000")
    await click(p, "恢复等权")
    await click(p, "重新试算")
    await expect(view).toContainText("各占 25%")
    await expect(view).toContainText("人民币国债 首日未建仓")
    expect([...writes]).toEqual(["/api/lab/allocation/cadence"])
  })
})

test.describe("verified historical sessions", () => {
  test.use({ cache: true })
  test("a partial download preserves the previous result and retries failed sources only", async ({
    desk: p,
  }) => {
    await click(p, "资产配置")
    const view = p.getByRole("region", { name: section })
    const requests: string[] = []
    await p.route("**/api/lab/history", async (r) => {
      const body = r.request().postDataJSON()
      expect(Object.keys(body)).toEqual(["symbol"])
      requests.push(body.symbol)
      if (body.symbol === "518880.SH" && requests.length <= 4)
        await r.fulfill({ status: 422, json: { error: "暂时离线" } })
      else await r.fulfill({ json: body })
    })
    await expect(view).toContainText("本机历史")
    const last = await view.locator(".cadence-options").innerText()
    await click(p, "更新行情")
    await expect(view).toContainText("518880.SH · 暂时离线")
    expect(requests).toHaveLength(4)
    expect(await view.locator(".cadence-options").innerText()).toEqual(last)
    await click(p, "仅重试失败的 1 只")
    await expect(view).not.toContainText("暂时离线")
    await expect(view).toHaveAttribute("aria-busy", "false")
    expect(requests.slice(4)).toEqual(["518880.SH"])
    await expect(view).toContainText("本机历史")
  })

  test("a detailed study starts from the identical dates, budget and price versions", async ({ desk: p }) => {
    await click(p, "资产配置")
    const view = p.getByRole("region", { name: section })
    await expect(view).toContainText("本机历史")
    const quoteRequests: string[] = []
    p.on("request", (r) => {
      if (r.url().endsWith("/api/lab/history")) quoteRequests.push(r.url())
    })
    const selected = p.waitForResponse((r) => r.url().endsWith("cadence?source=local&years=3"))
    await click(p, "近3年")
    const result: CadenceStudy = await (await selected).json()
    await expect(view).toHaveAttribute("aria-busy", "false")
    await expect(view).toContainText(result.dates[0] + " 至 " + result.dates.at(-1))
    await view.getByRole("button", { name: /^每季度调仓/ }).click()
    await view.getByText("计算口径与数据来源").click()
    await expect(view.locator(".cadence-sources li")).toHaveCount(4)
    const pending = p.waitForResponse((r) => r.url().endsWith("/api/lab/backtest"))
    await click(p, "查看每季度调仓明细")
    const res = await pending
    const sent = res.request().postDataJSON()
    const info: Result = await res.json()
    const chosen = result.rows.find((r) => r.key === "quarterly")!
    expect(sent).toEqual(chosen.study)
    expect(info.stats.ending).toBe(chosen.ending)
    expect(info.stats.trade_cost).toBe(chosen.cost)
    expect(info.sessions).toBe(result.sessions)
    expect(info.sources.map((s) => s.fingerprint)).toEqual(result.sources.map((s) => s.fingerprint))
    await expect(p.locator(".curve").first()).toBeVisible()
    expect(quoteRequests).toEqual([])
  })
})
