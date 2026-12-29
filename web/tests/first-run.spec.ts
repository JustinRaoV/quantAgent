import { expect, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { test, button, click, field, closed } from "./fixture"

async function account(p: Page, name: string, provider: string) {
  await click(p, "添加账户")
  await field(p, "账户名称").fill(name)
  await p.getByRole("combobox", { name: "账户渠道" }).selectOption(provider)
  await expect(p.getByRole("checkbox", { name: /加入当前计划/ })).toHaveCount(0)
  if (provider === "cib")
    await expect(p.getByRole("combobox", { name: "账户币种" }).locator("option")).toHaveCount(1)
  if (!provider) await field(p, "期初现金").fill("1200.01")
  await click(p, "创建账户")
  await closed(p)
}

async function audit(p: Page) {
  const report = await new AxeBuilder({ page: p })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()
  expect(
    report.violations.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => [n.target, n.failureSummary])]),
  ).toEqual([])
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

test("balance and opening securities use independent cash flows for a new brokerage book", async ({
  desk: p,
}) => {
  await click(p, "账户持仓")
  await click(p, "添加账户")
  await field(p, "账户名称").fill("证券试用")
  await field(p, "期初现金").fill("57000")
  await p.getByRole("combobox", { name: "账户渠道" }).selectOption("cinda")
  await expect(field(p, "期初现金")).toHaveValue("57000")
  await field(p, "期初现金").fill("0")
  await click(p, "创建账户")
  await closed(p)
  await click(p, "录入余额")
  await expect(p.locator('select[name="kind"]')).toHaveValue("deposit")
  await field(p, "金额 (CNY)").fill("57000")
  await click(p, "确认记账")
  await closed(p)
  await click(p, "记录期初持仓")
  await expect(p.locator('select[name="kind"]')).toHaveValue("open")
  await field(p, "代码").fill("513100.SH")
  await field(p, "标的名称").fill("示例 ETF")
  await field(p, "数量").fill("10000")
  await field(p, "期初估值单价").fill("4.30")
  await click(p, "确认记账")
  await closed(p)
  await expect(p.locator(".metrics")).toContainText("100,000.00")
  await expect(p.locator(".metrics")).toContainText("57,000.00")
  await expect(p.locator(".metrics")).not.toContainText("最大回撤")
  await expect(p.locator(".timeline")).toHaveCount(0)
  await expect(p.locator(".ledger-day")).toContainText("两个日期")
  await expect(p.locator(".mix-card")).toContainText("43,000.00")
  await p.getByLabel("工作台模式").selectOption("ordinary")
  await expect(p.locator(".qa-assets>strong")).toHaveText("••••••")
  await expect(p.locator(".personal-details .timeline")).toHaveCount(0)
  await click(p, "显示金额")
  await expect(p.locator(".qa-book")).toContainText("57,000.00")
  await expect(p.locator(".qa-book")).toContainText("43,000.00")
  await expect(p.locator(".qa-home-kpi")).toContainText("100,000.00")
})

