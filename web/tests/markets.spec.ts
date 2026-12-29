import { expect, type Page } from "@playwright/test"
import { readFile } from "node:fs/promises"
import AxeBuilder from "@axe-core/playwright"
import { test, button, click, field, closed } from "./fixture"

test.use({ markets: true })
const rendered = async (p: Page) => expect(p.locator(".m-work .m-plot svg")).toBeVisible()
const audit = async (p: Page) => {
  const result = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()
  expect(result.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
}
const openRow = async (p: Page, symbol: string) => {
  await p.getByRole("button", { name: new RegExp("^查看 .*" + symbol) }).click()
  await expect(p.locator(".m-symbol")).toContainText(symbol)
  await rendered(p)
}
const chart = async (p: Page, name: string) =>
  p.getByRole("group", { name: "图表类型" }).getByRole("button", { name, exact: true }).click()
const table = async (p: Page, name: string) =>
  p.getByRole("group", { name: "表格指标" }).getByRole("button", { name, exact: true }).click()

test("first open uses no network feed, opt-in bootstrap sends only tickers and tolerates failure", async ({
  desk: p,
}) => {
  await expect(p.getByRole("heading", { name: "从行情开始" })).toBeVisible()
  await expect(p.locator(".starter-assets")).toContainText("511010")
  const sent: unknown[] = []
  await p.route("**/api/markets/**", async (route) => {
    const request = route.request()
    if (request.method() !== "POST") return route.continue()
    sent.push(request.postDataJSON())
    return route.fulfill({ json: { updated: [], issues: ["测试 · 公开源不可用"] } })
  })
  await click(p, "市场参考")
  await expect(p.getByRole("dialog")).toContainText("尚无本地数据")
  await p.keyboard.press("Escape")
  expect(sent).toHaveLength(0)
  await p.getByRole("button", { name: /联网查看 4 只行情/ }).click()
  await expect(p.locator(".m-error summary")).toContainText("1 项资料未更新")
  expect(sent).toHaveLength(5)
  const expected = ["513100.SH", "518880.SH", "511010.SH", "512890.SH"]
  expect(sent.slice(0, 4)).toEqual(expect.arrayContaining(expected.map((symbol) => ({ symbol }))))
  expect(sent.at(-1)).toEqual({ symbols: expected })
  await p.locator(".m-error summary").click()
  await expect(p.locator(".m-error")).toContainText("公开源不可用")
  await click(p, "关闭更新反馈")
  await audit(p)
})

test.describe("isolated local ETF workstation", () => {
  test.use({ cache: true })

  test("snapshot and paired premiums use distinct dates, formula and scenario include sources", async ({
    desk: p,
  }) => {
    await rendered(p)
    const pairs = p.locator(".m-pair>div")
    await expect(pairs.nth(0)).toContainText("+10.00%")
    await expect(pairs.nth(1)).toContainText(/\+6\.3[12]%/)
    expect(await pairs.nth(0).locator("span small").textContent()).not.toBe(
      await pairs.nth(1).locator("span small").textContent(),
    )
    await click(p, "计算明细")
    const detail = p.getByRole("dialog")
    await expect(detail).toContainText("保留上一个有效配对日")
    await expect(detail).toContainText("250 个配对日")
    const amount = detail.getByRole("spinbutton")
    await expect(amount).toHaveValue("25000")
    await amount.fill("10000")
    await expect(detail.locator(".m-estimate strong")).toHaveText(/−¥59[34]/)
    await amount.fill("-1")
    await expect(detail).toContainText("请输入有效的正数金额")
    await click(p, "基金公告")
    await expect(detail.getByRole("link", { name: "测试基金溢价风险提示" })).toHaveAttribute(
      "href",
      "https://data.eastmoney.com/notices/detail/513100/AN2026010112345678.html",
    )
    await click(p, "数据来源")
    await expect(detail).toContainText("不复权日线")
    await expect(detail).toContainText("雪球基金")
    await expect(detail.getByRole("link").first()).toHaveAttribute("rel", /noreferrer/)
    await click(p, "关闭资料")
    await expect(button(p, "计算明细")).toBeFocused()
  })

  test("equity reports are grouped by date, intersect identical securities, export and inform the offline agent", async ({
    desk: p,
  }) => {
    await rendered(p)
    const table = p.getByRole("table", { name: "报告期重仓明细" })
    await click(p, "重仓明细")
    await expect(table).toContainText("ABC")
    await expect(p.getByRole("dialog")).toContainText("2025-09-30")
    await p.keyboard.press("Escape")
    await click(p, "同标的比较 · 3 只")
    await click(p, "重仓对照")
    await expect(table.locator("tbody tr")).toHaveCount(4)
    await expect(table.locator("tfoot td").last()).toHaveText("5.40%")
    await click(p, "共同 1")
    await expect(table.locator("tbody tr")).toHaveCount(1)
    await expect(table).toContainText("测试甲")
    const dl = p.waitForEvent("download")
    await click(p, "导出全部重仓 CSV")
    const file = await dl
    const csv = await readFile(await file.path(), "utf8")
    expect(csv.split(/\r?\n/)).toHaveLength(7)
    expect(csv).toContain("ccmx_513300.html")
    await file.delete()
    await audit(p)
    await click(p, "助理复核重仓")
    await expect(p.locator(".interpretations")).toContainText("共有 1 只", { timeout: 10000 })
    await expect(p.locator(".interpretations")).toContainText("5.40%")
    await expect(p.locator(".report")).toContainText("0 批公开查询")
  })

  test("numeric filters keep missing facts out, respect units and do not replace comparison", async ({
    desk: p,
  }) => {
    await rendered(p)
    const rows = p.locator(".m-table tbody tr")
    await field(p, "选择对比 511010.SH").check()
    await click(p, "条件筛选")
    await field(p, "PE 分位上限 (%)").fill("60.01")
    await expect(rows).toHaveCount(3)
    await field(p, "管理费＋托管费上限 (%)").fill("0.65")
    await expect(rows).toHaveCount(2)
    await field(p, "成交额下限 (万元)").fill("1000")
    await expect(rows).toHaveCount(0)
    await field(p, "成交额下限 (万元)").fill("1")
    await field(p, "基金规模下限 (亿元)").fill("25")
    await field(p, "同日折溢价上限 (%)").fill("8")
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText("513100")
    await expect(p.locator(".m-selection")).toContainText("511010")
    await click(p, "收起")
    await expect(p.locator(".m-filter-stats")).toContainText("8%")
    await click(p, "条件筛选 · 已设 5 项")
    await field(p, "PE 分位上限 (%)").fill("120")
    await expect(rows).toHaveCount(0)
    await expect(button(p, "导出当前表格 CSV")).toBeDisabled()
    await expect(p.locator(".m-filter-stats")).toContainText("0 到 100")
    await click(p, "清除条件")
    await expect(rows).toHaveCount(9)
    await field(p, "同日折溢价上限 (%)").fill("-1")
    await expect(rows).toHaveCount(0)
    await click(p, "显示全部")
    await expect(rows).toHaveCount(9)
  })

  test("parity scenario compares only synchronous close and NAV, amount stays local", async ({ desk: p }) => {
    await rendered(p)
    const calls: string[] = []
    p.on("request", (r) => {
      if (r.method() === "POST") calls.push(r.url())
    })
    await click(p, "同标的比较 · 3 只")
    await click(p, "折溢价归零")
    const row = p.locator("button.m-parity").filter({ hasText: "513100" })
    await expect(row).toContainText(/−¥1,48/)
    const input = field(p, "每只市值（元）")
    await expect(input).toHaveValue("25000")
    await input.fill("10000")
    await expect(row).toContainText(/−¥59[34]/)
    await expect(p.locator(".m-peer")).toContainText("最近共同配对日")
    await audit(p)
    await input.fill("-5")
    await expect(row).toHaveCount(0)
    await expect(input).toHaveAttribute("aria-invalid", "true")
    await click(p, "价差与费用")
    await expect(p.locator(".m-spread")).toContainText("个百分点")
    expect(calls).toEqual([])
  })

  test("cash distributions distinguish observed payouts, future ex dates and index yield", async ({
    desk: p,
  }) => {
    await rendered(p)
    await click(p, "同标的比较 · 3 只")
    await click(p, "近 12 月分红")
    const row = p.locator("button.m-peer-row").filter({ hasText: "513300" })
    await expect(row).toContainText("0.0120")
    await expect(p.locator("button.m-peer-row").filter({ hasText: "513100" })).toContainText("0.00%")
    await row.click()
    await expect(p.locator(".m-insight")).toContainText("1.23%")
    await click(p, "分红记录")
    const d = p.getByRole("dialog")
    await expect(d).toContainText("1 次 · 每份 0.0120 元")
    await expect(d).toContainText("未纳入上方统计")
    const t = d.getByRole("table", { name: "基金分红明细" })
    await expect(t.getByRole("row")).toHaveCount(3)
    await expect(t.getByRole("row").filter({ hasText: "未计入" })).toContainText("0.0200")
    await expect(d.getByRole("link").last()).toHaveAttribute("href", /fhsp_513300\.html/)
    await audit(p)
    await p.keyboard.press("Escape")
    await closed(p)
  })

  test("choose exact trading dates and export chart values with evidence and stable legends", async ({
    desk: p,
  }) => {
    await rendered(p)
    await expect(p.locator(".m-choose-date")).toHaveText(/20\d{2}-\d{2}-\d{2}/)
    await click(p, "同标的比较 · 3 只")
    await rendered(p)
    await p.getByRole("button", { name: /^自选图表区间/ }).click()
    const start = field(p, "开始日期"),
      end = field(p, "结束日期")
    const last = await end.inputValue()
    await start.fill(last)
    await expect(button(p, "应用区间")).toBeDisabled()
    const dt = new Date(last + "T00:00:00Z")
    dt.setUTCDate(dt.getUTCDate() - 7)
    const first = dt.toISOString().slice(0, 10)
    await start.fill(first)
    await expect(p.getByRole("dialog")).toContainText("6 个共同交易日")
    await click(p, "应用区间")
    await expect(p.locator(".m-choose-date")).toHaveText(first + " — " + last)
    await p.setViewportSize({ width: 390, height: 850 })
    const graph = p.getByRole("slider")
    await graph.scrollIntoViewIfNeeded()
    const box = (await graph.boundingBox())!
    await p.mouse.move(box.x + box.width * 0.65, box.y + 68)
    await expect(p.locator(".m-tooltip")).toBeVisible()
    expect((await graph.boundingBox())!.y).toBeCloseTo(box.y)
    const exportRows = async () => {
      const dl = p.waitForEvent("download")
      await click(p, "导出当前图表 CSV")
      const file = await dl
      const csv = await readFile(await file.path(), "utf8")
      await file.delete()
      return csv
        .trim()
        .split(/\r?\n/)
        .map((s) => s.slice(1, -1).split('","'))
    }
    const [cols, ...all] = await exportRows()
    expect(all).toHaveLength(18)
    expect(all[0][0]).toBe(first)
    expect(all[17][0]).toBe(last)
    expect(new Set(all.map((r) => r[1])).size).toBe(3)
    expect(all.slice(0, 3).every((r) => r[cols.indexOf("累计收益 (%)")] === "0")).toBeTruthy()
    expect(all.at(-1)![cols.indexOf("单位净值 (元)")]).toBe("")
    expect(all[0][cols.indexOf("日线来源")]).toContain("sina")
    expect(all[0][cols.indexOf("回测数据指纹")]).toMatch(/^[a-f0-9]{64}$/)
    await click(p, "退出对比")
    await chart(p, "日 K")
    await rendered(p)
    expect((await exportRows())[0]).toContain("MA20 (元)")
    await chart(p, "指数估值")
    await click(p, "PB")
    expect((await exportRows())[0]).toContain("市净率 PB · MRQ (倍)")
  })

  test("trend candlesticks, valuation switches, keyboard, drag zoom and full chart", async ({ desk: p }) => {
    await rendered(p)
    const graph = p.getByRole("slider")
    await graph.press("Home")
    await expect(graph).toHaveAttribute("aria-valuenow", "0")
    await graph.press("ArrowRight")
    await expect(graph).toHaveAttribute("aria-valuenow", "1")
    await expect(p.locator(".m-tooltip")).toContainText("成交量")
    await graph.press("Escape")
    await expect(p.locator(".m-tooltip")).toHaveCount(0)
    await chart(p, "日 K")
    await expect(p.locator(".m-legend")).toContainText("MA20")
    await graph.press("End")
    await expect(p.locator(".m-tooltip")).toContainText("最高")
    await chart(p, "折溢价")
    await expect(p.locator(".m-legend")).toContainText("日中位")
    await chart(p, "指数估值")
    await click(p, "PB")
    await expect(p.locator(".m-legend")).toContainText("市净率 PB")
    await click(p, "图表 · 1年")
    const box = (await graph.boundingBox())!
    const before = Number(await graph.getAttribute("aria-valuemax"))
    await p.mouse.move(box.x + box.width * 0.4, box.y + 70)
    await p.mouse.down()
    await p.mouse.move(box.x + box.width * 0.7, box.y + 70, { steps: 4 })
    await p.mouse.up()
    await expect(button(p, "取消区间放大")).toBeVisible()
    expect(Number(await graph.getAttribute("aria-valuemax"))).toBeLessThan(before)
    await click(p, "取消区间放大")
    await expect(graph).toHaveAttribute("aria-valuemax", String(before))
    await click(p, "放大图表")
    await expect(p.getByRole("dialog").getByRole("slider")).toBeVisible()
    await p.keyboard.press("Escape")
    await closed(p)
  })

  test("watchlist survives a reload, table sort cycles, filter and CSV respect scope", async ({
    desk: p,
  }) => {
    await rendered(p)
    await click(p, "加入自选 513100.SH")
    await expect(button(p, "从自选移除 513100.SH")).toBeVisible()
    const source = p.waitForResponse("**/api/markets/513100.SH")
    await p.reload()
    await rendered(p)
    const { bars } = await (await source).json()
    const scope = field(p, "列表范围")
    const rows = p.locator(".m-table tbody tr")
    await scope.selectOption("自选")
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText("513100")
    await scope.selectOption("持仓")
    await expect(rows).toHaveCount(0)
    await scope.selectOption("全部")
    await field(p, "筛选本地标的").fill("ndx")
    await expect(rows).toHaveCount(3)
    await table(p, "费率规模")
    for (const state of ["descending", "ascending", "none"]) {
      await click(p, "按管理+托管排序")
      await expect(p.getByRole("columnheader", { name: "按管理+托管排序" })).toHaveAttribute(
        "aria-sort",
        state,
      )
      await expect(rows.first()).toContainText(state === "descending" ? "159941" : "513100")
    }
    await table(p, "指数估值")
    await expect(p.locator(".m-table")).toContainText("60.0%")
    await table(p, "收益风险")
    await expect(p.locator(".m-table")).toContainText("年化波动")
    const dl = p.waitForEvent("download")
    await click(p, "导出当前表格 CSV")
    const file = await dl
    const csv = await readFile(await file.path(), "utf8")
    expect(csv.split(/\r?\n/)).toHaveLength(4)
    expect(csv).toContain("同日配对日")
    const [cols, first] = csv
      .trim()
      .split(/\r?\n/)
      .map((s) => s.slice(1, -1).split('","'))
    expect(new Set(cols).size).toBe(cols.length)
    const actual = Number(first[cols.indexOf("近30日总收益 (%)")])
    expect(actual).toBeCloseTo((bars.at(-1).total / bars.at(-31).total - 1) * 100, 5)
    expect(csv).toContain("159941.SZ")
    expect(csv).not.toContain("510300.SH")
    await file.delete()
    await click(p, "从自选移除 513100.SH")
    await scope.selectOption("自选")
    await expect(rows).toHaveCount(0)
  })

  test("compare same index, offline assistant review and reproducible backtest", async ({ desk: p }) => {
    await rendered(p)
    await click(p, "同标的比较 · 3 只")
    await rendered(p)
    await expect(p.locator(".m-spread")).toContainText("折溢价极差")
    await expect(p.locator(".m-peer-row:not(.m-peer-head)")).toHaveCount(3)
    await click(p, "区间统计")
    const d = p.getByRole("dialog")
    await expect(d.getByRole("table", { name: "共同区间表现" }).locator("tbody tr")).toHaveCount(3)
    await expect(
      d.getByRole("table", { name: "皮尔逊相关系数" }).locator("tbody tr").first().locator("td").first(),
    ).toHaveText("1.00")
    await expect(d).toContainText("各自连续")
    await audit(p)
    await p.keyboard.press("Escape")
    await click(p, "区间回撤")
    await expect(p.locator(".m-plot-foot")).toContainText("此前最高")
    await p.locator(".m-chart-select").getByRole("button", { name: "折溢价" }).click()
    await expect(p.locator(".m-plot-foot")).toContainText("空缺不填补")
    await click(p, "助理复核")
    await expect(p.locator(".report")).toContainText("同标的差异", { timeout: 9500 })
    await expect(p.locator(".report")).toContainText("0 批公开查询")
    await click(p, "比较收益与回撤")
    await expect(p.locator(".interpretations")).toContainText("区间收益与风险", { timeout: 10000 })
    await expect(p.locator(".interpretations")).toContainText("测试ETF159941")
    await click(p, "查看行情")
    await expect(p.locator(".m-peer")).toBeVisible()
    await click(p, "用所选回测")
    await expect(p.getByRole("dialog")).toContainText("月度等权")
    await expect(p.getByRole("dialog")).toContainText("159941.SZ")
    await click(p, "打开为草稿")
    await expect(p.locator(".curve")).toBeVisible()
    await expect(button(p, "运行回测")).toBeEnabled()
  })

  test.describe("an existing multi-account book", () => {
    test.use({ legacyBook: true })
    test("existing strategy draft and tracking stay isolated when moving between charts and the plan", async ({
      desk: p,
    }) => {
      await rendered(p)
      await click(p, "策略工作台")
      await expect(p.locator(".curve")).toBeVisible()
      await field(p, "518880.SH 权重").fill("19")
      await click(p, "比较 4 只标的行情")
      await expect(p.locator(".m-peer-row:not(.m-peer-head)")).toHaveCount(4)
      await expect(p.locator(".m-peer")).toContainText("511010")
      await click(p, "用所选回测")
      await expect(p.getByRole("dialog")).toContainText("尚未保存的修改")
      await click(p, "取消")
      await expect(field(p, "518880.SH 权重")).toHaveValue("19")
      await click(p, "查看行情 518880.SH")
      await expect(p.locator(".m-symbol")).toContainText("518880")
      await click(p, "账户持仓")
      await click(p, "标的与报价")
      await expect(p.getByText("报价跟踪 / 名称")).toBeVisible()
      await click(p, "月度调仓")
      await p.locator(".targets").getByRole("button", { name: "查看详情" }).first().click()
      await click(p, "查看上金所参考价")
      await expect(p.getByRole("dialog")).toContainText("上海黄金交易所")
    })

    test("plan view compares only eligible cached holdings, discloses gaps and makes no feed requests", async ({
      desk: p,
    }) => {
      await rendered(p)
      await click(p, "月度调仓")
      await click(p, "配置计划")
      await field(p, "纳斯达克 ETF 代码").fill("513100")
      await field(p, "美债 ETF 代码").fill("599992")
      await field(p, "红利低波 ETF 代码").fill("512890")
      await click(p, "保存计划")
      await closed(p)
      const writes: string[] = []
      p.on("request", (r) => {
        if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
      })
      const check = p.locator(".m-plan-prices")
      await expect(check).toContainText("1 只涉及交易公告")
      await expect(check).toContainText("599992.SH")
      await expect(check).toContainText("本机暂无已核实资料")
      await expect(check).toContainText("+10.00%")
      await expect(check).not.toContainText("511010")
      await expect(check.getByRole("link").first()).toHaveAttribute("href", /AN2026010112345678/)
      await click(p, "查看折溢价")
      await expect(field(p, "列表范围")).toHaveValue("计划")
      await expect(p.locator(".m-tracked")).toContainText("2 / 3 只沪深 ETF")
      await expect(p.locator(".m-tracked")).toContainText("599992.SH")
      await expect(p.locator(".m-peer-row:not(.m-peer-head)")).toHaveCount(2)
      await expect(p.locator(".m-table tbody")).not.toContainText("511010")
      await expect(p.locator(".m-table tbody")).not.toContainText("518880")
      await field(p, "列表范围").selectOption("持仓")
      await expect(p.locator(".m-work")).toHaveCount(0)
      await expect(p.locator(".m-tracked")).toContainText("0 / 0")
      await click(p, "查看全部")
      await rendered(p)
      await click(p, "月度调仓")
      await expect(p.locator(".targets")).toContainText("599992.SH")
      expect(writes).toEqual([])
    })
  })

  test("market references support term, time series, source dates and non-equity instruments", async ({
    desk: p,
  }) => {
    await rendered(p)
    await click(p, "市场参考")
    const d = p.getByRole("dialog")
    await expect(d.getByRole("table")).toContainText("3 个月")
    await expect(d.getByRole("link", { name: "美国财政部" })).toHaveAttribute(
      "href",
      /^https:\/\/home\.treasury\.gov/,
    )
    await d.getByRole("slider", { name: "逐项查看期限" }).press("Home")
    await expect(d.locator(".m-tooltip")).toContainText("3 个月")
    await click(p, "历史走势")
    await expect(d.locator(".m-legend")).toContainText("10 年")
    await click(p, "1 年")
    await expect(d.locator(".m-legend span").first()).toContainText("1 年")
    await d.getByRole("button", { name: /美元兑人民币/ }).click()
    await expect(d).toContainText("交叉换算")
    await expect(d.getByRole("table")).toHaveCount(0)
    await p.keyboard.press("Escape")
    await openRow(p, "518880.SH")
    await chart(p, "现货黄金")
    await expect(d).toContainText("上海黄金交易所")
    await p.keyboard.press("Escape")
    await openRow(p, "511010.SH")
    await chart(p, "国债利率")
    await expect(d).toContainText("中债国债收益率曲线")
    await expect(d.getByRole("table")).toContainText("3 年")
    await audit(p)
  })

  test("alert schedules require explicit consent, can be paused and removed in isolated ledger", async ({
    desk: p,
  }) => {
    await rendered(p)
    await click(p, "设置折溢价提醒")
    const d = p.getByRole("dialog")
    await d.getByRole("combobox").selectOption("below")
    await d.getByRole("spinbutton").fill("-0.50")
    await d.locator('input[type="time"]').fill("06:46")
    await click(p, "保存提醒")
    await expect(d).toBeVisible()
    await d.getByRole("checkbox").check()
    await click(p, "保存提醒")
    await closed(p)
    await click(p, "投资研究")
    const task = p.locator(".task-row").filter({ hasText: "参考折溢价" })
    await expect(task).toContainText("≤ -0.50%")
    await task.getByRole("button", { name: "暂停任务" }).click()
    await expect(task).toContainText("已暂停")
    await task.getByRole("button", { name: "移除任务" }).click()
    await task.getByRole("button", { name: "确认移除" }).click()
    await expect(task).toHaveCount(0)
  })

  test("keyboard picker and independent theme and rise choices survive narrow screens and reloads", async ({
    desk: p,
  }) => {
    await rendered(p)
    await expect(p.locator("html")).toHaveAttribute("data-theme", "light")
    await audit(p)
    await p.keyboard.press("Control+k")
    await field(p, "ETF 代码或简称").fill("510500")
    await p.locator("dialog .picker-list button").first().click()
    await expect(p.locator(".m-symbol")).toContainText("510500")
    await click(p, "切换深色模式")
    await click(p, "设置与备份")
    await p.getByRole("dialog").getByLabel("涨跌配色").selectOption("green")
    await p.keyboard.press("Escape")
    await p.reload()
    await rendered(p)
    await expect(p.locator("html")).toHaveAttribute("data-theme", "dark")
    await expect(p.locator("html")).toHaveAttribute("data-rise", "green")
    await expect(p.locator(".m-symbol")).toContainText("510500")
    for (const width of [1366, 1024, 942, 820, 721, 390, 320]) {
      await p.setViewportSize({ width, height: 812 })
      await expect
        .poll(() => p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
        .toBe(0)
      await expect
        .poll(() =>
          p.evaluate(() =>
            [...document.querySelectorAll(".rail,.m-nav,.m-chart,.m-work,.m-insight")].every(
              (el) => el.scrollWidth <= el.clientWidth + 1,
            ),
          ),
        )
        .toBeTruthy()
      await expect(button(p, "更新快照")).toBeInViewport()
    }
    await audit(p)
  })
})
