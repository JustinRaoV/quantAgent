import { expect, type Page } from "@playwright/test"
import { readFile } from "node:fs/promises"
import path from "node:path"
import AxeBuilder from "@axe-core/playwright"
import { test, button, click, field, closed } from "./fixture"

// Replay the two-account book that shipped with earlier versions.
test.use({ legacyBook: true })
const marketDate = () =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())

async function configure(p: Page) {
  await click(p, "配置计划")
  await field(p, "纳斯达克 ETF 代码").fill("599991")
  await field(p, "美债 ETF 代码").fill("599992")
  await field(p, "红利低波 ETF 代码").fill("199993")
  await field(p, "交易步长 (克)").fill("0.01")
  await click(p, "保存计划")
  await expect(p.locator(".targets").getByText("599991.SH", { exact: true })).toBeVisible()
}
async function verifyStock(p: Page) {
  await click(p, "核对持仓 信达证券")
  await click(p, "粘贴持仓")
  await field(p, "粘贴持仓表").fill(
    "资金余额: 5,000\n可用资金: 5,000\n证券代码\t持仓数量\t可卖数量\t最新价\n599991\t30,000\t30,000\t1.00\n599992\t15,000\t15,000\t1.00\n199993\t25,000\t25,000\t1.00",
  )
  await click(p, "识别并填入")
  await expect(p.getByText("已识别 3 项持仓", { exact: false })).toBeVisible()
  await click(p, "确认核对")
  await closed(p)
}
async function verifyGold(p: Page) {
  await click(p, "核对持仓 京东黄金 · 兴业银行")
  await field(p, "黄金账户现金").fill("5000")
  await click(p, "现金全部可用")
  await field(p, "京东黄金 持有 (克)").fill("20")
  await click(p, "全部可赎回")
  await field(p, "京东黄金 我卖出 (元/克)").fill("1000")
  await field(p, "京东黄金 我买入 (元/克)").fill("1002")
  await click(p, "确认核对")
  await closed(p)
}

test("unsupported hosts guide account review without probing or suggesting Mac applications", async ({
  desk: p,
}) => {
  await p.route("**/api/state*", async (route) => {
    const response = await route.fetch()
    const body = await response.json()
    body.status.client_handoff = false
    body.status.vision = false
    body.status.container = true
    await route.fulfill({ response, json: body })
  })
  const probes: string[] = []
  p.on("request", (request) => {
    if (request.url().includes("/api/clients")) probes.push(request.method())
  })
  await p.reload()
  await click(p, "登录信达证券")
  const dialog = p.getByRole("dialog")
  await expect(dialog).toContainText("另一台设备")
  await expect(dialog).not.toContainText("本机可用的官方终端")
  await expect(dialog.locator("a[href*='apps.apple.com']")).toHaveCount(0)
  await expect(dialog.getByRole("link", { name: "券商软件下载" })).toBeVisible()
  await click(p, "去核对持仓")
  await expect(p.getByRole("dialog")).toContainText("持仓")
  expect(probes).toEqual([])
})

