import { expect, test } from "@playwright/test"
import { decide, selectionTable, walk } from "../src/allocation/selection"
import type { FundedYear, StudyReport } from "../src/allocation/model"

test("annual decisions are independent of listing order and handle exact drawdown thresholds", () => {
  const rates = {
    b: { ending: 107000, max_drawdown: -10 },
    c: { ending: 109000, max_drawdown: -10.000001 },
    d: { ending: 100000, max_drawdown: 0 },
    a: { ending: 107000, max_drawdown: -5 },
  }
  expect(decide(rates, "gain")).toMatchObject({ best: "c", eligible: 4 })
  expect(decide(rates, "defensive")).toMatchObject({ best: "d", eligible: 4 })
  expect(decide(rates, "capped")).toEqual({ best: "a", eligible: 3, tied: ["a", "b"] })
  expect(decide({ c: rates.c }, "capped")).toEqual({ best: null, eligible: 0, tied: [] })
})

function years(): FundedYear[] {
  const date = (m: number) => new Date(Date.UTC(2021, m, 1)).toISOString().slice(0, 10)
  return Array.from({ length: 60 }, (_, i) => ({
    start: date(i),
    end: date(i + 11),
    run_id: "test/" + i,
    return_pct: 0,
    ending: 100000,
    max_drawdown: -2,
    lowest: 98000,
    low_date: date(i),
    principal_loss: 2000,
    first_cash: 0,
    trades: 1,
    cash: 0,
    trade_cost: 5,
  }))
}

test("rolling choice only sees the funded past, purges an entire month and holds the chosen rule fixed", () => {
  const a = years(),
    b = years()
  const report = {
    rows: { b: {}, a: {} },
    sensitivities: { rows: { a: { first_year: a }, b: { first_year: b } } },
  } as unknown as StudyReport
  const run = () => walk(report, "a")
  const change = (i: number, delta: number) => {
    b[i].return_pct = delta
    b[i].ending = 100000 + delta * 1000
  }
  change(46, 6)
  change(47, -8)
  change(58, -12)
  change(59, -17)
  const x = run()
  expect(x).toHaveLength(141)
  expect(x.filter((t) => t.annual && t.rule === "gain").map((t) => t.base.start)).toEqual([
    "2022-12-01",
    "2023-12-01",
    "2024-12-01",
    "2025-12-01",
  ])
  expect(x[0]).toMatchObject({
    from: "2021-01-01",
    until: "2021-12-01",
    base: { start: "2022-02-01" },
    best: "a",
    tied: ["a", "b"],
  })
  expect(x.at(-1)).toMatchObject({ from: "2024-11-01", until: "2025-10-01", best: "b", gap: -17000, rank: 2 })
  expect(x.at(-2)).toMatchObject({ best: "a", range: [83000, 100000] })
  change(59, 20)
  expect(run().map((r) => r.best)).toEqual(x.map((r) => r.best))
  expect(run().at(-1)).toMatchObject({ gap: 20000, rank: 1 })
  const csv = selectionTable(run())
  expect(csv).toHaveLength(142)
  expect(csv.every((row) => row.length === csv[0].length)).toBe(true)
  a[46].max_drawdown = b[46].max_drawdown = -10.01
  expect(run().at(-1)).toMatchObject({ best: null, next: null, gap: 0, rank: null })
  b[15].start = b[14].start
  expect(run()).toEqual([])
  a[15].start = a[14].start
  expect(run()).toEqual([])
  a.pop()
  expect(run()).toEqual([])
})
