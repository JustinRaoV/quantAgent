import { test as original, expect, type Page } from "@playwright/test"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { constants } from "node:fs"
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { setTimeout as delay } from "node:timers/promises"

export const test = original.extend<{
  allocation: boolean
  populated: boolean
  legacyBook: boolean
  desk: Page
  monthly: boolean
  cache: boolean
  markets: boolean
  screener: boolean
  equity: boolean
  financial: boolean
  optimization: boolean
}>({
  allocation: [false, { option: true }],
  optimization: [false, { option: true }],
  financial: [false, { option: true }],
  equity: [false, { option: true }],
  screener: [false, { option: true }],
  markets: [false, { option: true }],
  monthly: [true, { option: true }],
  cache: [false, { option: true }],
  populated: [false, { option: true }],
  legacyBook: [false, { option: true }],
  desk: async (
    {
      page,
      populated,
      legacyBook,
      monthly,
      cache,
      markets,
      screener,
      equity,
      financial,
      optimization,
      allocation,
    },
    provide,
  ) => {
    const dir = await mkdtemp(path.join(tmpdir(), "qa-test-"))
    if (allocation) {
      try {
        await publicStudy(dir)
      } catch (e) {
        await rm(dir, { force: true, recursive: true })
        throw e
      }
    }
    if (cache) await seedCache(dir, markets)
    const cwd = path.resolve(import.meta.dirname, "../..")
    const server = spawn(
      path.join(cwd, process.platform === "win32" ? ".venv/Scripts/python.exe" : ".venv/bin/python"),
      [
        "-m",
        optimization
          ? "tests.optimization_seed"
          : financial
            ? "tests.financial_seed"
            : equity
              ? "tests.equity_seed"
              : screener
                ? "tests.screen_seed"
                : populated
                  ? "tests.populated"
                  : legacyBook
                    ? "tests.legacy_book"
                    : "quantagent",
        "--port",
        "0",
        "--no-open",
      ],
      {
        cwd,
        env: { ...process.env, QUANTAGENT_HOME: dir, QUANTAGENT_NO_MODEL: "1", QUANTAGENT_LOCAL_URL: "" },
        stdio: "ignore",
      },
    )
    const closed = once(server, "close")
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(error.message))
    const filename = path.join(dir, ".access.json")
    try {
      await expect
        .poll(
          async () => {
            if (server.exitCode !== null || server.signalCode)
              throw Error("隔离服务提前退出，请检查 Python 环境和测试数据")
            return readFile(filename).then(
              () => true,
              () => false,
            )
          },
          { timeout: 15000, intervals: [50, 100, 250], message: "等待隔离的 Python 服务就绪" },
        )
        .toBe(true)
      const { port, token } = JSON.parse(await readFile(filename, "utf-8"))
      const origin = "http://127.0.0.1:" + port
      const reply = await page.request.post(origin + "/api/session/link", {
        headers: { Authorization: "Bearer " + token },
        data: {},
      })
      expect(reply.ok()).toBe(true)
      await page.goto(origin + "/#ticket=" + (await reply.json()).ticket)
      await expect(page.getByRole("heading", { name: "行情与估值", exact: true })).toBeVisible()
      if (allocation) {
        await page.getByRole("button", { name: "资产配置", exact: true }).click()
        await expect(page.getByRole("heading", { name: "资产配置", exact: true })).toBeVisible()
      }
      expect(new URL(page.url()).hash).toBe("")
      if (!markets && !allocation)
        await page.getByRole("button", { name: monthly ? "月度调仓" : "策略工作台", exact: true }).click()
      await provide(page)
      expect(errors).toEqual([])
      await expect(page.locator("#warning")).toBeEmpty()
    } finally {
      server.kill("SIGTERM")
      await Promise.race([
        closed,
        delay(3000).then(() => {
          if (server.exitCode === null && server.signalCode === null) server.kill("SIGKILL")
        }),
      ])
      await rm(dir, { force: true, recursive: true })
    }
  },
})
export const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).first()
export const click = async (p: Page, name: string) => {
  if (
    ["月度调仓", "账户持仓", "投资研究", "投资记录"].includes(name) &&
    (await button(p, "更多页面").isVisible()) &&
    !(await button(p, name).isVisible())
  )
    await button(p, "更多页面").click()
  await button(p, name).click()
}
export const field = (p: Page, name: string) => p.getByLabel(name, { exact: true }).first()
export const closed = (p: Page) => expect(p.getByRole("dialog")).toHaveCount(0)

// The public-data suite uses the same blank home as all other tests. Never copy a user database.
async function publicStudy(dir: string) {
  const src = process.env.QA_PUBLIC_STUDY!
  const copy = (name: string) =>
    copyFile(path.join(src, name), path.join(dir, name), constants.COPYFILE_FICLONE)
  for (const [scope, files] of [
    ["equity", ["panel.bin"]],
    ["fundamentals", ["capital.bin", "disclosures.bin"]],
  ] as const) {
    const current = scope + "/current"
    const id = (await readFile(path.join(src, current), "utf8")).trim()
    if (!/^[a-f0-9]{64}$/.test(id)) throw Error("公共数据指针无效")
    const base = scope + "/" + id
    await mkdir(path.join(dir, base), { recursive: true, mode: 0o700 })
    for (const f of ["manifest.json", ...files]) await copy(base + "/" + f)
    await copy(current)
  }
  await mkdir(path.join(dir, "factor-research"), { mode: 0o700 })
  await copy("factor-research/allocation.report")
  if (process.env.QA_CYCLE_STUDY) {
    const rel = "cycle-study/research.json"
    await mkdir(path.join(dir, "cycle-study"), { mode: 0o700 })
    await copyFile(
      path.join(process.env.QA_CYCLE_STUDY, rel),
      path.join(dir, rel),
      constants.COPYFILE_FICLONE,
    )
  }
}