test("official handoff is distinct from authentication and estimate is independent", async ({ desk: p }) => {
  await expect(p.locator(".total")).toHaveText("¥100,000.00")
  await expect(p.locator(".targets")).toContainText("25,000.00")
  await click(p, "登录信达证券")
  await expect(p.getByRole("link", { name: "券商软件下载" })).toHaveAttribute(
    "href",
    /^https:\/\/www.cindasc.com\//,
  )
  await expect(p.locator("dialog input")).toHaveCount(0)
  await p.getByText("自动读取与实盘权限").click()
  const download = p.waitForEvent("download")
  await click(p, "下载 MiniQMT 只读导出脚本")
  const helper = await download
  expect(helper.suggestedFilename()).toBe("qmt_statement.py")
  expect(await readFile(await helper.path(), "utf8")).toContain("query_stock_positions")
  await click(p, "关闭")
  const lookups: string[] = []
  p.on("request", (r) => {
    if (r.url().includes("/api/clients")) lookups.push(r.method())
  })
  await click(p, "登录京东黄金 · 兴业银行")
  await expect(p.getByRole("dialog")).not.toContainText("本机可用的官方终端")
  await expect(p.locator("dialog input")).toHaveCount(0)
  await expect(p.getByRole("link", { name: "登录京东账号" })).toHaveAttribute(
    "href",
    /^https:\/\/passport.jd.com\//,
  )
  await expect(p.getByRole("link", { name: "兴业个人网银" })).toHaveAttribute(
    "href",
    /^https:\/\/personalbank.cib.com.cn\//,
  )
  await click(p, "关闭")
  expect(lookups).toEqual([])
  await click(p, "快速测算")
  await field(p, "纳斯达克 ETF 市值").fill("30000")
  await field(p, "可用现金合计 (¥)").fill("70000")
  await click(p, "计算差额")
  await expect(p.locator("dialog .mini-table")).toContainText("-5,000.00")
  await click(p, "关闭")
  await expect(p.locator(".summary")).toContainText("待核对实际资产")
  await click(p, "添加账户")
  await field(p, "账户名称").fill("测试券商")
  await click(p, "创建账户")
  await expect(button(p, "登录测试券商")).toBeVisible()
  await p.reload()
  await expect(button(p, "核对持仓 测试券商")).toBeVisible()
  await click(p, "配置计划")
  await click(p, "再加一项")
  await expect(p.getByLabel("纳斯达克 ETF 代码")).toHaveCount(2)
})

test("two statements, fees and real review with no fabricated fills", async ({ desk: p }) => {
  await configure(p)
  await verifyStock(p)
  await expect(p.locator(".orders")).toContainText("京东黄金 · 兴业银行 · 尚未核对")
  await expect(p.locator(".order-row")).toHaveCount(0)
  await verifyGold(p)
  await expect(p.locator(".orders .order-row")).toHaveCount(3)
  await expect(p.locator(".orders")).toContainText("4.99 克")
  await expect(p.locator(".orders")).toContainText("需等同一账户卖出资金实际可用")
  await click(p, "复核本月计划")
  await p.locator("dialog textarea").fill("留意资金隔离")
  await p.getByRole("checkbox", { name: /加入投资记录/ }).check()
  await click(p, "确认归档")
  await expect(p.getByText("本月已完成复核", { exact: true })).toBeVisible()
  await click(p, "投资记录")
  await expect(p.locator(".note")).toContainText("留意资金隔离")
  await p
    .locator(".note")
    .getByRole("button", { name: /调仓清单/ })
    .click()
  await expect(p.getByRole("dialog")).toContainText("留意资金隔离")
  await click(p, "关闭")
  await p.reload()
  await click(p, "月度调仓")
  await click(p, "查看存档")
  await expect(p.getByRole("dialog")).toContainText("留意资金隔离")
  await click(p, "关闭")
  await click(p, "账户持仓")
  await click(p, "资金流水")
  await expect(p.locator("tbody tr")).toHaveCount(6)
  await click(p, "月度调仓")
  await click(p, "核对持仓 信达证券")
  await field(p, "纳斯达克 ETF 持有 (份)").fill("30200")
  await click(p, "确认核对")
  await expect(p.getByText("按对账单更正", { exact: true })).toBeVisible()
  await click(p, "取消")
  await click(p, "账户持仓")
  await expect(p.locator("tbody")).toContainText("30,000")
})

