import { expect, type Page } from "@playwright/test"
import { readFile } from "node:fs/promises"
import AxeBuilder from "@axe-core/playwright"
import { test, click, field, button, closed } from "./fixture"
import type { Result, Source, Study } from "../src/lab/model"

test.use({ monthly: false, cache: true, legacyBook: true })
const curve = async (p: Page) => {
  await expect(p.locator(".curve")).toBeVisible()
  await expect(button(p, "运行回测")).toBeEnabled()
}
const choose = async (p: Page, text: string) => {
  await p.locator("dialog button").filter({ hasText: text }).last().click()
}
async function save(p: Page, name: string, combo = false) {
  await click(p, combo ? "保存组合" : "保存策略")
  await field(p, combo ? "组合名称" : "策略名称").fill(name)
  await click(p, "确认保存")
  await closed(p)
}

test("offline curve, drill-down, comparison, costs, keyboard, csv and study JSON", async ({ desk: p }) => {
  await curve(p)
  await p.locator(".opening summary").click()
  await expect(p.locator(".opening")).toContainText("一手金额")
  await expect(p.locator(".opening tbody tr")).toHaveCount(4)
  await p.locator(".opening summary").click()
  const line = p.getByRole("slider")
  await line.focus()
  await line.press("Home")
  await expect(p.locator(".cross-info")).toContainText("策略收益")
  const earlier = await line.getAttribute("aria-valuetext")
  await line.press("ArrowRight")
  expect(await line.getAttribute("aria-valuetext")).not.toEqual(earlier)
  await click(p, "回撤")
  await expect(line).toHaveAccessibleName(/逐日回撤/)
  await click(p, "对比策略")
  await choose(p, "买入持有")
  await expect(p.locator(".key-compare")).toBeVisible()
  await expect(p.locator(".lab-panels .lab-table")).toContainText("买入持有")
  await click(p, "取消对比")
  await click(p, "交易明细")
  const download = p.waitForEvent("download")
  await p.getByRole("button", { name: /导出 \d+ 笔/ }).click()
  const payload = await readFile(await (await download).path(), "utf8")
  expect(payload).toContain('"成交额",')
  await click(p, "模拟持仓")
  await expect(p.locator(".lab-panels .lab-table")).toContainText("现金")
  await click(p, "数据口径")
  await expect(p.locator(".methods")).toContainText("拆分")
  await p.getByRole("button", { name: /交易成本/ }).click()
  await field(p, "滑点 (bp)").fill("8")
  await click(p, "近1年")
  await field(p, "初始资金（元）").fill("75000")
  await expect(p.locator(".lab-output")).toContainText("参数或行情已变更")
  await expect(button(p, "生成调仓草稿")).toBeDisabled()
  await click(p, "运行回测")
  await curve(p)
  const output = p.waitForEvent("download")
  await click(p, "下载完整回测结果 JSON")
  const study = JSON.parse(await readFile(await (await output).path(), "utf8"))
  expect(study.study.slippage_bps).toEqual("8")
  expect(study.result.sessions).toBeLessThan(270)
  expect(Number(study.result.stats.initial)).toBe(75000)
  expect(study.result.sources.length).toBe(5)
})

