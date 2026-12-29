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
      await route.fulfill({ json: { running: true, phase: "核对沪深北交易所名单", failed: 0, issues: [] } })
    })
    const step = p.getByRole("button", { name: /联网同步全市场/ })
    await expect(step).toBeVisible()
    await expect(p.locator(".m-options button").first()).toContainText("先看四类资产")
    await expect(step).toContainText("不含回测历史库")
    expect(calls).toEqual([])
    await step.click()
    await expect(p.getByRole("heading", { name: /建立全市场 ETF 筛选库/ })).toBeVisible()
    expect(calls).toEqual([{ kind: "etf", mode: "all" }])
  })
})
