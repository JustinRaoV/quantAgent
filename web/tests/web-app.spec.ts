import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import AxeBuilder from "@axe-core/playwright"
import { expect, type Page } from "@playwright/test"
import { test, button, click, closed, field } from "./fixture"

test.use({ markets: true })

test("the unpacked start page needs no network and quotes the local wheel and compose paths", async ({
  page: p,
}) => {
  const dir = await mkdtemp(path.join(tmpdir(), "试用 Web-"))
  const file = path.join(dir, "开始使用.html")
  try {
    const requests: string[] = []
    p.on("request", (r) => {
      if (/^https?:/.test(r.url())) requests.push(r.url())
    })
    const source = (await readFile("setup.html", "utf8")).replace("{{wheel}}", "quantagent-test.whl")
    await writeFile(file, source)
    await p.addInitScript(() => Object.defineProperty(navigator, "clipboard", { value: undefined }))
    await p.goto(pathToFileURL(file).href)
    const os = p.getByLabel("操作系统")
    await p.setViewportSize({ width: 1280, height: 620 })
    for (const [mode, scheme] of [
      ["uv", "light"],
      ["docker", "dark"],
    ] as const) {
      await p.emulateMedia({ colorScheme: scheme })
      await p.locator("#" + mode).click()
      await os.selectOption("mac")
      await expect(p.locator("#copy")).toBeInViewport({ ratio: 1 })
      await expect(p.locator("#location")).toContainText("空格")
      const result = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze()
      expect(result.violations.map((v) => v.id)).toEqual([])
    }
    await p.locator("#uv").click()
    const command = p.locator("#command")
    await expect(command).toHaveText(
      "uvx --python 3.12 --from '" + dir + "/dist/quantagent-test.whl' quantagent",
    )
    await p.locator("#copy").click()
    await expect(p.getByRole("status")).toContainText("手动复制")
    await expect(p.getByRole("status")).toContainText("⌘+C")
    await p.locator("#docker").click()
    await expect(command).toHaveText(
      "cd '" + dir + "' && docker compose up -d --build --wait && docker compose exec -T app quantagent link",
    )
    await os.selectOption("win")
    await expect(p.getByRole("status")).toHaveText("")
    await expect(p.locator("#location")).toContainText("PowerShell")
    await expect(command).toContainText("if ($LASTEXITCODE -eq 0)")
    await expect(command).not.toContainText(dir)
    await p.setViewportSize({ width: 340, height: 700 })
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    const unsafe = await mkdtemp(path.join(dir, "don't use $-"))
    const fallback = path.join(unsafe, "开始使用.html")
    await writeFile(fallback, source)
    await p.goto(pathToFileURL(fallback).href)
    await expect(command).toHaveText("uvx --python 3.12 --from './dist/quantagent-test.whl' quantagent")
    expect(requests).toEqual([])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

async function launchLink(page: Page) {
  return await page.evaluate(async () => {
    const response = await fetch("/api/session/link", {
      method: "POST",
      body: "{}",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + sessionStorage.getItem("qa-token"),
      },
    })
    if (!response.ok) throw Error("无法签发登录链接")
    const { ticket } = await response.json()
    return location.origin + "/#ticket=" + ticket
  })
}

test("a bookmark has no credential, an in-page link is consumed once and the manifest is public", async ({
  desk: p,
}) => {
  const base = new URL(p.url()).origin + "/"
  const view = await p.context().newPage()
  await view.goto(base)
  await expect(field(view, "已设口令？也可以直接解锁")).toBeVisible()
  const manifest = await view.evaluate(async () => {
    const response = await fetch(document.querySelector<HTMLLinkElement>("link[rel=manifest]")!.href)
    const result = await response.json()
    const sizes = await Promise.all(
      result.icons.map(async ({ src }: { src: string }) => {
        const image = new Image()
        image.src = src
        await image.decode()
        return image.naturalWidth
      }),
    )
    return { sizes, start: result.start_url, mode: result.display }
  })
  expect(manifest).toEqual({ sizes: [192, 512], start: "/", mode: "standalone" })
  const link = await launchLink(p)
  await view.goto(link)
  await expect(view.getByRole("heading", { name: "从行情开始" })).toBeVisible()
  expect(view.url()).toBe(base)
  const reuse = await p.context().newPage()
  await reuse.goto(link)
  await expect(reuse.getByRole("main").getByRole("alert")).toContainText("已失效")
  expect(reuse.url()).toBe(base)
  await reuse.close()
  await view.close()
})

test("first visit shows allocation amounts and carries settings into a draft without price downloads", async ({
  desk: p,
}) => {
  const writes: string[] = []
  p.on("request", (r) => {
    if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
  })
  const budget = p.getByRole("region", { name: "配置试算" })
  await expect(budget).toContainText("¥100,000")
  await expect(budget).not.toContainText("收益")
  await expect(budget.getByText("¥25,000", { exact: true })).toHaveCount(4)
  await field(p, "模拟调仓周期").selectOption("quarterly")
  await expect(field(p, "模拟调仓周期")).toHaveValue("quarterly")
  await click(p, "调整配置")
  await field(p, "模拟本金（元）").fill("13000")
  await field(p, "黄金模拟权重").fill("45")
  await expect(button(p, "应用配置")).toBeDisabled()
  await field(p, "纳指模拟权重").fill("5")
  await click(p, "应用配置")
  await closed(p)
  await expect(budget).toContainText("¥5,850")
  await expect(budget).toContainText("¥13,000")
  await click(p, "带入策略工作台")
  await expect(p.getByRole("dialog")).toContainText("518880.SH 45%")
  await click(p, "打开为草稿")
  await closed(p)
  await expect(field(p, "初始资金（元）")).toHaveValue("13000")
  await expect(field(p, "513100.SH 权重")).toHaveValue("5")
  await expect(field(p, "518880.SH 权重")).toHaveValue("45")
  expect(writes).toEqual([])
})

test("starter budget fits laptop and phone widths", async ({ desk: p }) => {
  const tick = p.locator(".starter-assets strong")
  await expect(tick.first()).toBeVisible()
  for (const width of [1440, 1024, 840, 390, 320]) {
    await p.setViewportSize({ width, height: 760 })
    expect(await tick.evaluateAll((items) => items.every((e) => e.clientHeight < 24))).toBe(true)
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})

test.describe("a detached chart", () => {
  test.use({ cache: true })
  test("receives only a snapshot, supports zoom, and closes on logout", async ({ desk: p }) => {
    const opening = p.waitForEvent("popup")
    await click(p, "在独立窗口查看图表")
    const chart = await opening
    const plot = chart.getByRole("slider", { name: "逐日查看图表" })
    await expect(plot).toBeVisible()
    expect(await chart.evaluate(() => window.opener === null && sessionStorage.length === 0)).toBe(true)
    expect(await p.evaluate(() => Boolean(sessionStorage.getItem("qa-token")))).toBe(true)
    await plot.focus()
    await plot.press("Home")
    await expect(plot).toHaveAttribute("aria-valuenow", "0")
    await plot.press("Shift+ArrowRight")
    await expect(plot).toHaveAttribute("aria-valuetext", / 至 /)
    await plot.press("Enter")
    await click(chart, "完整区间")
    const done = chart.waitForEvent("close")
    await p.evaluate(() => sessionStorage.removeItem("qa-token"))
    await p.evaluate(() => dispatchEvent(new Event("focus")))
    await expect(p.getByRole("heading", { name: "打开个人工作台" })).toBeVisible()
    await done
  })
})

test("owner sets a password once and can lock, reopen, and change it in the browser", async ({ desk: p }) => {
  const phrase = "an isolated example 7253"
  await click(p, "设置与备份")
  await click(p, "设置个人口令")
  await field(p, "新口令").fill(phrase)
  await field(p, "再次输入新口令").fill(phrase + "?")
  await click(p, "保存口令")
  await expect(p.getByText("两次输入的口令不同。")).toBeVisible()
  await field(p, "再次输入新口令").fill(phrase)
  await click(p, "保存口令")
  await expect(button(p, "修改个人口令")).toBeVisible()
  p.once("dialog", (d) => d.accept())
  await click(p, "锁定此页")
  await expect(p.getByRole("heading", { name: "打开个人工作台" })).toBeVisible()
  expect(await p.evaluate(() => sessionStorage.getItem("qa-token") === null)).toBe(true)
  await p.reload()
  const key = p.locator("#workbench-key")
  await key.fill(phrase)
  await key.press("Enter")
  await click(p, "设置与备份")
  await click(p, "修改个人口令")
  await field(p, "当前口令").fill(phrase)
  await field(p, "新口令").fill(phrase + "2")
  await field(p, "再次输入新口令").fill(phrase + "2")
  await click(p, "保存口令")
  await expect(p.getByText(/口令已保存/)).toBeVisible()
  expect(
    await p.evaluate(
      (phrase) => [localStorage, sessionStorage].every((s) => !JSON.stringify(s).includes(phrase)),
      phrase,
    ),
  ).toBe(true)
})