test("save single, edit universe and rule, compose, edit independently, remove single and reopen", async ({
  desk: p,
}) => {
  await curve(p)
  await click(p, "新建策略")
  await choose(p, "均线择时")
  await curve(p)
  await field(p, "观察期（交易日）").fill("40")
  await click(p, "添加标的")
  await field(p, "ETF 代码或简称").fill("518880")
  await choose(p, "518880")
  await expect(field(p, "518880.SH 权重")).toHaveValue("25")
  await field(p, "518880.SH 权重").fill("10")
  await expect(button(p, "运行回测")).toBeDisabled()
  await click(p, "等权分配")
  await click(p, "运行回测")
  await curve(p)
  await save(p, "四只均线")
  await click(p, "加入组合")
  await choose(p, "动量轮动")
  await curve(p)
  await expect(p.locator(".lab-panels .lab-table")).toContainText("四只均线")
  await field(p, "四只均线 权重").fill("60")
  await field(p, "动量轮动 权重").fill("40")
  await p.locator(".pool-name").filter({ hasText: "四只均线" }).click()
  await field(p, "观察期（交易日）").fill("80")
  await click(p, "应用修改")
  await click(p, "运行回测")
  await curve(p)
  await save(p, "双策略 60 / 40", true)
  await click(p, "策略工作台")
  await expect(field(p, "观察期（交易日）")).toHaveValue("40")
  await click(p, "保存策略")
  await click(p, "删除")
  await click(p, "确认删除")
  await closed(p)
  await p.reload()
  await click(p, "策略组合")
  await curve(p)
  await expect(p.locator(".lab-switch")).toContainText("双策略 60 / 40")
  await expect(p.locator(".lab-panels .lab-table")).toContainText("四只均线")
  await expect(field(p, "四只均线 权重")).toHaveValue("60")
  await p.locator(".pool-name").filter({ hasText: "四只均线" }).click()
  await expect(field(p, "观察期（交易日）")).toHaveValue("80")
})

test("new portfolio selects its constituents and keeps edits while navigating", async ({ desk: p }) => {
  await click(p, "策略组合")
  await curve(p)
  await click(p, "新建组合")
  await expect(button(p, "创建等权组合")).toBeDisabled()
  for (const name of ["阈值再平衡", "买入持有", "均线择时"]) {
    await p.getByRole("checkbox", { name: new RegExp(name) }).check()
  }
  await click(p, "创建等权组合")
  await curve(p)
  await expect(field(p, "阈值再平衡 权重")).toHaveValue("33.34")
  await expect(p.locator(".lab-panels .lab-table tbody tr")).toHaveCount(3)
  await click(p, "移除子策略 买入持有")
  await click(p, "等权分配")
  await click(p, "投资研究")
  await p.goBack()
  await expect(field(p, "均线择时 权重")).toHaveValue("50")
  await click(p, "添加策略")
  await choose(p, "只买不卖")
  await click(p, "运行回测")
  await curve(p)
  await expect(p.locator(".lab-panels .lab-table")).toContainText("只买不卖")
  await p.locator(".lab-switch").click()
  await click(p, "核心与轮动 · 内置示例")
  await expect(p.getByRole("dialog")).toContainText("放弃当前未保存")
  await click(p, "确认")
  await curve(p)
})

test("research is private and creates only a reviewed, paused monthly draft", async ({ desk: p }) => {
  await curve(p)
  await click(p, "导入调仓方案")
  await choose(p, "四类资产等权")
  await expect(p.getByRole("dialog")).toContainText("不会自动替换品种")
  await click(p, "关闭")
  await click(p, "生成调仓草稿")
  await expect(field(p, "人民币国债 ETF 代码")).toHaveValue("511010.SH")
  await expect(p.getByRole("checkbox", { name: /信达证券/ })).not.toBeChecked()
  await p.getByRole("checkbox", { name: /信达证券/ }).check()
  await click(p, "保存为新计划")
  await closed(p)
  await expect(p.locator(".strategy-head")).toContainText("已暂停")
  await expect(p.locator(".targets")).toContainText("511010.SH")
  await click(p, "账户持仓")
  await expect(p.locator(".orders")).toHaveCount(0)
  await click(p, "策略工作台")
  await click(p, "导入调仓方案")
  await choose(p, "四资产等权")
  await closed(p)
  await curve(p)
  await expect(field(p, "511010.SH 权重")).toHaveValue("25")
})