test("a new installation can stay cash-only with no prescribed plan, model or network", async ({
  desk: p,
}) => {
  const outbound: string[] = []
  p.on("request", (r) => {
    if (!r.url().startsWith("http://127.0.0.1:") && !r.url().startsWith("blob:"))
      outbound.push(new URL(r.url()).hostname)
  })
  await expect(p.getByRole("heading", { name: "创建第一份月度计划" })).toBeVisible()
  await expect(p.locator(".channel,.strategy-head")).toHaveCount(0)
  await audit(p)
  await click(p, "账户持仓")
  await expect(p.locator(".ledger")).not.toContainText("信达证券")
  await expect(p.locator(".ledger")).not.toContainText("京东黄金")
  await audit(p)
  await account(p, "备用现金", "")
  await expect(p.locator(".metrics")).toContainText("1,200.01")
  await expect(button(p, "联网更新行情")).toHaveCount(0)
  await click(p, "月度调仓")
  await expect(p.getByRole("heading", { name: "创建第一份月度计划" })).toBeVisible()
  await click(p, "策略工作台")
  await expect(button(p, "导入调仓方案")).toHaveCount(0)
  await click(p, "账户持仓")
  await p.reload()
  await expect(p.locator(".metrics")).toContainText("1,200.01")
  expect(outbound).toEqual([])
})
test("the account editor waits for the new account before offering a plan template", async ({ desk: p }) => {
  await click(p, "添加账户")
  await field(p, "账户名称").fill("银行甲")
  await p.getByRole("combobox", { name: "账户渠道" }).selectOption("cib")
  let release!: () => void
  const pending = new Promise<void>((resolve) => {
    release = resolve
  })
  const nextState = "**/api/state?**"
  await p.route(nextState, async (route) => {
    await pending
    await route.continue()
  })
  try {
    const reload = p.waitForRequest(nextState)
    await click(p, "创建账户")
    await reload
    await expect(p.getByRole("dialog", { name: "添加账户" })).toBeVisible()
    await expect(button(p, "创建账户")).toBeDisabled()
  } finally {
    release()
  }
  await closed(p)
  await p.getByRole("button", { name: /四类资产 · 银行积存金/ }).click()
  await expect(p.getByRole("checkbox", { name: /银行甲/ })).toBeChecked()
})
test("the investor explicitly chooses brokers and a gold channel before the first paused plan", async ({
  desk: p,
}) => {
  for (const [n, provider] of [
    ["证券甲", "ths"],
    ["证券乙", "guojin"],
    ["积存金甲", "cib"],
  ])
    await account(p, n, provider)
  await p.getByRole("button", { name: /四类资产 · 银行积存金/ }).click()
  const modal = p.getByRole("dialog")
  for (const n of ["证券甲", "证券乙"])
    await expect(modal.getByRole("checkbox", { name: new RegExp(n) })).not.toBeChecked()
  await modal.getByRole("checkbox", { name: /证券乙/ }).check()
  await expect(modal.getByRole("checkbox", { name: /积存金甲/ })).toBeChecked()
  await field(p, "计划名称").fill("独立账户月检")
  await field(p, "纳斯达克 ETF 代码").fill("513100")
  await click(p, "保存为新计划")
  await expect(p.locator(".strategy-head")).toContainText("独立账户月检")
  await expect(p.locator(".strategy-head")).toContainText("已暂停")
  await expect(p.locator(".channel")).toHaveCount(2)
  await expect(p.locator(".connections")).not.toContainText("证券甲")
  await expect(p.locator(".targets")).toContainText("513100.SH")
  await p.reload()
  await expect(p.locator(".channel")).toHaveCount(2)
  await expect(p.locator(".targets")).toContainText("兴业银行积存金")
  await expect(p.locator(".order-row")).toHaveCount(0)
})
test("a plan survives cancelling or completing an inline bank account", async ({ desk: p }) => {
  await p.getByRole("button", { name: /四类资产 · 银行积存金/ }).click()
  const plan = p.getByRole("dialog", { name: "配置新计划" })
  await field(p, "计划名称").fill("保留计划名称")
  const add = plan.getByRole("button", { name: "添加账户" })
  const account = p.getByRole("dialog", { name: "添加账户" })
  await add.click()
  await expect(account).toBeVisible()
  await p.keyboard.press("Escape")
  await expect(account).toHaveCount(0)
  await expect(add).toBeFocused()
  await add.click()
  await account.getByRole("textbox", { name: "账户名称" }).fill("积存金乙")
  await account.getByRole("combobox", { name: "账户渠道" }).selectOption("cib")
  await account.getByRole("button", { name: "创建账户" }).click()
  await expect(account).toHaveCount(0)
  const bank = plan.getByRole("checkbox", { name: /积存金乙/ })
  await expect(bank).not.toBeChecked()
  await bank.check()
  await expect(field(p, "计划名称")).toHaveValue("保留计划名称")
  await click(p, "保存为新计划")
  await expect(p.locator(".strategy-head")).toContainText("保留计划名称")
  await expect(p.locator(".channel")).toHaveCount(1)
  await expect(p.locator(".targets")).toContainText("兴业银行积存金")
})
test("a paused first draft can be saved without any institution or imported holdings", async ({
  desk: p,
}) => {
  await p.setViewportSize({ width: 390, height: 844 })
  await audit(p)
  await p.getByRole("button", { name: /自定义权重/ }).click()
  await field(p, "计划名称").fill("从空白开始")
  await click(p, "保存为新计划")
  await expect(p.locator(".strategy-head")).toContainText("从空白开始")
  await expect(p.locator(".strategy-head")).toContainText("已暂停")
  await expect(p.locator(".channel")).toHaveCount(0)
})
test.describe("first launch in markets", () => {
  test.use({ markets: true })
  test("offline first-step actions lead directly to the new account editor and monthly plans", async ({
    desk: p,
  }) => {
    const calls: string[] = []
    p.on("request", (r) => {
      if (r.method() === "POST") calls.push(new URL(r.url()).pathname)
    })
    const first = button(p, "添加第一个账户")
    await expect(first).toBeVisible()
    await p.setViewportSize({ width: 1280, height: 620 })
    await expect(first).toBeInViewport({ ratio: 1 })
    await expect(button(p, "带入策略工作台")).toBeInViewport({ ratio: 1 })
    await audit(p)
    await first.click()
    await expect(p.getByRole("dialog", { name: "添加账户" })).toBeVisible()
    await p.keyboard.press("Escape")
    await closed(p)
    await click(p, "行情与估值")
    await click(p, "制定月度计划")
    await expect(p.getByRole("heading", { name: "创建第一份月度计划" })).toBeVisible()
    expect(calls).toEqual([])
  })
  test("starting a market download is explicit and carries no personal information", async ({ desk: p }) => {
    const calls: unknown[] = []
    await p.route("**/api/screen/sync", async (route) => {
      calls.push(route.request().postDataJSON())
      await route.fulfill({
        json: {
          id: "public-test",
          kind: "etf",
          mode: "all",
          running: true,
          phase: "核对沪深北交易所名单",
          failed: 0,
          issues: [],
        },
      })
    })
    const step = p.getByRole("button", { name: /联网同步全市场/ })
    await expect(step).toBeVisible()
    await expect(p.locator(".m-options button").first()).toContainText("同步沪深 ETF")
    await expect(step).toHaveAttribute("title", /不含回测历史库/)
    expect(calls).toEqual([])
    await step.click()
    await expect(p.getByRole("heading", { name: /正在获取沪深 ETF 名单和报价/ })).toBeVisible()
    expect(calls).toEqual([{ kind: "etf", mode: "all" }])
  })
})