test("entries, prices, CSV preview, backup and local privacy", async ({ desk: p }) => {
  await click(p, "账户持仓")
  await click(p, "记一笔")
  await p.getByRole("combobox", { name: "流水类型" }).selectOption("deposit")
  await field(p, "金额 (CNY)").fill("8000")
  await click(p, "确认记账")
  await expect(p.locator(".metrics")).toContainText("8,000.00")
  await click(p, "记一笔")
  await click(p, "创建新标的")
  await field(p, "代码").fill("TEST-ETF")
  await field(p, "标的名称").fill("测试持仓")
  await field(p, "数量").fill("1000")
  await field(p, "实际成交单价").fill("2.3")
  await field(p, "费用合计").fill("2")
  await click(p, "确认记账")
  await expect(p.locator(".metrics")).toContainText("7,998.00")
  await click(p, "标的与报价")
  await p
    .getByRole("row")
    .filter({ hasText: "TEST-ETF" })
    .getByRole("button", { name: "报价", exact: true })
    .click()
  await field(p, "价格 (CNY)").fill("2.5")
  await field(p, "数据来源").fill("本地测试")
  await click(p, "记录估值")
  await expect(p.locator(".metrics")).toContainText("8,198.00")
  await click(p, "导入")
  const day = marketDate()
  const body = "流水号,日期,账户,类型,金额\n1," + day + ",信达证券,利息,20\n"
  await p
    .locator("input[type=file]")
    .setInputFiles({ name: "sample.csv", mimeType: "text/csv", buffer: Buffer.from(body) })
  await expect(p.locator("dialog")).toContainText("新增 1 条")
  await expect(p.locator(".metrics")).toContainText("8,198.00")
  await click(p, "确认导入")
  await expect(p.locator(".metrics")).toContainText("8,218.00")
  await click(p, "资金流水")
  await click(p, "撤销")
  await field(p, "更正原因").fill("测试撤销")
  await click(p, "确认撤销")
  await expect(p.locator(".metrics")).toContainText("8,198.00")
  await click(p, "设置与备份")
  await click(p, "备份与迁移")
  const download = p.waitForEvent("download")
  await click(p, "下载完整备份")
  const db = await readFile(await (await download).path())
  expect(db.subarray(0, 15).toString()).toBe("SQLite format 3")
  const start = new URL(p.url()).origin
  const denied = await p.request.get(start + "/api/state")
  expect(denied.status()).toBe(401)
  const other = await p.context().newPage()
  await other.goto(start)
  await expect(other.getByText("使用一次性登录链接")).toBeVisible()
  await other.close()
})

test("grounded research, follow-up, decision, reminder, recurring task and suspension", async ({
  desk: p,
}) => {
  await click(p, "发送问题")
  await expect(p.locator(".report")).toContainText("方向和金额由账本直接计算")
  await expect(p.locator(".report")).toContainText("无法确认实际配置")
  await click(p, "记决定")
  await field(p, "内容").fill("测试决定：确认费用")
  await click(p, "保存记录")
  await closed(p)
  await field(p, "追问").fill("还有哪些信息要补齐？")
  await click(p, "追问")
  await expect(p.locator(".report h2")).toContainText("信息要补齐")
  await expect(p.locator(".report")).toContainText("确认费用")
  await click(p, "投资记录")
  await click(p, "记录复核")
  await field(p, "复核结论").fill("已检查")
  await click(p, "完成复核")
  await expect(p.locator(".note")).toContainText("已检查")
  await click(p, "投资研究")
  await click(p, "添加监控")
  await field(p, "任务名称").fill("每周一到周五检查")
  await click(p, "保存任务")
  await expect(p.locator(".task-row")).toContainText("每周一到周五检查")
  await click(p, "立即运行")
  await expect(p.locator(".report h2")).toHaveText("风险检查")
  await expect(p.locator(".sources")).toBeVisible()
  await click(p, "暂停任务")
  await expect(p.locator(".task-row")).toContainText("已暂停")
  await click(p, "恢复任务")
  await expect(p.locator(".task-row")).toContainText("下次")
  await click(p, "移除任务")
  await click(p, "确认移除")
  await expect(p.locator(".task-row")).toHaveCount(0)
})