test("offline study review includes interval and cost checks, user can retain evidence", async ({
  desk: p,
}) => {
  await curve(p)
  await click(p, "助理复核")
  await expect(p.locator(".sources")).toContainText("滑点各增加 5 bp", { timeout: 9500 })
  await expect(p.locator(".report")).toContainText("前后两段")
  await expect(p.locator(".report")).toContainText("同标的买入持有对照")
  await expect(p.locator(".report")).toContainText("首次建仓后现金")
  await expect(p.locator(".report")).toContainText("0 批公开查询")
  await field(p, "追问").fill("对佣金敏感吗")
  await click(p, "追问")
  await expect(p.locator(".interpretations section").first()).toContainText("成本变化")
  await click(p, "打开回测参数")
  await expect(p.getByRole("dialog")).toContainText("行情指纹与报告一致")
  await click(p, "打开为草稿")
  await curve(p)
  await expect(p.locator(".lab-switch")).toContainText("草稿")
  await click(p, "写入记录")
  await expect(p.locator("dialog textarea")).toHaveValue(/历史回测/)
  await click(p, "保存记录")
  await closed(p)
  await click(p, "投资记录")
  await expect(p.locator(".note")).toContainText("历史回测")
})

test("actual results layouts and keyboard labels across mobile and desktop", async ({ desk: p }) => {
  test.setTimeout(55000)
  for (const name of ["策略工作台", "策略组合"]) {
    await click(p, name)
    await curve(p)
    for (const w of [320, 375, 390, 540, 768, 960, 1024, 1141, 1366, 1440]) {
      await p.setViewportSize({ width: w, height: 900 })
      await p.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      expect
        .soft(await p.evaluate(() => document.documentElement.scrollWidth), name + " " + w)
        .toBeLessThanOrEqual(w)
      if ([390, 1366].includes(w)) {
        const result = await new AxeBuilder({ page: p })
          .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
          .analyze()
        expect
          .soft(
            result.violations.map((x) => [x.id, x.nodes.slice(0, 3).map((n) => n.target)]),
            name + " " + w,
          )
          .toEqual([])
      }
    }
  }
})

test.describe("first run", () => {
  test.use({ cache: false })
  test("without real local prices there is no invented performance or automatic download", async ({
    desk: p,
  }) => {
    await expect(p.locator(".starter")).toBeVisible()
    await expect(p.locator(".curve")).toHaveCount(0)
    const requested = new Set<string>()
    await p.route("**/api/lab/history", (r) => {
      const body = r.request().postDataJSON()
      expect(Object.keys(body)).toEqual(["symbol"])
      requested.add(body.symbol)
      return r.fulfill({ status: 422, json: { error: "数据源暂不可用" } })
    })
    await click(p, "获取公开行情并回测")
    await expect(p.locator(".lab-primary")).toContainText("数据源暂不可用")
    expect(requested.size).toBe(5)
    await expect(p.locator('.starter-pool [data-state="未成功"]')).toHaveCount(5)
    await expect(p.locator(".curve")).toHaveCount(0)
  })
})

test("after a conflicting distribution, retry only the missing fund before showing any return", async ({
  desk: p,
}) => {
  await curve(p)
  const requested: string[] = []
  let sources: Source[] = []
  await p.route("**/api/lab", async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    sources = body.series
    await route.fulfill({ response, json: { ...body, series: [] } })
  })
  await p.route("**/api/lab/history", async (route) => {
    const { symbol } = route.request().postDataJSON()
    const fail = symbol === "511010.SH" && !requested.includes(symbol)
    requested.push(symbol)
    if (fail) return route.fulfill({ status: 422, json: { error: "分红与单位净值不符" } })
    const json = sources.find((s) => s.symbol === symbol)
    expect(json).toBeDefined()
    await route.fulfill({ json })
  })
  await p.reload()
  await click(p, "获取公开行情并回测")
  await expect(p.locator(".lab-primary")).toContainText("分红与单位净值不符")
  await expect(p.locator(".starter-pool [data-state]")).toHaveCount(1)
  await expect(p.locator(".curve")).toHaveCount(0)
  const count = requested.length
  expect(count).toBe(5)
  await click(p, "重试 1 只并回测")
  await curve(p)
  expect(requested.slice(count)).toEqual(["511010.SH"])
})

