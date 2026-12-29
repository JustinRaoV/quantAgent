import { expect, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { test, button, click, closed, field } from "./fixture"
import { boundsFor, changeBetween } from "../src/allocation/Interval"
import { withDates } from "../src/screen/Columns"
import { byHolding } from "../src/ledger/holdings"
import type { Position } from "../src/data"

const visible = (page: Page, css: string) => page.locator(css + ":visible").first()
async function fits(p: Page) {
  await expect.poll(() => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0)
}
async function accessible(p: Page) {
  const scan = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze()
  expect(scan.violations.map((v) => [v.id, v.nodes[0].target])).toEqual([])
}

test("interval uses actual valuation endpoints and never treats a missing price as zero", () => {
  const days = ["2024-03-01", "2024-03-04", "2024-03-05", "2024-03-08"]
  expect(boundsFor(days, "2024-03-02", "2024-03-07")).toEqual([1, 2])
  expect(boundsFor(days, "2024-03-02", "2024-03-04")).toBeNull()
  expect(boundsFor(days, "2024-03-04", "2024-03-02")).toBeNull()
  expect(boundsFor(days, "", "2024-03-02")).toBeNull()
  expect(changeBetween([100, 80, 120, 110], [1, 2])).toBeCloseTo(50, 9)
  expect(changeBetween([0, 120], [0, 1])).toBeNull()
  expect(changeBetween([10, NaN], [0, 1])).toBeNull()
  expect(changeBetween([10, 0], [0, 1])).toEqual(-100)
})
test("metric selections keep reference dates and disclosures without reordering chosen columns", () => {
  expect(withDates(["premium", "pair", "med20", "size", "indexPE"])).toEqual([
    "premium",
    "pair",
    "med20",
    "size",
    "indexPE",
    "at",
    "sizeDay",
    "pairDay",
    "end",
    "valueBasis",
    "valueDay",
  ])
  expect(withDates(["roe", "period", "profitGrowth", "pe"])).toEqual([
    "roe",
    "period",
    "profitGrowth",
    "pe",
    "at",
    "published",
  ])
})
test("positions compare amounts numerically with unpriced entries last in either direction", () => {
  const values = [null, "9.8", "117.01", "-4"].map((value) => ({ value }) as Position)
  const sort = (asc: boolean) =>
    [...values].sort((a, b) => byHolding(a, b, { asc, key: "value" })).map((x) => x.value)
  expect(sort(true)).toEqual(["-4", "9.8", "117.01", null])
  expect(sort(false)).toEqual(["117.01", "9.8", "-4", null])
})
test("desktop theme follows the system, table density and single-key choice survive reload", async ({
  desk: p,
}) => {
  await p.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" })
  await click(p, "设置与备份")
  await click(p, "跟随系统")
  await p.getByRole("combobox", { name: "表格密度" }).selectOption("compact")
  const root = p.locator("html")
  await expect(root).toHaveAttribute("data-theme", "dark")
  await p.keyboard.press("Escape")
  await p.keyboard.press("?")
  const keys = field(p, "启用单键快捷操作")
  await keys.uncheck()
  await accessible(p)
  await p.keyboard.press("Escape")
  await p.reload()
  await expect(root).toHaveAttribute("data-density", "compact")
  await expect(root).toHaveAttribute("data-theme", "dark")
  await p.emulateMedia({ colorScheme: "light" })
  await expect(root).toHaveAttribute("data-theme", "light")
  await p.keyboard.press("/")
  await closed(p)
  await p.keyboard.press("Control+Shift+k")
  await expect(field(p, "搜索代码、名称或页面")).toBeFocused()
  await p.keyboard.press("Escape")
  await click(p, "键盘快捷键")
  await keys.check()
  await p.keyboard.press("Escape")
  await p.keyboard.press("[")
  await expect(button(p, "展开导航文字")).toBeVisible()
  await fits(p)
})
test("open another workspace without changing the current page or sharing an opener", async ({ desk: p }) => {
  await click(p, "投资研究")
  const q = field(p, "研究问题")
  await q.fill("未发送的报告")
  const opened = p.waitForEvent("popup")
  await button(p, "账户持仓").click({ modifiers: ["Meta"] })
  const next = await opened
  try {
    await expect(next.locator("h1")).toHaveText("账户持仓")
    expect(new URL(next.url()).search).toBe("?view=ledger")
    expect(await next.evaluate(() => [window.opener === null, location.hash])).toEqual([true, ""])
    await click(next, "投资研究")
    await expect(field(next, "研究问题")).toHaveValue("")
    await click(next, "切换深色模式")
    await expect(p.locator("html")).toHaveAttribute("data-theme", "dark")
    await expect(q).toHaveValue("未发送的报告")
  } finally {
    await next.close()
  }
})

test("desktop navigation stays usable in a Mac split view, a laptop and a large monitor", async ({
  desk: p,
}) => {
  await p.emulateMedia({ reducedMotion: "reduce" })
  const items = p.locator(".pro-rail .nav-item button:visible")
  for (const width of [645, 688, 735, 828, 886, 980, 981, 1024, 1260, 1261, 1366, 1728, 2220]) {
    await p.setViewportSize({ width, height: width > 1440 ? 1080 : 780 })
    await fits(p)
    await expect(items).toHaveCount(8)
    await expect
      .poll(
        () =>
          items.evaluateAll((elements) =>
            elements.every((el) => {
              const r = el.getBoundingClientRect()
              const point = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
              return (
                r.x >= 0 && r.right <= innerWidth && r.width >= 38 && r.height >= 30 && el.contains(point)
              )
            }),
          ),
        { message: "navigation at " + width },
      )
      .toBe(true)
    if (width <= 980) await expect(p.locator(".pro-rail nav")).toHaveCSS("position", "static")
  }
  await p.setViewportSize({ width: 672, height: 506 })
  await click(p, "投资记录")
  await expect(p.locator("h1:visible")).toHaveText("投资记录")
  await fits(p)
  await click(p, "行情与估值")
  await expect(p.locator("h1:visible")).toHaveText("行情与估值")
  await fits(p)
})

test("an unsent research question survives navigation without reusing network permission", async ({
  desk: p,
}) => {
  await click(p, "投资研究")
  const q = field(p, "研究问题")
  await q.fill("核对账户")
  await q.press("/")
  await q.press("]")
  await closed(p)
  const allow = field(p, "允许本次查公开数据")
  await allow.check()
  await click(p, "投资记录")
  await click(p, "投资研究")
  await expect(q).toHaveValue("核对账户/]")
  await expect(allow).not.toBeChecked()
  expect(
    await p.evaluate(() => [...Object.values(localStorage), ...Object.values(sessionStorage)].join(" ")),
  ).not.toContain("核对账户/]")
  await q.fill("")
  await click(p, "收起任务与研究历史")
  await expect(p.locator(".desk-companion")).toBeHidden()
  await click(p, "显示任务与研究历史")
  await expect(p.locator(".desk-companion")).toBeVisible()
  await fits(p)
})

test.describe("desktop exchange browser", () => {
  test.use({ screener: true, markets: true })
  test.beforeEach(async ({ desk }) => {
    await click(desk, "筛选表")
  })
  test("selecting a row, changing period, moving the split and opening details work by keyboard", async ({
    desk: p,
  }) => {
    const peek = p.getByRole("complementary", { name: "行情预览" })
    const separator = p.getByRole("separator", { name: "行情预览宽度" })
    const table = p.getByRole("region", { name: "全市场行情表" })
    const rows = table.locator("tbody tr")
    await expect(rows).toHaveCount(5)
    const original = Number(await separator.getAttribute("aria-valuenow"))
    const box = (await separator.boundingBox())!
    const x = box.x + box.width / 2,
      y = box.y + 90
    await p.mouse.move(x, y)
    await p.mouse.down()
    await p.mouse.move(x - 46, y, { steps: 5 })
    await p.mouse.up()
    await expect(separator).toHaveAttribute("aria-valuenow", String(original + 46))
    await separator.press("ArrowRight")
    await expect(separator).toHaveAttribute("aria-valuenow", String(original + 34))
    await rows.nth(1).locator("td").first().click()
    await expect(peek.locator("h2")).toHaveText(await rows.nth(1).locator(".sc-name b").innerText())
    await p.keyboard.press("ArrowDown")
    const name = await rows.nth(2).locator(".sc-name b").innerText()
    await expect(peek.locator("h2")).toHaveText(name)
    await expect(peek.locator(".m-plot")).toBeVisible()
    await click(p, "预览 1年")
    await expect(button(p, "预览 1年")).toHaveAttribute("aria-pressed", "true")
    await rows.nth(2).locator(".sc-name").press("Enter")
    await expect(p.locator(".watch .quote-title")).toContainText(name)
    await p.keyboard.press("Escape")
    await closed(p)
    await p.keyboard.press("]")
    await expect(peek).toBeHidden()
    await click(p, "展开筛选条件")
    await click(p, "收起筛选条件")
    await p.reload()
    await expect(button(p, "展开筛选条件")).toBeVisible()
    await expect(peek).toBeHidden()
    await click(p, "显示行情预览")
    await expect(separator).toHaveAttribute("aria-valuenow", String(original + 34))
    await separator.press("Enter")
    await expect(separator).toHaveAttribute("aria-valuenow", String(original))
    await fits(p)
    await accessible(p)
  })
  test("dragging a metric changes only the draft until applied, then updates other open windows", async ({
    desk: p,
  }) => {
    const next = p.waitForEvent("popup")
    await button(p, "行情与估值").click({ modifiers: ["Meta"] })
    const peer = await next
    try {
      await click(peer, "常看指标")
      const header = (page: Page) =>
        page.getByRole("region", { name: "全市场行情表" }).locator("thead th").nth(1)
      await expect(header(peer)).toContainText("最新价")
      await p.bringToFront()
      await click(p, "自定义常看指标")
      const metrics = p.locator(".sc-order span[draggable]")
      await metrics.nth(2).dragTo(metrics.first())
      await expect(metrics.first()).toHaveText("参考折溢价")
      await expect(header(peer)).toContainText("最新价")
      await click(p, "应用指标")
      await expect(header(p)).toContainText("参考折溢价")
      await expect(header(peer)).toContainText("参考折溢价")
      await click(p, "自定义常看指标")
      await click(p, "前移最新价")
      await p.keyboard.press("Escape")
      await expect(header(p)).toContainText("参考折溢价")
    } finally {
      await peer.close()
    }
  })
  test("ETF columns reappear in comparison with dates, and leave the stock defaults intact", async ({
    desk: p,
  }) => {
    const table = p.getByRole("region", { name: "全市场行情表" })
    await click(p, "自定义常看指标")
    await click(p, "前移涨跌幅")
    await p.getByRole("dialog").getByRole("button", { name: "净资产 亿", exact: true }).click()
    await click(p, "应用指标")
    await expect(table.locator("thead th").nth(1)).toContainText("涨跌幅")
    await expect(table.locator("thead")).toContainText("规模日期")
    await expect(table.locator("thead")).toContainText("估值日")
    await field(p, "对比 513100.SH").check()
    await field(p, "对比 513300.SH").check()
    await click(p, "横向对比")
    const d = p.locator(".watch .sc-detail")
    await d.getByRole("button", { name: "指标", exact: true }).click()
    await d.getByRole("button", { name: "常看指标", exact: true }).click()
    const matrix = d.locator(".sc-matrix")
    await expect(matrix).toContainText("规模日期")
    const before = await matrix.locator("tbody tr").count()
    await d.getByLabel("只看差异").check()
    expect(await matrix.locator("tbody tr").count()).toBeLessThan(before)
    await p.keyboard.press("Escape")
    await closed(p)
    await p.getByRole("button", { name: /^股票筛选/ }).click()
    await click(p, "常看指标")
    await expect(table.locator("thead")).toContainText("公告日")
    await expect(table.locator("thead")).not.toContainText("规模日期")
    await p.reload()
    await p.getByRole("button", { name: /^ETF 筛选/ }).click()
    await click(p, "常看指标")
    await expect(table.locator("thead th").nth(1)).toContainText("涨跌幅")
  })
  test("global search uses the local catalog and returns to the previous page after a quick look", async ({
    desk: p,
  }) => {
    await click(p, "投资记录")
    const sent: string[] = []
    p.on("request", (r) => sent.push(r.url() + " " + (r.postData() ?? "")))
    await p.keyboard.press("/")
    const input = field(p, "搜索代码、名称或页面")
    await input.fill("甲股份")
    const option = p.getByRole("option").filter({ hasText: "600001.SH" })
    await expect(option).toBeVisible()
    expect(sent.some((line) => line.includes("甲股份") || line.includes(encodeURIComponent("甲股份")))).toBe(
      false,
    )
    await input.press("Enter")
    await expect(p.locator(".quote-title")).toContainText("甲股份")
    await expect(p.locator(".quote-title")).toContainText("600001.SH")
    await p.keyboard.press("Escape")
    await expect(p.locator(".journal-grid")).toBeVisible()
    await closed(p)
  })
})

test.describe("research windows", () => {
  test.use({ cache: true, monthly: false })
  test("collapsing or resizing the rule editor retains the draft and zoom returns focus", async ({
    desk: p,
  }) => {
    const line = visible(p, ".curve")
    await expect(line).toBeVisible()
    const trigger = button(p, "放大图表")
    await trigger.click()
    const big = p.getByRole("dialog")
    await expect(big).toBeVisible()
    const slider = big.getByRole("slider")
    await slider.press("Home")
    await slider.press("ArrowRight")
    await expect(slider).toHaveAttribute("aria-valuenow", "1")
    expect((await slider.boundingBox())!.height).toBeGreaterThan(350)
    await p.keyboard.press("Escape")
    await closed(p)
    await expect(trigger).toBeFocused()
    const capital = field(p, "初始资金（元）")
    await capital.fill("95400")
    await click(p, "收起规则参数")
    await expect(capital).toBeHidden()
    await p.setViewportSize({ width: 1600, height: 1000 })
    await p.keyboard.press("]")
    await expect(capital).toHaveValue("95400")
    await p.setViewportSize({ width: 1100, height: 720 })
    await fits(p)
  })
})
if (process.env.QA_PUBLIC_STUDY && process.env.QA_CYCLE_STUDY) {
  test.describe("desktop allocation studies", () => {
    test.use({ allocation: true, monthly: false })
    test("the sidebar restores a research chapter and its reading position without changing report back", async ({
      desk: p,
    }) => {
      await click(p, "长周期研究")
      await p.locator(".cy-nav").getByRole("button", { name: "中债与美债" }).click()
      await p.getByRole("heading", { name: "汇率带来了什么" }).scrollIntoViewIfNeeded()
      await p.evaluate(() => window.scrollTo({ top: 864, behavior: "instant" }))
      await expect.poll(() => p.evaluate(() => Math.round(window.scrollY))).toBe(864)
      await click(p, "行情与估值")
      await expect(p.locator(".cy-work")).toBeHidden()
      await click(p, "资产配置")
      await expect(p.locator(".cy-nav [aria-pressed=true]")).toHaveText("中债与美债")
      await expect.poll(() => p.evaluate(() => Math.round(window.scrollY))).toBe(864)
      await click(p, "资产配置")
      await expect.poll(() => p.evaluate(() => window.scrollY)).toBe(0)
      await click(p, "返回资产配置")
      await expect(p.locator(".aa-chart-control").first()).toBeVisible()
      await expect(p).toHaveURL(/view=allocation$/)
    })
    test("measure, expand, use calendar bounds and open a long study from the keyboard", async ({
      desk: p,
    }) => {
      await p.setViewportSize({ width: 1440, height: 900 })
      const chart = p.locator(".aa-chart-control").first()
      await chart.press("Home")
      await chart.press("Shift+PageUp")
      await expect(p.locator(".aa-changes")).toBeVisible()
      await click(p, "放大图表")
      await field(p, "测量起日").fill("2022-01-01")
      await field(p, "测量止日").fill("2022-12-31")
      await expect(p.locator(".aa-interval")).toContainText("2022-01-04")
      await expect(p.locator(".aa-interval")).toContainText("2022-12-30")
      await chart.press("Escape")
      await closed(p)
      await expect(p.locator(".aa-changes")).toBeVisible()
      await chart.press("Escape")
      await expect(p.locator(".aa-interval")).toHaveCount(0)
      const r = (await chart.boundingBox())!
      await p.mouse.move(r.x + r.width * 0.22, r.y + 35)
      await p.mouse.down()
      await p.mouse.move(r.x + r.width * 0.65, r.y + 70, { steps: 6 })
      await p.mouse.up()
      await expect(p.locator(".aa-changes")).toBeVisible()
      await click(p, "清除区间")
      await click(p, "收起配置结构")
      await expect(p.locator(".aa-hero .aa-exposure")).toBeHidden()
      await p.keyboard.press("Control+k")
      const input = field(p, "搜索代码、名称或页面")
      await input.fill("中债与美债")
      await input.press("Enter")
      await expect(p).toHaveURL(/study=long&topic=bonds/)
      await expect(p.locator(".cy-nav [aria-pressed=true]")).toHaveText("中债与美债")
      await p.reload()
      await expect(p.locator(".cy-nav [aria-pressed=true]")).toHaveText("中债与美债")
      await click(p, "长周期研究目录")
      await expect(p.getByRole("dialog")).toContainText("持有体验")
      await p.keyboard.press("Escape")
      await p.goBack()
      await expect(chart).toBeVisible()
      await expect(button(p, "显示配置结构")).toBeVisible()
    })
  })
}