test.describe("populated ledger", () => {
  test.use({ populated: true })
  test("fee-aware preview, no implicit ledger mutations, and shock simulation", async ({ desk: p }) => {
    await expect(p.locator(".orders")).toContainText("未跨账户调款")
    await click(p, "复核本月计划")
    await click(p, "确认归档")
    await click(p, "记实际成交")
    await expect(field(p, "数量")).toHaveValue("")
    await expect(field(p, "实际成交单价")).toHaveValue("")
    await field(p, "数量").fill("100")
    await field(p, "实际成交单价").fill("1.5")
    await field(p, "费用合计").fill("4")
    await click(p, "确认记账")
    await expect(p.locator(".fill-progress")).toContainText("100 / 2,500 份")
    await p.reload()
    await expect(p.locator(".fill-progress")).toContainText("成交 ¥150.00")
    await click(p, "账户持仓")
    await click(p, "资金流水")
    await click(p, "撤销")
    await field(p, "更正原因").fill("联动撤销")
    await click(p, "确认撤销")
    await closed(p)
    await click(p, "月度调仓")
    await expect(p.locator(".fill-progress")).toHaveCount(0)
    await click(p, "投资研究")
    await click(p, "压力测试")
    await field(p, "ETF 涨跌 (%)").fill("-10")
    await click(p, "计算情景")
    await expect(p.getByRole("dialog")).toContainText("市场影响")
    await click(p, "交给助理分析")
    await expect(p.locator(".sources")).toContainText("情景")
  })
  test("responsive layout with no viewport overflow", async ({ desk: p }) => {
    for (const width of [320, 390, 768, 900, 1280, 1440]) {
      await p.setViewportSize({ width, height: 850 })
      for (const name of [
        "行情与估值",
        "资产配置",
        "策略工作台",
        "策略组合",
        "月度调仓",
        "账户持仓",
        "投资研究",
        "投资记录",
      ]) {
        await click(p, name)
        expect(
          await p.evaluate(() => document.documentElement.scrollWidth),
          name + " width " + width,
        ).toBeLessThanOrEqual(width)
      }
    }
  })
  test("accessibility checks", async ({ desk: p }) => {
    for (const name of [
      "行情与估值",
      "资产配置",
      "策略工作台",
      "策略组合",
      "月度调仓",
      "账户持仓",
      "投资研究",
      "投资记录",
    ]) {
      await click(p, name)
      const result = await new AxeBuilder({ page: p })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze()
      expect
        .soft(
          result.violations.map((v) => [v.id, v.nodes.slice(0, 5).map((n) => n.target)]),
          name,
        )
        .toEqual([])
    }
  })
})

test("monthly quotes are opt-in, a same-day record keeps its source and stale QMT files are rejected", async ({
  desk: p,
}) => {
  await configure(p)
  await click(p, "配置计划")
  await expect(p.getByRole("checkbox", { name: /自动联网更新/ })).not.toBeChecked()
  await click(p, "取消")
  await click(p, "账户持仓")
  await click(p, "标的与报价")
  await p
    .getByRole("row")
    .filter({ hasText: "599991.SH" })
    .getByRole("button", { name: "报价", exact: true })
    .click()
  await field(p, "价格 (CNY)").fill("1.01")
  await field(p, "数据来源").fill("测试核对值")
  await click(p, "记录估值")
  await closed(p)
  await click(p, "月度调仓")
  await click(p, "还有 2 个账户待核对")
  const stamp = marketDate()
  const upload = async (day: string) =>
    field(p, "选择持仓表").setInputFiles({
      name: "holdings.tsv",
      mimeType: "text/tab-separated-values",
      buffer: Buffer.from(
        "QuantAgent-XtQuant\t" +
          day +
          "T00:00:00+08:00\t账户 信达证券\n资金余额\t50\n可用资金\t40\n证券代码\t持仓数量\t可卖数量\n599991.SH\t100\t50\n599992.SH\t0\t0\n199993.SZ\t0\t0\n",
      ),
    })
  await upload("1999-01-01")
  await expect(p.locator("dialog")).toContainText("不能把旧表当成今日数据")
  await upload(stamp)
  await expect(field(p, "纳斯达克 ETF 持有 (份)")).toHaveValue("100")
  await expect(field(p, "纳入的可用现金")).toHaveValue("40")
  await click(p, "使用同日报价")
  await expect(field(p, "纳斯达克 ETF 市价")).toHaveValue("1.01")
  await click(p, "确认核对")
  await closed(p)
  await p.getByRole("row").filter({ hasText: "599991.SH" }).getByRole("button", { name: "查看详情" }).click()
  await expect(p.getByRole("dialog")).toContainText("测试核对值")
  await click(p, "关闭")
  await click(p, "配置计划")
  await p.getByRole("checkbox", { name: /信达证券/ }).uncheck()
  await click(p, "保存计划")
  await expect(p.getByRole("alert").filter({ hasText: "不能直接移除" })).toBeVisible()
})