test("two brokers keep their own fee schedule and a first cash check never assumes a fill", async ({
  desk: p,
}) => {
  await p.setViewportSize({ width: 1366, height: 850 })
  await p.getByRole("button", { name: /四类资产 · 人民币国债/ }).click()
  const plan = p.getByRole("dialog", { name: "配置新计划" })
  await click(p, "填入 4 个场内示例代码")
  for (let i = 1; i <= 4; i++) await field(p, "第 " + i + " 项权重").fill(i === 1 ? "40" : "20")
  for (const [name, provider] of [
    ["甲账户", "cinda"],
    ["乙账户", "guojin"],
  ]) {
    await plan
      .getByRole("button", { name: provider === "cinda" ? "添加账户并继续" : "添加账户", exact: true })
      .click()
    const child = p.getByRole("dialog", { name: "添加账户" })
    await child.getByLabel("账户名称").fill(name)
    await child.getByRole("combobox", { name: "账户渠道" }).selectOption(provider)
    await child.getByRole("button", { name: "创建账户" }).click()
    await expect(child).toHaveCount(0)
    await plan.getByRole("checkbox", { name: new RegExp(name) }).check()
  }
  for (const label of ["黄金 ETF", "人民币国债 ETF"])
    await field(p, label + " 账户").selectOption({ label: "乙账户 · CNY" })
  const first = plan.locator(".route").first()
  await first.locator("summary").click()
  await first.getByLabel("佣金（万分之）").fill("1.5")
  await first.getByLabel("单笔最低费用").fill("5")
  await click(p, "将佣金和最低费用用于同账户其他 ETF")
  await first.locator("summary").click()
  await expect(plan.locator(".route summary")).toHaveText([/最低 5/, "未计佣金", "未计佣金", /最低 5/])
  await expect(plan).toContainText("已绑定 4 / 4 项")
  await click(p, "保存为新计划")
  await closed(p)
  await expect(p.locator(".connections")).toContainText("信达证券")
  await expect(p.locator(".connections")).toContainText("国金证券")
  const row = p.locator(".targets tbody tr").first().locator("[data-label]")
  await expect(row).toHaveAttribute("data-label", "目标 40%")
  await expect(row).toHaveText("40,000.00")
  await click(p, "核对持仓 甲账户")
  await field(p, "账户现金余额").fill("52000")
  await click(p, "现金全部可用")
  const cash = p.getByRole("checkbox", { name: /所列 2 只标的均为空仓/ })
  await expect(cash).not.toBeChecked()
  await cash.check()
  await cash.uncheck()
  await cash.check()
  await click(p, "确认核对")
  await closed(p)
  await click(p, "核对持仓 甲账户")
  await expect(cash).toHaveCount(0)
  await p.keyboard.press("Escape")
  await closed(p)
  await click(p, "核对持仓 乙账户")
  await field(p, "账户现金余额").fill("48000")
  await click(p, "现金全部可用")
  await cash.check()
  await click(p, "确认核对")
  await closed(p)
  await expect(button(p, "更新本计划行情")).toBeVisible()
  const posts: unknown[] = []
  await p.route("**/api/runs", async (route) => {
    if (route.request().method() !== "POST") return route.continue()
    posts.push(route.request().postDataJSON())
    return route.fulfill({ status: 422, json: { error: "测试环境未连接行情源" } })
  })
  await click(p, "更新本计划行情")
  await expect(p.locator(".agent-card")).toContainText("测试环境未连接行情源")
  expect(posts).toEqual([expect.objectContaining({ plan_only: true, mode: "sync", online: true })])
  await expect(p.getByRole("heading", { name: "月度调仓" })).toBeVisible()
  await p.setViewportSize({ width: 390, height: 844 })
  await expect(row).toHaveCSS("display", /block|flex|grid/)
  expect(await row.evaluate((x) => getComputedStyle(x, "::before").content)).toContain("40%")
  await click(p, "账户持仓")
  await expect(p.locator(".ledger")).toContainText("100,000")
  await expect(p.locator(".ledger")).toContainText("当前账本仅有现金")
})
