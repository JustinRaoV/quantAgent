import { expect, test } from "@playwright/test"
import { readSequence } from "../src/core/reads"

test("only the latest read for the current workspace may update its view", () => {
  const portfolio = readSequence()
  const lab = readSequence()
  const first = lab.begin()
  const other = portfolio.begin()
  const refreshed = lab.begin()
  expect(first()).toBe(false)
  expect(refreshed()).toBe(true)
  // A navigation or a local edit invalidates outstanding results, including errors.
  lab.invalidate()
  expect(refreshed()).toBe(false)
  expect(other()).toBe(true)
  expect(lab.begin()()).toBe(true)
  expect(first()).toBe(false)
})