test("a narrow settings dialog shows the fund benchmark before selection and saves only explicitly", async ({
  desk: p,
}) => {
  await p.setViewportSize({ width: 390, height: 850 })
  await p.route("**/api/funds/search", (r) =>
    r.fulfill({
      json: {
        items: [{ symbol: "599991.SH", name: "测试ETF", kind: "ETF" }],
        total: 1,
        source: "本地目录",
        fetched: "2026-10-10T08:00:00+08:00",
        url: "https://example.org/",
      },
    }),
  )
  await p.route("**/api/funds/profile", (r) =>
    r.fulfill({
      json: {
        symbol: "599991.SH",
        title: "演练资料",
        content: { 跟踪标的: "合成指数", 管理费率: "0.15%", 托管费率: "0.05%" },
        day: "2026-10-10",
        url: "https://example.org/",
      },
    }),
  )
  await click(p, "先绑定 3 类标的")
  await click(p, "联网查找沪深 ETF")
  await p.locator(".fund-choices button").click()
  await expect(p.locator(".finder")).toContainText("合成指数")
  await expect(p.locator(".finder")).toContainText("0.15%")
  const dialog = p.getByRole("dialog")
  expect(await dialog.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1)
  await click(p, "填入代码")
  await expect(field(p, "纳斯达克 ETF 代码")).toHaveValue("599991.SH")
  await click(p, "取消")
  await expect(p.locator(".targets")).not.toContainText("599991.SH")
})

const library = (p: Page) => p.getByRole("button", { name: /计划列表，当前为/ }).click()
const choose = (p: Page, name: string) =>
  p.locator("dialog .template-grid button").filter({ hasText: name }).click()
const capture = async (p: Page, file: string) => {
  if (!process.env.QA_CAPTURE) return
  await p.evaluate(() => document.fonts.ready.then(() => true))
  await p.screenshot({
    path: path.join(process.env.QA_CAPTURE, file + ".png"),
    fullPage: !(await p.locator("dialog").count()),
    animations: "disabled",
  })
}

test("new single-account draft keeps the US Treasury slot unbound and does not overwrite the primary plan", async ({
  desk: p,
}) => {
  await capture(p, "Workbench")
  await click(p, "券商与品种")
  await expect(p.getByRole("dialog")).toContainText("95310")
  await expect(p.getByRole("dialog")).toContainText("待核实场内代码")
  await click(p, "新建调仓计划")
  await capture(p, "Templates")
  await choose(p, "四类资产 · 场内黄金")
  await click(p, "填入 3 个场内示例代码")
  await expect(field(p, "黄金 ETF 代码")).toHaveValue("518880.SH")
  await expect(field(p, "美债 ETF 代码")).toHaveValue("")
  await field(p, "美债 ETF 代码").fill("511010")
  await click(p, "保存为新计划")
  await expect(p.getByRole("dialog")).toContainText("与美国国债目标不符")
  await field(p, "美债 ETF 代码").fill("")
  await click(p, "保存为新计划")
  await expect(p.locator(".strategy-head")).toContainText("场内黄金")
  await expect(p.locator(".strategy-head")).toContainText("已暂停")
  await expect(p.locator(".channel")).toHaveCount(1)
  await expect(p.locator(".targets")).toContainText("518880.SH")
  await expect(p.locator(".targets")).not.toContainText("511010.SH")
  await expect(p.locator(".order-row")).toHaveCount(0)
  await p.reload()
  await expect(p.locator(".strategy-head")).toContainText("场内黄金")
  await capture(p, "Gold")
  await library(p)
  await click(p, "启用 四类资产 · 场内黄金")
  await expect(p.getByRole("dialog")).toContainText("超过 100%")
  await click(p, "暂停 四类资产等权")
  await expect(button(p, "启用 四类资产等权")).toBeVisible()
  await click(p, "启用 四类资产 · 场内黄金")
  await expect(button(p, "暂停 四类资产 · 场内黄金")).toBeVisible()
  await click(p, "切换到四类资产等权")
  await expect(p.locator(".channel")).toHaveCount(2)
  await expect(p.locator(".targets")).toContainText("兴业银行积存金")
  await expect(p.locator(".targets")).not.toContainText("518880.SH")
  await click(p, "登录信达证券")
  await expect(p.locator("dialog")).not.toContainText("镜像")
})

