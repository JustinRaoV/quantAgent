import { expect, type Page } from "@playwright/test"
import AxeBuilder from "@axe-core/playwright"
import { execFileSync } from "node:child_process"
import path from "node:path"
import { click, test } from "./fixture"

async function check(page: Page) {
  const dialog = page.getByRole("dialog")
  expect(await dialog.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1)
  const audit = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze()
  expect(
    audit.violations.map((v) => [v.id, v.nodes.slice(0, 2).map((n) => [n.target, n.failureSummary])]),
  ).toEqual([])
}

function backup() {
  const cwd = path.resolve(import.meta.dirname, "../..")
  return execFileSync(
    path.join(cwd, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"),
    [
      "-c",
      `
import sys, tempfile
from pathlib import Path
from tests.populated import seed
from quantagent.db import Database
with tempfile.TemporaryDirectory(prefix="qa-test-") as tmp:
    root=Path(tmp)
    db=Database(root/"book")
    seed(db)
    db.backup(root/"test.sqlite3")
    sys.stdout.buffer.write((root/"test.sqlite3").read_bytes())
`,
    ],
    { cwd },
  )
}

test("settings and storage work on narrow screens, direct links override the start view", async ({
  desk: p,
}) => {
  await click(p, "设置与备份")
  const d = p.getByRole("dialog")
  await d.getByLabel("打开首页时").selectOption("ledger")
  await p.setViewportSize({ width: 320, height: 700 })
  await check(p)
  await click(p, "存储空间")
  await expect(d).toContainText("没有可清理的财报下载进度")
  await expect(d).toContainText("个人账本")
  await expect(d.getByRole("button", { name: "放弃续传" })).toHaveCount(0)
  await check(p)
  await p.keyboard.press("Escape")
  const url = new URL(p.url())
  await p.goto(url.origin)
  await expect(p.getByRole("heading", { name: "账户持仓" })).toBeVisible()
  await p.goto(url.origin + "/?view=research")
  await expect(p.getByRole("heading", { name: "投资研究" }).first()).toBeVisible()
  await p.goto(url.origin + "/?view=overview")
  await expect(p.getByRole("heading", { name: "我的资产" })).toBeVisible()
})

test("inspect offline, cancel, restore to an empty book, verify figures and keep the recovered plan paused", async ({
  desk: p,
}) => {
  const writes: string[] = []
  p.on("request", (r) => {
    if (r.method() !== "GET") writes.push(new URL(r.url()).pathname)
  })
  await click(p, "账户持仓")
  await click(p, "备份与迁移")
  const d = p.getByRole("dialog")
  const file = d.locator("input[type=file]")
  await expect(file).toHaveCount(1)
  const data = backup()
  const input = { name: "迁移测试.sqlite3", mimeType: "application/octet-stream", buffer: data }
  await file.setInputFiles({ ...input, buffer: Buffer.from("broken") })
  await expect(d.getByRole("alert")).toBeVisible()
  await expect(d.getByRole("button", { name: "确认恢复到空账本" })).toHaveCount(0)
  await file.setInputFiles(input)
  await expect(d).toContainText("核验通过 · 尚未写入")
  await click(p, "取消")
  await expect(d).not.toContainText("核验通过")
  await file.setInputFiles(input)
  await expect(d).toContainText("核验通过")
  expect(new Set(writes)).toEqual(new Set(["/api/backup/inspect"]))
  await check(p)
  await p.setViewportSize({ width: 360, height: 800 })
  await check(p)
  await click(p, "确认恢复到空账本")
  await expect(d).toContainText("已恢复 2 个账户、7 条有效流水")
  await click(p, "核对恢复的持仓")
  await expect(d).toHaveCount(0)
  await expect(p.locator(".metrics")).toContainText("106,718.30")
  await p.reload()
  await expect(p.locator(".metrics")).toContainText("106,718.30")
  await click(p, "设置与备份")
  await click(p, "备份与迁移")
  await expect(d).toContainText("当前账本已有记录")
  await expect(file).toHaveCount(0)
  await p.keyboard.press("Escape")
  await click(p, "月度调仓")
  await expect(p.locator(".strategy-head")).toContainText("已暂停")
  await expect(p.locator(".agent-message")).toContainText(/4 笔试算，\d+ 项限制待核对/)
  await p.locator(".agent-message button").click()
  await expect(p.locator("#current-orders")).toBeFocused()
  await expect(p.locator("#current-orders")).toContainText("未跨账户调款")
  await expect(p.getByRole("button", { name: "复核本月计划" })).toHaveCount(0)
  await expect(p.getByRole("button", { name: "管理暂停的计划" })).toBeVisible()
  expect(writes.filter((v) => v !== "/api/backup/inspect")).toEqual(["/api/backup/restore"])
})

test("reject stale discard previews and require explicit confirmation for resume files", async ({
  desk: p,
}) => {
  const revision = "a".repeat(64)
  let clears = 0
  await p.route("**/api/storage", (r) =>
    r.fulfill({
      json: {
        groups: { ledger: 120000, quotes: 0, equity: 0, filings: 1000000, research: 0 },
        total: 1120000,
        free: 123456789,
        pending: 1000000,
        syncing: false,
        revision,
      },
    }),
  )
  await p.route("**/api/storage/discard", (r) => {
    clears++
    expect(r.request().postDataJSON()).toEqual({ confirm: true, revision })
    return r.fulfill({ status: 422, json: { error: "财报下载进度已变化，请刷新后重新确认。" } })
  })
  await click(p, "设置与备份")
  await click(p, "存储空间")
  await click(p, "放弃续传")
  await click(p, "保留")
  expect(clears).toBe(0)
  await click(p, "放弃续传")
  await click(p, "确认删除下载进度")
  await expect(p.getByRole("dialog")).toContainText("财报下载进度已变化")
  expect(clears).toBe(1)
})
