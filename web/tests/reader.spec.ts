import { expect, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { button, click, field, closed, test } from "./fixture"
import { measurement } from "../src/markets/measure"
import { quoteBadges, type Security } from "../src/screen/model"
import type { Plot } from "../src/markets/plot"
import { appendWeight, fit } from "../src/weights"

const A = "513100.SH",
  B = "513300.SH",
  gold = "518880.SH",
  stock = "600001.SH"
const graph = (p: Page) => p.locator(".watch .m-plot").first()
const runs = (p: Page) => p.locator(".rule-workspace .curve:visible").first()
const search = (p: Page) => field(p, "搜索股票和 ETF")
const option = (p: Page, s: string) => p.getByRole("option", { name: new RegExp(s) })
async function openQuote(p: Page, code: string) {
  await search(p).fill(code.slice(0, 6))
  await option(p, code).click()
  await expect(p.locator(".watch .quote-title")).toContainText(code)
}
async function audit(page: Page) {
  const scan = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
  expect(scan.violations.map((f) => [f.id, f.nodes.map((n) => n.target)])).toEqual([])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}
async function save(p: Page, name: string, combo = false) {
  await p.keyboard.press("Control+s")
  const input = field(p, (combo ? "组合" : "策略") + "名称")
  await expect(input).toBeFocused()
  expect(
    await input.evaluate(
      (n: HTMLInputElement) => n.selectionStart === 0 && n.selectionEnd === n.value.length,
    ),
  ).toBe(true)
  await input.fill(name)
  await click(p, "确认保存")
  await closed(p)
  await expect(p.locator(".lab-switch:visible")).toContainText(name)
}
test("date measurement uses raw prices, compounds from the left endpoint and preserves missing values", () => {
  const base: Plot = {
    days: ["2022-02-25", "2023-01-05"],
    lines: [{ name: "甲", digits: 2, values: [25, 50], stroke: "#000" }],
    scale: "percent",
  }
  const shift = (values: (number | null)[], params: Partial<Plot> = {}) =>
    measurement({ ...base, ...params, lines: [{ ...base.lines[0], values }] }, 1, 0)
  expect(measurement({ ...base, compounded: true }, 1, 0)).toMatchObject({
    start: base.days[0],
    end: base.days[1],
    label: "区间收益",
    lines: [{ change: 20 }],
  })
  expect(shift([-50, -25], { compounded: true }).lines[0].change).toBe(50)
  expect(shift([-100, -25], { compounded: true }).lines[0].change).toBe(null)
  expect(shift([10, 8], { scale: "price" }).lines[0].change).toBeCloseTo(-20)
  expect(shift([0, 8], { scale: "price" }).lines[0].change).toBeNull()
  expect(shift([null, 8]).lines[0]).toMatchObject({ change: null, value: "—" })
  expect(shift([1, 2]).lines[0].value).toContain("个百分点")
  expect(shift([120, 12], { scale: "bp" }).lines[0].value).toBe("-108.00 bp")
})

test("native quote badges never substitute paired NAV for a missing snapshot or a trade for a halt", () => {
  const fund = {
    kind: "etf",
    price: 1.301,
    previous: 1.3,
    traded: true,
    premium: -0.2,
    pct: 0.07692,
  } as Security
  expect(quoteBadges(fund)).toEqual({ change: "+0.08%", amountChange: "+0.001", valuation: "折 0.20%" })
  expect(quoteBadges({ ...fund, pct: 0.000815, premium: -0.0042 })).toMatchObject({
    change: "+0.0008%",
    valuation: "折 0.0042%",
  })
  expect(quoteBadges({ ...fund, pct: -0.000001, premium: -0 })).toMatchObject({
    change: "0.00%",
    valuation: "平 0.00%",
  })
  expect(quoteBadges({ ...fund, premium: 2.43 }).valuation).toBe("溢 2.43%")
  expect(quoteBadges({ ...fund, traded: false })).toEqual({
    change: "无成交",
    amountChange: "无成交",
    valuation: "折溢 —",
  })
  expect(quoteBadges({ ...fund, premium: undefined, previous: undefined, pair: 40 })).toMatchObject({
    amountChange: "—",
    valuation: "折溢 —",
  })
  expect(quoteBadges({ ...fund, amountIssue: true }).valuation).toBe("折溢 —")
  expect(quoteBadges({ ...fund, kind: "stock", price: 11.34, previous: 11.36, pe: 18.37 })).toMatchObject({
    valuation: "PE 18.37",
    amountChange: "-0.02",
  })
})
test("adding a third rule preserves the existing ratio and the exact budget", () => {
  const before = [
    { id: "a", weight: 70 },
    { id: "b", weight: 30 },
  ]
  const result = appendWeight(before, { id: "c", weight: 0 })
  expect(result.map((v) => v.weight)).toEqual([46.67, 20, 33.33])
  expect(before.map((v) => v.weight)).toEqual([70, 30])
  expect(fit([{ weight: 0 }, { weight: 0 }, { weight: 0 }], 100).map((v) => v.weight)).toEqual([
    33.34, 33.33, 33.33,
  ])
  for (let i = 2; i <= 8; i++) {
    const rows = fit(
      Array.from({ length: i }, (_, j) => ({ weight: i + Math.sqrt(j + 1) })),
      100,
    )
    expect(rows.map((r) => Math.round(r.weight * 100)).reduce((a, b) => a + b, 0)).toEqual(10000)
  }
})

test.describe("desktop market reader", () => {
  test.use({ markets: true, screener: true })
  test("a stale backtest chunk leaves navigation usable and the watch basket survives a refresh", async ({
    desk: p,
  }) => {
    await click(p, "筛选表")
    await click(p, "纳指 100")
    await click(p, "加入待回测 " + A)
    await p.route("**/assets/Lab-*.css", (r) => r.abort(), { times: 1 })
    await click(p, "策略工作台")
    await expect(p.getByRole("heading", { name: "策略工作台未能正常显示" })).toBeVisible()
    await click(p, "账户持仓")
    await expect(p.getByRole("heading", { name: "账户持仓" })).toBeVisible()
    await click(p, "策略工作台")
    await click(p, "重新载入工作台")
    await expect(p.locator(".rule-workspace")).toBeVisible()
    await click(p, "行情与估值")
    if (await button(p, "筛选表").isVisible()) await click(p, "筛选表")
    await expect(p.getByRole("button", { name: "移除 " + A }).first()).toBeVisible()
  })
  test("a first stock backtest shows the selected codes before downloading an exchange history", async ({
    desk: p,
  }) => {
    const downloads: string[] = []
    p.on("request", (r) => {
      if (r.url().endsWith("/equity/sync")) downloads.push("sync")
    })
    for (const code of [stock, gold]) {
      await openQuote(p, code)
      await click(p, "加入回测")
    }
    await click(p, "回测 2 只")
    const codes = p.getByRole("group", { name: "待导入标的" })
    await expect(codes).toContainText(stock)
    await expect(codes).toContainText(gold)
    await expect(p.locator(".eq-setup")).toContainText("临时空间约 5 GB")
    await click(p, "返回行情调整标的")
    await expect(button(p, "回测 2 只")).toBeVisible()
    expect(downloads).toEqual([])
  })
  test("a fresh symbol tab wins over a saved watchlist as both markets load", async ({ desk: p }) => {
    await openQuote(p, A)
    await click(p, "加入自选")
    await expect(button(p, "取消自选")).toBeVisible()
    for (const code of [stock, gold]) {
      await p.evaluate(() => {
        sessionStorage.removeItem("qa-watch-active")
        sessionStorage.removeItem("qa-watch-group")
      })
      const url = new URL(p.url())
      url.search = new URLSearchParams({ view: "markets", symbol: code }).toString()
      await p.goto(url.toString())
      await expect(p.locator(".watch .quote-title")).toContainText(code)
      await expect(option(p, code)).toHaveAttribute("aria-selected", "true")
      await expect(graph(p)).toBeVisible()
    }
    const missing = new URL(p.url())
    missing.searchParams.set("symbol", "599999.SH")
    await p.goto(missing.toString())
    await expect(search(p)).toHaveValue("599999.SH")
    await expect(p.getByText("未找到匹配的股票或 ETF")).toBeVisible()
    await expect(p.locator(".watch .quote-title")).toHaveCount(0)
  })
  test("keyboard search, price inspection, compare, keyboard measurement, escape and watchlist", async ({
    desk: p,
  }) => {
    await expect(graph(p)).toBeVisible()
    await p.keyboard.press("Control+k")
    await expect(search(p)).toBeFocused()
    await search(p).fill("513100")
    await search(p).press("Enter")
    await expect(p.getByRole("listbox")).toBeFocused()
    await expect(p.locator(".quote-title")).toContainText(A)
    await click(p, "加入自选")
    await expect(button(p, "取消自选")).toBeVisible()
    await click(p, "3个月")
    await audit(p)
    await click(p, "同指数 3")
    await option(p, B).click()
    await expect(p.locator(".watch .sc-interval tbody tr")).toHaveCount(2)
    await expect(p.locator(".watch .sc-interval thead")).toContainText(/配对日 \d{4}-\d{2}-\d{2}/)
    await expect(button(p, "3个月")).toHaveAttribute("aria-pressed", "true")
    const plot = graph(p)
    await plot.focus()
    await plot.press("End")
    await plot.press("Shift+PageDown")
    await expect(p.locator(".m-measure")).toContainText("区间收益")
    await expect(plot).toHaveAttribute("aria-valuetext", /至.*%/)
    await plot.press("Escape")
    await expect(p.locator(".m-measure")).toHaveCount(0)
    await expect(button(p, "结束对比")).toBeVisible()
    await plot.press("Shift+PageDown")
    await plot.press("Enter")
    await expect(button(p, "复原区间")).toBeVisible()
    await expect(p.locator(".sc-chart-foot")).toContainText("11 个共同交易日")
    await plot.dblclick()
    await expect(button(p, "复原区间")).toHaveCount(0)
    const b = (await plot.boundingBox())!
    await p.keyboard.down("Shift")
    await p.mouse.move(b.x + b.width * 0.75, b.y + 55)
    await p.mouse.down()
    await p.mouse.move(b.x + b.width * 0.25, b.y + 60, { steps: 6 })
    await p.mouse.up()
    await p.keyboard.up("Shift")
    await expect(p.locator(".m-measure")).toBeVisible()
    await plot.press("Escape")
    await click(p, "指标")
    await expect(p.getByRole("region", { name: "逐项指标对照" })).toBeVisible()
    await click(p, "结束对比")
    await expect(graph(p)).toBeVisible()
    await field(p, "关注列表").selectOption("watch")
    await expect(p.getByRole("listbox").getByRole("option")).toHaveCount(1)
    await click(p, "切换深色模式")
    await audit(p)
    await click(p, "取消自选")
    await expect(p.getByRole("heading", { name: "还没有自选标的" })).toBeVisible()
    await audit(p)
  })
  test("the comparison and the backtest list stay separate, and a late quote cannot move the investor", async ({
    desk: p,
  }) => {
    await click(p, "筛选表")
    await click(p, "纳指 100")
    await click(p, "加入待回测 " + A)
    await field(p, "对比 " + B).check()
    const tray = p.getByRole("complementary")
    await expect(tray.getByRole("button", { name: "移除 " + B })).toBeVisible()
    await click(p, "待回测 1")
    await expect(tray.getByRole("button", { name: "移除 " + A })).toBeVisible()
    await click(p, "对比 1")
    const requests: unknown[] = []
    await p.route("**/api/screen/prepare", async (route) => {
      requests.push(route.request().postDataJSON())
      await route.fulfill({ json: { issues: [{ symbol: B, reason: "待补齐" }] } })
    })
    const task = {
      id: "test-sync",
      kind: "etf",
      mode: "history",
      failed: 0,
      issues: [],
      phase: "核对 ETF 历史",
    }
    let finished = false
    await p.route("**/api/screen/sync", async (route) => {
      requests.push(route.request().postDataJSON())
      await route.fulfill({ json: { ...task, running: true } })
    })
    await p.route("**/api/screen", async (route) => {
      const response = await route.fetch()
      const info = await response.json()
      const job = { ...task, running: !finished, complete: finished }
      await route.fulfill({ json: { ...info, job } })
    })
    await click(p, "回测 1 只")
    await click(p, "联网核对并继续")
    await expect
      .poll(() => requests)
      .toEqual([{ symbols: [B] }, { kind: "etf", mode: "history", symbols: [B] }])
    await click(p, "账户持仓")
    const completed = p.waitForResponse((r) => r.url().endsWith("/api/screen"))
    finished = true
    await completed
    await expect(p.getByRole("heading", { name: "账户持仓" })).toBeVisible()
    await click(p, "行情与估值")
    await expect(button(p, "回测 1 只")).toBeEnabled()
    expect(requests).toHaveLength(2)
    await expect(tray.getByRole("button", { name: "移除 " + B })).toBeVisible()
  })
  test("compare a filtered universe, restore it with system history, run local ETF studies and reopen a 70/30 portfolio", async ({
    desk: p,
  }) => {
    test.setTimeout(60000)
    await p.setViewportSize({ width: 1280, height: 720 })
    const requests: string[] = []
    p.on("request", (r) => {
      if (r.method() === "POST") requests.push(new URL(r.url()).pathname)
    })
    await click(p, "筛选表")
    await click(p, "纳指 100")
    const rows = p.getByRole("region", { name: "全市场行情表" }).locator("tbody tr")
    await expect(rows).toHaveCount(3)
    await field(p, "对比 " + A).check()
    await field(p, "对比 " + B).check()
    await click(p, "横向对比")
    await expect(p.locator(".watch .sc-interval tbody tr")).toHaveCount(2)
    await click(p, "返回")
    await expect(rows).toHaveCount(3)
    await expect(field(p, "对比 " + A)).toBeChecked()
    await p.goForward()
    await expect(p.locator(".watch .sc-interval tbody tr")).toHaveCount(2)
    await click(p, "指标")
    for (const code of [A, B])
      await p.getByRole("button", { name: new RegExp("^加入待回测 " + code) }).click()
    const tray = p.getByRole("complementary", { name: "待回测标的" })
    await expect(tray).toBeInViewport()
    await click(p, "回测 2 只")
    await expect(runs(p)).toBeVisible()
    await closed(p)
    await expect(p.locator(".lab-editor .pool-row")).toHaveCount(2)
    await expect(button(p, "运行回测")).toBeInViewport()
    await save(p, "双标的月频")
    await p.goBack()
    await expect(tray).toBeVisible()
    await tray.getByRole("button", { name: "移除 " + A }).click()
    await click(p, "回测 1 只")
    await expect(runs(p)).toBeVisible()
    await expect(p.locator(".lab-editor .pool-row")).toHaveCount(1)
    await save(p, "单只持有")
    await click(p, "加入组合")
    const choices = p.getByRole("dialog")
    await expect(choices.locator(".picker-list")).not.toContainText("单只持有")
    await expect(choices.getByText(/加入已有组合/)).toHaveCount(0)
    await choices.getByRole("button", { name: /双标的月频/ }).click()
    await expect(p.locator(".lab-panels:visible")).toContainText("策略贡献")
    const split = p.getByRole("slider", { name: "联动分配" })
    await split.press("ArrowRight")
    await expect(field(p, "单只持有 权重")).toHaveValue("51")
    await expect(field(p, "双标的月频 权重")).toHaveValue("49")
    await field(p, "单只持有 权重").fill("70")
    await expect(field(p, "双标的月频 权重")).toHaveValue("30")
    await expect(button(p, "运行回测")).toBeEnabled()
    await field(p, "双标的月频 权重").fill("30.25")
    await expect(field(p, "单只持有 权重")).toHaveValue("69.75")
    await field(p, "双标的月频 权重").fill("30")
    await click(p, "运行回测")
    await expect(runs(p)).toBeVisible()
    await save(p, "两个规则", true)
    await p.reload()
    await expect(p.locator(".lab-switch:visible")).toContainText("两个规则")
    await expect(field(p, "单只持有 权重")).toHaveValue("70")
    await expect(field(p, "双标的月频 权重")).toHaveValue("30")
    await expect(runs(p)).toBeVisible()
    await click(p, "策略工作台")
    await click(p, "加入组合")
    await choices.locator(".join-options summary").click()
    const copy = choices.locator(".join-options").getByRole("button", { name: /两个规则/ })
    await expect(copy).toContainText("替换同名策略，保留资金比例")
    await copy.click()
    await closed(p)
    await expect(p.locator(".lab-switch:visible")).toContainText("两个规则 · 副本")
    await expect(runs(p)).toBeVisible()
    await expect(field(p, "单只持有 权重")).toHaveValue("70")
    await expect(field(p, "双标的月频 权重")).toHaveValue("30")
    await expect(split).toBeVisible()
    await p.reload()
    await expect(p.locator(".lab-switch:visible")).toContainText("两个规则")
    await expect(p.locator(".lab-switch:visible")).not.toContainText("副本")
    await p.getByRole("button", { name: /合并权重 · 1 只重复/ }).click()
    await expect(choices.getByRole("row").filter({ hasText: B })).toContainText("85.00%")
    await expect(choices.getByRole("row").filter({ hasText: A })).toContainText("15.00%")
    await click(p, "按合并权重另跑月度回测")
    await closed(p)
    await expect(runs(p)).toBeVisible()
    await expect(field(p, B + " 权重")).toHaveValue("85")
    await expect(field(p, A + " 权重")).toHaveValue("15")
    await expect(button(p, "生成调仓草稿")).toBeVisible()
    await click(p, "策略组合")
    await expect(p.locator(".lab-switch:visible")).toContainText("两个规则")
    await expect(field(p, "单只持有 权重")).toHaveValue("70")
    expect(requests.filter((x) => /sync|refresh|ledger|orders|transaction/.test(x))).toEqual([])
    expect(p.url()).not.toContain(A)
  })
  test("closed inspector still supports the keyboard and returning twice restores the original symbol", async ({
    desk: p,
  }) => {
    await openQuote(p, gold)
    await click(p, "筛选表")
    await expect(field(p, "搜索全市场 ETF")).toHaveValue(gold.slice(0, 6))
    await field(p, "搜索全市场 ETF").fill("纳指")
    await click(p, "收起行情预览")
    const viewport = p.getByRole("region", { name: "全市场行情表" })
    const rows = viewport.locator("tbody tr")
    await expect(rows).toHaveCount(3)
    await viewport.focus()
    await viewport.press("ArrowDown")
    const second = rows.nth(1).locator(".sc-name")
    await expect(second).toBeFocused()
    await second.press("Space")
    await expect(rows.nth(1).locator("input")).toBeChecked()
    const symbol = await second.locator("b").innerText()
    await second.press("Enter")
    await expect(p.locator(".quote-title")).toContainText(symbol)
    await p.goBack()
    await expect(second).toBeFocused()
    await p.goBack()
    await expect(search(p)).toHaveValue(gold.slice(0, 6))
    await expect(p.locator(".quote-title")).toContainText(gold)
    await p.goForward()
    await expect(rows).toHaveCount(3)
    await p.goForward()
    await expect(p.locator(".quote-title")).toContainText(symbol)
  })
  test("a saved screener can be opened directly as a reader list, including in another window", async ({
    desk: p,
  }) => {
    const opened = p.waitForEvent("popup")
    await button(p, "行情与估值").click({ modifiers: ["Meta"] })
    const peer = await opened
    await expect(graph(peer)).toBeVisible()
    await click(p, "筛选表")
    await click(p, "纳指 100")
    await click(p, "展开筛选条件")
    await click(p, "更多条件")
    await field(p, "管理费＋托管费≤").fill("0.20")
    await click(p, "筛选方案")
    await field(p, "筛选方案名称").fill("费用观察")
    await click(p, "保存当前")
    await expect(p.getByRole("dialog")).toContainText("费用观察")
    await p.keyboard.press("Escape")
    await click(p, "看盘")
    await field(p, "关注列表").selectOption({ label: "ETF · 费用观察" })
    const list = p.getByRole("listbox").getByRole("option")
    await expect(list).toHaveCount(2)
    await expect(option(p, A)).toHaveCount(0)
    await field(peer, "关注列表").selectOption({ label: "ETF · 费用观察" })
    await expect(peer.getByRole("listbox").getByRole("option")).toHaveCount(2)
    await p.reload()
    await expect(list).toHaveCount(2)
    await expect(field(p, "关注列表")).toHaveValue("etf:费用观察")
    await click(p, "筛选表")
    await expect(p.locator(".sc-table:visible tbody tr")).toHaveCount(2)
    await click(p, "筛选方案")
    await click(p, "删除 费用观察")
    await p.keyboard.press("Escape")
    await click(p, "看盘")
    await expect(field(p, "关注列表")).toHaveValue("etf")
    await expect(list).toHaveCount(5)
    await expect(field(peer, "关注列表")).toHaveValue("etf")
    await peer.close()
  })
  test("a split Mac-sized viewport switches between the report and draft in one click", async ({
    desk: p,
  }) => {
    await openQuote(p, A)
    await click(p, "加入回测")
    await openQuote(p, B)
    await click(p, "加入回测")
    await click(p, "回测 2 只")
    await expect(runs(p)).toBeVisible()
    await p.setViewportSize({ width: 820, height: 650 })
    const edit = button(p, "调参数")
    await expect(edit).toBeInViewport()
    await edit.click()
    const first = field(p, A + " 权重")
    await expect(first).toHaveValue("50")
    await first.fill("60")
    await field(p, B + " 权重").fill("40")
    await click(p, "查看结果")
    await expect(runs(p)).toBeVisible()
    await p.keyboard.press("]")
    await expect(first).toHaveValue("60")
    await click(p, "运行回测")
    await expect(runs(p)).toBeVisible()
    await p.setViewportSize({ width: 1280, height: 780 })
    await expect(first).toHaveValue("60")
    await expect(button(p, "运行回测")).toBeInViewport()
  })
  test("return to a dirty draft without silently replacing its symbols", async ({ desk: p }) => {
    await openQuote(p, A)
    await click(p, "加入回测")
    await click(p, "回测 1 只")
    await expect(runs(p)).toBeVisible()
    await click(p, "行情与估值")
    await openQuote(p, B)
    await click(p, "加入回测")
    await click(p, "回测 2 只")
    const dialog = p.getByRole("dialog", { name: "用所选标的回测" })
    await expect(dialog).toBeVisible()
    await p.keyboard.press("Escape")
    await closed(p)
    await expect(p.locator(".lab-editor .pool-row")).toHaveCount(1)
    await expect(p.locator(".lab-editor")).toContainText(A)
  })
})
test.describe("cross-asset desktop selection", () => {
  test.use({ markets: true, equity: true })
  test("stock plus ETF starts a fresh 100k simulation and only combines rules chosen by the user", async ({
    desk: p,
  }) => {
    await p.setViewportSize({ width: 1140, height: 770 })
    for (const code of [stock, gold]) {
      await openQuote(p, code)
      await click(p, "加入回测")
    }
    const response = p.waitForResponse(
      (r) => r.url().endsWith("/equity/replay") && r.request().method() === "POST",
    )
    await click(p, "回测 2 只")
    const data = await response
    expect(data.ok()).toBe(true)
    const rule = data.request().postDataJSON().study
    expect(Number(rule.capital)).toBe(100000)
    expect(rule.frequency).toBe("monthly")
    expect(rule.fixed.map((v: { symbol: string }) => v.symbol)).toEqual([stock, gold])
    await expect(p.locator("#eq-dash .curve")).toBeVisible()
    await expect(p.locator("#eq-dash .eq-sub")).toContainText("手选标的有事后偏差")
    await click(p, "成交与成本")
    await expect(p.locator("#eq-audit .eq-capacity")).toBeInViewport()
    await expect
      .poll(() =>
        p.locator("#eq-audit .eq-tabs").evaluate((el) => {
          const rect = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(rect.left + 5, rect.top + rect.height / 2))
        }),
      )
      .toBe(true)
    await click(p, "加入组合")
    const dialog = p.getByRole("dialog")
    await expect(dialog).not.toContainText("加入当前组合")
    await dialog.getByRole("button", { name: /^红利低波选股/ }).click()
    await closed(p)
    await field(p, "红利低波选股 资金比例").fill("30.25")
    await expect(field(p, "手选组合 · 2 只 资金比例")).toHaveValue("69.75")
    await field(p, "手选组合 · 2 只 资金比例").fill("50")
    await expect(field(p, "红利低波选股 资金比例")).toHaveValue("50")
    const composed = p.waitForResponse((r) => r.url().endsWith("/equity/compose"))
    await click(p, "运行组合回测")
    const result = await composed
    expect(result.ok()).toBe(true)
    const members = (await result.json()).members
    expect(members).toHaveLength(2)
    expect(members.map((x: { study: { capital: string } }) => Number(x.study.capital))).toEqual([
      50000, 50000,
    ])
    await expect(p.locator("#basket-dash .curve")).toBeVisible()
    await p.keyboard.press("Control+s")
    await expect(field(p, "方案名称")).toBeFocused()
    await field(p, "方案名称").fill("股票和黄金")
    await click(p, "保存到方案库")
    await closed(p)
    await p.reload()
    await expect(p.locator("#basket-dash .eq-current")).toContainText("股票和黄金")
  })
})
