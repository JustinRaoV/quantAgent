import { expect, type Page } from "@playwright/test"
import { test, button, click, closed, field } from "./fixture"

test.use({ markets: true })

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
  await expect(view.getByRole("heading", { name: "建立本机行情库" })).toBeVisible()
  expect(view.url()).toBe(base)
  const reuse = await p.context().newPage()
  await reuse.goto(link)
  await expect(reuse.getByRole("main").getByRole("alert")).toContainText("已失效")
  expect(reuse.url()).toBe(base)
  await reuse.close()
  await view.close()
})

test("offline practice adjusts real rules but carries only chosen parameters into an unsaved draft", async ({
  desk: p,
}) => {
  const writes: string[] = []
  p.on("request", (r) => {
    if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
  })
  const practice = p.getByRole("region", { name: "离线练习" })
  await expect(practice).toContainText("合成行情")
  const curve = practice.getByRole("slider", { name: "查看每日模拟累计收益" })
  await curve.press("Home")
  await expect(curve).toHaveAttribute("aria-valuetext", /第 1 月/)
  await curve.press("End")
  await expect(curve).toHaveAttribute("aria-valuetext", /第 24 月/)
  await click(p, "回撤")
  await expect(practice.getByRole("slider", { name: "查看每日模拟回撤" })).toBeVisible()
  await field(p, "模拟调仓周期").selectOption("quarterly")
  await expect(field(p, "模拟调仓周期")).toHaveValue("quarterly")
  await click(p, "调整配置")
  await field(p, "模拟本金（元）").fill("13000")
  await field(p, "黄金模拟权重").fill("45")
  await expect(button(p, "重新试算")).toBeDisabled()
  await field(p, "纳指模拟权重").fill("5")
  await click(p, "重新试算")
  await closed(p)
  await expect(practice).toContainText("人民币国债 未建仓")
  await expect(practice).toContainText("¥13,000")
  await click(p, "带入策略工作台")
  await expect(p.getByRole("dialog")).toContainText("518880.SH 45%")
  await click(p, "打开为草稿")
  await closed(p)
  await expect(field(p, "初始资金（元）")).toHaveValue("13000")
  await expect(field(p, "513100.SH 权重")).toHaveValue("5")
  await expect(field(p, "518880.SH 权重")).toHaveValue("45")
  expect(writes).toEqual(["/api/practice", "/api/practice"])
})

test("chart labels stay on one line on a laptop or a narrow screen", async ({ desk: p }) => {
  const tick = p.locator(".practice-tick span")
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
