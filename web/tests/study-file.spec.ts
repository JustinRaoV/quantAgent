import { expect, type Page } from "@playwright/test"
import { readFile } from "node:fs/promises"
import AxeBuilder from "@axe-core/playwright"
import { test, click, field, button, closed } from "./fixture"

async function exported(p: Page) {
  await click(p, "策略参数文件")
  await expect(p.getByRole("dialog")).toContainText("模拟资金")
  const download = p.waitForEvent("download")
  await click(p, "导出参数…")
  const saved = await download
  expect(saved.suggestedFilename()).toMatch(/^QuantAgent-.*\.json$/)
  const body = await readFile(await saved.path(), "utf8")
  const data = JSON.parse(body)
  expect(Object.keys(data).sort()).toEqual(["format", "study"])
  expect(data.format).toBe("quantagent.study/v1")
  expect(body).not.toMatch(/"id"|"record"|"account"|"trades"|"curve"|"fingerprint"|"token"|"directory"/)
  await closed(p)
  return data
}
async function file(p: Page, content: string) {
  await p
    .locator("dialog input[type=file]")
    .setInputFiles({
      name: "本地参数.json",
      mimeType: "application/json",
      buffer: Buffer.from(content, "utf8"),
    })
}
const action = (p: Page) => button(p, "载入新草稿")

test.describe("portable ETF studies", () => {
  test.use({ monthly: false, cache: true })
  test("export, validate, review, consent, re-open, never fetch or write on import", async ({ desk: p }) => {
    await expect(p.locator(".rule-workspace .curve")).toBeVisible()
    const doc = await exported(p)
    expect(doc.study.parts).toHaveLength(1)
    await field(p, "518880.SH 权重").fill("19")
    const writes: string[] = []
    p.on("request", (r) => {
      if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
    })
    await click(p, "策略参数文件")
    await file(p, JSON.stringify({ ...doc, account: 7 }))
    await expect(p.getByRole("dialog")).toContainText("参数不符合规则")
    await expect(action(p)).toHaveCount(0)
    await file(p, "not JSON")
    await expect(p.getByRole("dialog")).toContainText("JSON 格式")
    doc.study.name = "外部方案"
    await file(p, JSON.stringify(doc))
    await expect(p.getByRole("dialog")).toContainText("外部方案")
    await expect(action(p)).toBeDisabled()
    const axe = await new AxeBuilder({ page: p })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze()
    expect(axe.violations.map((v) => [v.id, v.nodes.map((n) => n.target)])).toEqual([])
    await p.keyboard.press("Escape")
    await closed(p)
    await expect(field(p, "518880.SH 权重")).toHaveValue("19")
    await click(p, "策略参数文件")
    await file(p, JSON.stringify(doc))
    await p.getByRole("checkbox", { name: /放弃此编辑器/ }).check()
    await action(p).click()
    await closed(p)
    await expect(p.locator(".lab-switch:visible")).toContainText("外部方案")
    await expect(field(p, "518880.SH 权重")).toHaveValue("25")
    expect(writes.every((x) => x === "/api/lab/parameters")).toBe(true)
    await expect(p.locator(".rule-workspace .curve")).toHaveCount(0)
    expect(await exported(p)).toEqual(doc)
  })
  test("switching to an ETF portfolio retains the source and requires one more review", async ({
    desk: p,
  }) => {
    const rule = await exported(p)
    await click(p, "策略组合")
    const portfolio = await exported(p)
    expect(portfolio.study.parts.length).toBeGreaterThan(1)
    await click(p, "策略工作台")
    await click(p, "策略参数文件")
    await file(p, JSON.stringify(portfolio))
    await p.getByRole("button", { name: /切换到策略组合/ }).click()
    await expect(action(p)).toBeEnabled()
    await action(p).click()
    await closed(p)
    expect(await exported(p)).toEqual(portfolio)
    await click(p, "策略工作台")
    expect(await exported(p)).toEqual(rule)
  })
})

test.describe("portable mixed studies", () => {
  test.use({ equity: true, monthly: false })
  test("mixed rules and portfolios are portable with no personal positions", async ({ desk: p }) => {
    await expect(p.locator("#eq-dash .curve")).toBeVisible()
    for (const key of ["fixed", "sleeves"]) {
      const doc = await exported(p)
      expect(doc.study).toHaveProperty(key)
      doc.study.name = "本地副本 " + key
      await click(p, "策略参数文件")
      await file(p, JSON.stringify(doc))
      await action(p).click()
      await closed(p)
      expect(await exported(p)).toEqual(doc)
      if (key === "fixed") await click(p, "策略组合")
    }
  })
})