test("weight editing, independent estimate, clone, archive and restore", async ({ desk: p }) => {
  await click(p, "新建计划")
  await choose(p, "阈值再平衡")
  await field(p, "计划名称").fill("偏离三点")
  await field(p, "触发偏离（百分点）").fill("3")
  await field(p, "第 1 项名称").fill("组合甲")
  await field(p, "第 2 项名称").fill("组合乙")
  await field(p, "第 1 项权重").fill("60")
  await click(p, "保存为新计划")
  await expect(p.getByRole("dialog")).toContainText("权重合计")
  await click(p, "增加资产")
  await click(p, "平均分配")
  await expect(field(p, "第 1 项权重")).toHaveValue("33.34")
  await click(p, "移除配置项 3")
  await field(p, "第 1 项权重").fill("60")
  await field(p, "第 2 项权重").fill("40")
  await click(p, "保存为新计划")
  await expect(p.locator(".strategy-head")).toContainText("偏离三点")
  await expect(p.locator(".targets")).toContainText("60,000.00")
  await click(p, "快速测算")
  await field(p, "可用现金合计 (¥)").fill("8000")
  await click(p, "计算差额")
  await expect(p.locator(".mini-table")).toContainText("4,800.00")
  await click(p, "关闭")
  await click(p, "复制计划")
  await field(p, "计划名称").fill("买入策略")
  await p.getByRole("combobox", { name: "执行规则" }).selectOption("buy_only")
  await click(p, "保存为新计划")
  await expect(p.locator(".strategy-head")).toContainText("买入策略")
  await library(p)
  await capture(p, "Library")
  await click(p, "归档 偏离三点")
  await click(p, "已归档 1")
  await click(p, "恢复计划")
  await expect(p.locator(".library-row")).toHaveCount(0)
  await click(p, "我的计划 3")
  await click(p, "切换到偏离三点")
  await expect(p.locator(".strategy-head")).toContainText("阈值再平衡")
  await expect(p.locator(".strategy-head")).toContainText("已暂停")
})

test("cash-only lot sizing compares three products without borrowing a missing allocation", async ({
  desk: p,
}) => {
  let count = 0
  await p.route("**/api/funds/quote", async (route) => {
    const body = route.request().postDataJSON()
    expect(Object.keys(body)).toEqual(["symbol"])
    count++
    const symbol = body.symbol
    if (symbol === "518880.SH") {
      await route.fulfill({ status: 422, json: { error: "报价不可用" } })
      return
    }
    await route.fulfill({
      json: {
        symbol,
        name: "测试",
        day: symbol === "513100.SH" ? "2026-12-21" : "2026-12-18",
        price: "1.250",
        source: "测试日线",
        url: "https://example.com/",
      },
    })
  })
  await click(p, "快速测算")
  await click(p, "场内整手试算")
  await click(p, "填入 3 个场内示例代码")
  await expect(field(p, "美债 ETF 代码")).toHaveValue("")
  await field(p, "纳斯达克 ETF 每份价格").fill("2.210")
  await field(p, "黄金 ETF（假设） 每份价格").fill("7.380")
  await field(p, "红利低波 ETF 每份价格").fill("1.237")
  await click(p, "按输入试算")
  await expect(p.getByRole("dialog")).toContainText("¥25,000.00 因缺少代码或价格保留")
  await expect(p.locator(".lot-line").first()).toContainText("11,300 份")
  expect(count).toBe(0)
  await click(p, "取日线并试算")
  await expect(p.getByRole("dialog")).toContainText("不同日期")
  await expect(p.getByRole("dialog")).toContainText("¥50,000.00 因缺少代码或价格保留")
  await expect(field(p, "黄金 ETF（假设） 每份价格")).toHaveValue("")
  await expect(p.getByRole("dialog")).toContainText("报价不可用")
  expect(count).toBe(3)
  await field(p, "纳斯达克 ETF 代码").fill("518880")
  await expect(field(p, "纳斯达克 ETF 每份价格")).toHaveValue("")
  await expect(p.locator(".lot-summary")).toHaveCount(0)
  await click(p, "取日线并试算")
  await expect(p.getByRole("dialog").getByRole("alert")).toContainText("重复")
  expect(count).toBe(3)
  await click(p, "关闭")
  await expect(p.locator(".targets")).not.toContainText("518880.SH")
  await expect(p.locator(".targets")).toContainText("兴业银行积存金")
})