test("open a month, compare the same allocation, and inspect the decisions of saved strategies", async ({
  desk: p,
}) => {
  await curve(p)
  await expect(p.locator(".lab-switch")).toContainText("示例")
  await click(p, "对比策略")
  await click(p, "同权重买入持有")
  await expect(p.locator(".key-compare")).toBeVisible()
  await expect(p.locator(".lab-panels .lab-table")).toContainText("同权重买入持有")
  await click(p, "取消对比")
  await p.getByRole("combobox", { name: "交易规则" }).selectOption("momentum")
  await field(p, "观察期（交易日）").clear()
  await expect(button(p, "运行回测")).toBeDisabled()
  await p.getByRole("combobox", { name: "交易规则" }).selectOption("hold")
  await expect(button(p, "运行回测")).toBeEnabled()
  await p.getByRole("combobox", { name: "交易规则" }).selectOption("momentum")
  await expect(p.locator(".lab-switch")).toContainText("动量轮动")
  await click(p, "运行回测")
  await curve(p)
  await save(p, "月初动量")
  await p.locator(".heat button").last().click()
  const info = p.getByRole("dialog")
  await expect(info).toContainText("月初动量")
  await expect(info).toContainText("观察期涨幅")
  await expect(info).toContainText("信号截至")
  await click(p, "关闭")
  await click(p, "策略组合")
  await curve(p)
  await p.locator(".dependencies summary").click()
  await expect(p.locator(".correlation")).toHaveCount(1)
  await expect(p.locator(".correlation b")).toHaveText(/^-?\d\.\d{2}$/)
  await click(p, "月度收益")
  await p.setViewportSize({ width: 375, height: 800 })
  await p.locator(".heat button").last().click()
  await expect(info).toContainText("四资产等权")
  await expect(info).toContainText("动量轮动")
  expect(await info.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
  const checks = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()
  expect(checks.violations.map((v) => [v.id, v.nodes[0].target])).toEqual([])
  await p.keyboard.press("Escape")
  await closed(p)
})

test("unavailable dates keep the selected window until an explicit warmup-aware retry", async ({
  desk: p,
}) => {
  await curve(p)
  await p.getByRole("combobox", { name: "交易规则" }).selectOption("ma")
  await field(p, "观察期（交易日）").fill("240")
  await field(p, "回测开始日").fill("2010-01-01")
  await click(p, "运行回测")
  const adjust = p.getByRole("button", { name: /按可用区间回测/ })
  await expect(adjust).toBeVisible()
  await expect(field(p, "回测开始日")).toHaveValue("2010-01-01")
  await expect(button(p, "助理复核")).toBeDisabled()
  const expected = (await adjust.innerText()).match(/\d{4}-\d\d-\d\d/g)!
  await adjust.click()
  await curve(p)
  await expect(field(p, "回测开始日")).toHaveValue(expected[0])
  await expect(field(p, "回测结束日")).toHaveValue(expected[1])
  await expect(adjust).toHaveCount(0)
  await expect(button(p, "助理复核")).toBeEnabled()
})

test("another tab may update a saved strategy without losing the current draft", async ({ desk: p }) => {
  await curve(p)
  await save(p, "双页策略")
  const second = p.waitForEvent("popup")
  await p.evaluate(() => {
    window.open(location.href, "_blank")
  })
  const other = await second
  await curve(other)
  await field(p, "初始资金（元）").fill("90000")
  await field(other, "初始资金（元）").fill("81000")
  await click(other, "保存策略")
  await click(other, "保存修改")
  await closed(other)
  await p.bringToFront()
  await p.evaluate(() => window.dispatchEvent(new Event("focus")))
  await expect(p.locator(".lab")).toContainText("其他页面已修改")
  await expect(field(p, "初始资金（元）")).toHaveValue("90000")
  await click(p, "保存策略")
  await expect(button(p, "保存修改")).toBeDisabled()
  await field(p, "策略名称").fill("本地副本")
  await click(p, "另存为")
  await closed(p)
  await p.locator(".lab-switch").click()
  await choose(p, "双页策略")
  await curve(p)
  await expect(field(p, "初始资金（元）")).toHaveValue("81000")
  await other.close()
})

test("same ETF basket reruns every rule at the selected cost and frequency, without a quote request", async ({
  desk: p,
}) => {
  await curve(p)
  await p.getByRole("combobox", { name: "检查频率" }).selectOption("quarterly")
  await field(p, "513100.SH 权重").fill("20")
  await field(p, "518880.SH 权重").fill("30")
  await field(p, "初始资金（元）").fill("82345")
  await p.getByRole("button", { name: /交易成本/ }).click()
  await field(p, "滑点 (bp)").fill("5")
  await click(p, "运行回测")
  await curve(p)
  const sent: Study[] = []
  p.on("request", (r) => {
    if (r.url().endsWith("/api/lab/backtest")) sent.push(r.postDataJSON())
    if (r.url().endsWith("/api/lab/history"))
      throw new Error("Unexpected quote request in offline comparison")
  })
  await click(p, "对比策略")
  await click(p, "对比六种规则")
  const grid = p.locator(".comparison-grid")
  await expect(grid).toHaveAttribute("aria-busy", "false")
  await expect(grid.locator(".test-control .button")).toHaveCount(5)
  expect(sent.map((q) => q.parts[0].mode).sort()).toEqual(["band", "buy_only", "hold", "ma", "momentum"])
  for (const q of sent) {
    const a = q.parts[0]
    expect(a.frequency).toBe("quarterly")
    expect(Number(q.capital)).toBe(82345)
    expect(Number(q.slippage_bps)).toBe(5)
    expect(a.targets.map((t) => t.symbol)).toEqual(["513100.SH", "518880.SH", "511010.SH", "512890.SH"])
    expect(a.targets.map((t) => Number(t.weight))).toEqual(
      a.mode === "momentum" ? [0, 0, 0, 0] : [20, 30, 25, 25],
    )
  }
  for (const width of [1366, 390, 320]) {
    await p.setViewportSize({ width, height: 844 })
    expect(await p.getByRole("dialog").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0)
    const result = await new AxeBuilder({ page: p })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze()
    expect(result.violations.map((v) => [v.id, v.nodes[0].target])).toEqual([])
  }
  await click(p, "叠加阈值再平衡曲线")
  await closed(p)
  await expect(p.locator(".plot-key")).toContainText("阈值再平衡")
  await expect(p.locator(".lab-panels .lab-table")).toContainText("交易成本")
  await expect(field(p, "513100.SH 权重")).toHaveValue("20")
  expect(sent.length).toBe(5)
})

test("component comparison uses all initial cash and preserves the actual independent weights", async ({
  desk: p,
}) => {
  await click(p, "策略组合")
  await curve(p)
  const sent: Study[] = []
  p.on("request", (r) => {
    if (r.url().endsWith("/api/lab/backtest")) sent.push(r.postDataJSON())
  })
  await click(p, "绩效对比")
  await click(p, "比较子策略独立表现")
  await expect(p.locator(".comparison-grid")).toHaveAttribute("aria-busy", "false")
  expect(sent.map((q) => q.parts.map((x) => Number(x.weight)))).toEqual([[100], [100], [70, 30]])
  expect(sent.map((q) => Number(q.capital))).toEqual([100000, 100000, 100000])
  expect(sent[2].parts.map((x) => x.mode)).toEqual(["hold", "hold"])
  expect(sent[2].parts[1].targets.map((x) => x.weight)).toEqual([20, 20, 20, 20, 20])
  await click(p, "叠加动量轮动曲线")
  await closed(p)
  await expect(p.locator(".key-compare")).toBeVisible()
  await expect(field(p, "四资产等权 权重")).toHaveValue("70")
  await expect(field(p, "动量轮动 权重")).toHaveValue("30")
})

test("a revised source or a mismatched calendar cannot be overlaid", async ({ desk: p }) => {
  await curve(p)
  await p.route("**/api/lab/backtest", async (route) => {
    const res = await route.fetch()
    const json = await res.json()
    const mode = route.request().postDataJSON().parts[0].mode
    if (mode === "ma") json.sources[0].fingerprint = "0".repeat(64)
    if (mode === "band") json.curve[0].day = "2000-01-03"
    return route.fulfill({ json })
  })
  await click(p, "对比策略")
  await click(p, "对比六种规则")
  const grid = p.locator(".comparison-grid")
  await expect(grid).toHaveAttribute("aria-busy", "false")
  await expect(grid).toContainText("本机行情有变动")
  await expect(grid).toContainText("双方交易日不一致")
  await expect(grid.locator(".test-control .button")).toHaveCount(3)
  await click(p, "其他对比方案")
  await click(p, "同权重买入持有")
  await closed(p)
  await expect(p.locator(".key-compare")).toBeVisible()
})

test("unfilled adjustments explain lot sizing and limit prices, filters and CSV stay separate from fills", async ({
  desk: p,
}) => {
  await curve(p)
  await p.getByRole("combobox", { name: "检查频率" }).selectOption("weekly")
  await p.getByRole("button", { name: /交易成本/ }).click()
  await field(p, "买入限价上浮 (%)").fill("0")
  const response = p.waitForResponse((r) => r.url().endsWith("/api/lab/backtest"))
  await click(p, "运行回测")
  const data = (await (await response).json()) as Result
  await curve(p)
  await click(p, "交易明细")
  const details = p.locator(".lab-skipped")
  await details.locator("summary").click()
  const table = details.getByRole("region", { name: "未执行调整" })
  await expect(table.locator("tbody tr")).toHaveCount(data.unfilled.length)
  await expect(table).not.toContainText("买 0")
  const original = button(p, "导出 " + data.trades.length + " 笔")
  for (const reason of ["目标差额不足一手", "超过买入限价"]) {
    const subset = data.unfilled.filter((row) => row.reason === reason)
    expect(subset.length).toBeGreaterThan(0)
    const toggle = button(p, reason + " " + subset.length)
    await toggle.click()
    await expect(toggle).toHaveAttribute("aria-pressed", "true")
    await expect(table.locator("tbody tr")).toHaveCount(subset.length)
    await expect(table).toContainText(subset[0].qty ? /开盘 .* · 限价/ : /差额 .* · 一手/)
    await expect(original).toBeVisible()
    const file = p.waitForEvent("download")
    await click(p, "导出 " + subset.length + " 项")
    const download = await file
    expect(download.suggestedFilename()).toMatch(/^未执行调整-.+\.csv$/)
    const lines = (await readFile(await download.path(), "utf8")).trim().split("\r\n")
    expect(lines[0]).toContain('"拟委托份额","原因"')
    expect(lines.length).toBe(subset.length + 1)
    expect(
      lines.slice(1).every((s, i) => s.includes('","' + (subset[i].qty || "") + '","' + reason + '","')),
    ).toBe(true)
  }
  const symbol = data.unfilled.find((t) => !!t.sizing)!.symbol
  await p.getByLabel("按标的筛选").first().selectOption(symbol)
  const filtered = data.unfilled.filter((t) => t.symbol === symbol)
  await expect(details.locator("summary")).toHaveText(filtered.length + " 项未执行调整")
  await p.setViewportSize({ width: 390, height: 850 })
  await expect(table).toBeVisible()
  expect(await p.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
})