// Deterministic, private test quotes. Never built or copied into an installation.
async function seedCache(folder: string, markets: boolean) {
  const dir = path.join(folder, "history")
  await mkdir(dir, { mode: 0o700 })
  const codes = ["510300.SH", "510500.SH", "511010.SH", "512890.SH", "513100.SH", "518880.SH", "159915.SZ"]
  const market = path.join(folder, "market")
  if (markets) {
    codes.push("513300.SH", "159941.SZ")
    await mkdir(market, { mode: 0o700 })
  }
  const clock = new Date()
  const end = Date.UTC(clock.getUTCFullYear(), clock.getUTCMonth(), clock.getUTCDate())
  for (const [j, symbol] of codes.entries()) {
    const bars = []
    for (let i = 0; i < 2900; i++) {
      const d = new Date(end - (2900 - i) * 86400000)
      if ([0, 6].includes(d.getUTCDay())) continue
      const price = (2 + j / 3) * (1 + i / 7500 + 0.17 * Math.cos((i + j * 13) / (21 + j)))
      bars.push({
        day: d.toISOString().slice(0, 10),
        open: price.toFixed(3),
        close: (price + 0.02 * Math.sin(i)).toFixed(3),
        ...(markets
          ? { low: (price - 0.025).toFixed(3), high: (price + 0.025).toFixed(3), volume: String(110000 + i) }
          : {}),
      })
    }
    if (markets) await seedIndicators(market, symbol, j, bars, clock.toISOString())
    await writeFile(
      path.join(dir, symbol + ".json"),
      JSON.stringify({
        name: markets ? "测试ETF" + symbol.slice(0, 6) : "测试用 ETF " + symbol,
        symbol,
        bars,
        fetched: clock.toISOString(),
        dividends:
          markets && symbol === "513300.SH"
            ? [
                { ex: bars.at(-6)!.day, pay: bars.at(-3)!.day, cash: "0.012" },
                {
                  ex: new Date(end + 3 * 86400000).toISOString().slice(0, 10),
                  pay: new Date(end + 4 * 86400000).toISOString().slice(0, 10),
                  cash: "0.020",
                },
              ]
            : [],
        splits: [],
      }),
      { mode: 0o600 },
    )
  }
}

async function seedIndicators(
  dir: string,
  symbol: string,
  j: number,
  bars: { day: string; open: string; close: string; high?: string; low?: string }[],
  fetched: string,
) {
  const write = async (key: string, row: object) =>
    writeFile(path.join(dir, key + ".json"), JSON.stringify({ fetched, ...row }), { mode: 0o600 })
  const last = bars.at(-1)!
  const ndx = ["513100.SH", "513300.SH", "159941.SZ"].includes(symbol)
  const tracker = ndx
    ? "纳斯达克100指数"
    : symbol === "518880.SH"
      ? "黄金9999"
      : symbol === "511010.SH"
        ? "上证5年期国债指数"
        : "测试指数"
  await write("profile-" + symbol, {
    symbol,
    tracker,
    full: "测试基金" + symbol,
    kind: ndx ? "指数型-海外股票" : "ETF",
    manager: "测试管理人",
    fee: (0.2 + j / 20).toFixed(2),
    custody: "0.1",
    size: "25",
    size_day: last.day,
  })
  if (ndx)
    await write("stocks-" + symbol, {
      symbol,
      day: "2025-09-30",
      stocks: [
        { code: "ABC", name: "测试甲", weight: (5 + j / 10).toFixed(2) },
        { code: "F" + j, name: "测试" + j, weight: "1.23" },
      ],
    })
  const observations = bars
    .slice(-280, ndx ? -1 : undefined)
    .map((b, i) => ({ day: b.day, value: (+b.close / (1 + j / 100 + i / 12000)).toFixed(4) }))
  await write("nav-" + symbol, { symbol, values: observations })
  await write("notices-" + symbol, {
    symbol,
    items: ndx ? [{ day: last.day, title: "测试基金溢价风险提示", code: "AN2026010112345678" }] : [],
  })
  await write("quote-" + symbol, {
    symbol,
    at: last.day + "T16:15:00+08:00",
    price: last.close,
    previous: bars.at(-2)!.close,
    open: last.open,
    high: last.high,
    low: last.low,
    amount: (Number(last.close) * 10000).toFixed(2),
    lots: 100,
    iopv: (Number(last.close) / 1.1).toFixed(4),
  })
  if (j !== 0) return
  const series = (v: number) =>
    bars.slice(-250).map((b, i) => ({ day: b.day, value: (v + Math.cos(i / 50)).toFixed(2) }))
  const pe = series(20),
    pb = series(4)
  await write("reference-NDX", {
    key: "NDX",
    day: last.day,
    pe: pe.at(-1)!.value,
    pb: pb.at(-1)!.value,
    pe_rank: "60.01",
    pb_rank: "35.00",
    dividend: "1.23",
  })
  await write("history-NDX", { key: "NDX", pe, pb })
  for (const key of ["UST", "CGB5Y", "AU9999", "USDCNY"]) {
    const base = key === "UST" ? 3 : key === "CGB5Y" ? 1 : key === "AU9999" ? 666 : 7
    const n = key === "UST" || key === "CGB5Y" ? 6 : 1
    const points = bars.slice(-240, -1).map((b, i) => ({
      day: b.day,
      values: Array.from({ length: n }, (_, t) => (base + t / 10 + i / 1000).toFixed(3)),
    }))
    await write("macro-" + key, { key, points })
  }
}