test("alternative domestic strategy goes from planning to a reconciled monthly list", async ({ desk: p }) => {
  await click(p, "新建计划")
  await choose(p, "四类资产 · 人民币国债")
  await click(p, "填入 4 个场内示例代码")
  await click(p, "保存为新计划")
  await expect(p.locator(".market-fit")).toContainText("4 / 4")
  await click(p, "场内整手试算")
  await field(p, "纳斯达克 ETF 每份价格").fill("2.210")
  await field(p, "黄金 ETF 每份价格").fill("7.380")
  await field(p, "人民币国债 ETF 每份价格").fill("140.799")
  await field(p, "红利低波 ETF 每份价格").fill("1.237")
  await click(p, "按输入试算")
  const line = p.locator(".lot-line").filter({ hasText: "人民币国债" })
  await expect(line).toContainText("100 份 · 14.08%")
  await expect(line).toContainText("余 ¥10,920.10")
  await capture(p, "Lots")
  await field(p, "单笔最低佣金（元）").fill("5")
  await click(p, "按输入试算")
  await expect(line).toContainText("余 ¥10,915.10")
  await expect(p.locator(".lot-summary")).toContainText("¥20.00")
  await click(p, "关闭")
  await library(p)
  await click(p, "暂停 四类资产等权")
  await expect(button(p, "启用 四类资产等权")).toBeVisible()
  await click(p, "启用 四类资产 · 人民币国债")
  await expect(button(p, "暂停 四类资产 · 人民币国债")).toBeVisible()
  await click(p, "关闭")
  await click(p, "核对持仓 信达证券")
  await click(p, "粘贴持仓")
  await field(p, "粘贴持仓表").fill(
    "资金余额: 12,000\n可用资金: 12,000\n证券代码\t持仓数量\t可卖数量\t最新价\n513100\t15,000\t15,000\t2.00\n518880\t3,000\t3,000\t8.00\n511010\t100\t100\t140.00\n512890\t20,000\t20,000\t1.00",
  )
  await click(p, "识别并填入")
  await expect(p.getByRole("dialog")).toContainText("已识别 4 项持仓")
  await click(p, "确认核对")
  await closed(p)
  await expect(p.locator(".total")).toHaveText("¥100,000.00")
  await expect(p.locator(".order-row").first()).toContainText("卖出")
  await expect(p.locator(".order-row")).toHaveCount(3)
  await expect(p.locator(".order-row").filter({ hasText: "511010.SH" })).toHaveCount(0)
  await library(p)
  await click(p, "切换到四类资产等权")
  await expect(p.locator(".order-row")).toHaveCount(0)
})

test("Guojin is a separate official hand-off and research retains the selected strategy", async ({
  desk: p,
}) => {
  await click(p, "新建计划")
  await choose(p, "只买不卖")
  await field(p, "计划名称").fill("只补低配")
  await click(p, "保存为新计划")
  await expect(p.locator(".strategy-head")).toContainText("只补低配")
  await click(p, "添加账户")
  await field(p, "账户名称").fill("国金测试")
  await p.getByRole("combobox", { name: "账户渠道" }).selectOption("guojin")
  await click(p, "创建账户")
  await closed(p)
  await click(p, "登录国金测试")
  await expect(p.getByRole("dialog")).toContainText("PTrade")
  await expect(p.getByRole("dialog")).not.toContainText("镜像")
  await expect(p.getByRole("link", { name: "国金软件下载" })).toHaveAttribute(
    "href",
    "https://www.gjzq.com.cn/main/rjxz/index.html",
  )
  await expect(p.getByRole("link", { name: /95310/ })).toHaveAttribute(
    "href",
    /^https:\/\/www\.gjzq\.com\.cn\//,
  )
  await click(p, "关闭")
  await click(p, "投资研究")
  await expect(p.locator(".research-heading")).toContainText("只补低配")
  await p.getByRole("button", { name: /分析本月调仓偏差/ }).click()
  await expect(p.locator(".report")).toContainText("只补低配")
  await click(p, "添加监控")
  await field(p, "任务名称").fill("策略风险")
  await click(p, "保存任务")
  await expect(p.locator(".task-row")).toContainText("只补低配")
  await click(p, "月度调仓")
  await library(p)
  await click(p, "切换到四类资产等权")
  await expect(p.locator(".connections")).not.toContainText("国金测试")
  await click(p, "投资研究")
  await expect(p.locator(".task-row")).toContainText("只补低配")
  await expect(p.locator(".research-heading")).toContainText("四类资产等权")
})

test("strategy controls fit narrow devices and pass accessibility checks", async ({ desk: p }) => {
  test.setTimeout(60000)
  const inspect = async (title: string) => {
    const dialog = p.getByRole("dialog")
    await expect(dialog).toBeVisible()
    for (const width of [320, 390, 768, 1366]) {
      await p.setViewportSize({ width, height: 880 })
      const extra = await dialog.evaluate((d) => d.scrollWidth - d.clientWidth)
      expect.soft(extra, title + " / " + width).toBeLessThanOrEqual(1)
    }
    const outcome = await new AxeBuilder({ page: p })
      .include("dialog")
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze()
    expect
      .soft(
        outcome.violations.map((v) => [v.id, v.nodes.slice(0, 3).map((n) => n.target)]),
        title,
      )
      .toEqual([])
  }
  await click(p, "券商与品种")
  await inspect("券商")
  await click(p, "场内整手试算")
  await inspect("整手")
  await click(p, "关闭")
  await click(p, "新建计划")
  await inspect("模板")
  await choose(p, "自定义权重")
  await inspect("配置")
  await click(p, "保存为新计划")
  await expect(p.locator(".strategy-head")).toContainText("自定义权重")
  await library(p)
  await inspect("计划列表")
  await click(p, "关闭")
  await p.setViewportSize({ width: 320, height: 880 })
  expect(await p.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
})

test("prepare a different brokerage without attaching it to the first strategy", async ({ desk: p }) => {
  await click(p, "添加账户")
  await field(p, "账户名称").fill("国金备用")
  await p.getByRole("combobox", { name: "账户渠道" }).selectOption("guojin")
  await p.getByRole("checkbox", { name: /加入当前计划/ }).uncheck()
  await click(p, "创建账户")
  await closed(p)
  await expect(p.locator(".channel")).toHaveCount(2)
  await expect(p.locator(".connections")).not.toContainText("国金备用")
  await click(p, "新建计划")
  await choose(p, "四类资产 · 场内黄金")
  await click(p, "填入 3 个场内示例代码")
  await click(p, "只用此账户 国金备用")
  for (const label of ["美债 ETF", "黄金 ETF", "纳斯达克 ETF", "红利低波 ETF"]) {
    await expect(field(p, label + " 账户").locator("option:checked")).toContainText("国金备用")
  }
  await click(p, "保存为新计划")
  await expect(p.locator(".channel")).toHaveCount(1)
  await expect(p.locator(".channel")).toContainText("国金备用")
  await expect(p.locator(".targets")).toContainText("518880.SH")
  await library(p)
  await click(p, "启用 四类资产 · 场内黄金")
  await expect(button(p, "暂停 四类资产 · 场内黄金")).toBeVisible()
  await expect(button(p, "暂停 四类资产等权")).toBeVisible()
  await click(p, "切换到四类资产等权")
  await expect(p.locator(".connections")).not.toContainText("国金备用")
  await expect(p.locator(".channel")).toHaveCount(2)
})
