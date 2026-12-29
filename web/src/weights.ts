// Scale in hundredths of a percent. Distribute the residual by largest remainder,
// preserving the relative weights of existing holdings when a slot is added.
export function fit<T extends { weight: number | string }>(items: T[], budget: number): T[] {
  if (!items.length) return []
  const total = items.reduce((n, x) => n + Math.max(0, +x.weight), 0)
  const cents = Math.max(0, Math.round(budget * 100))
  const amounts = items.map((x) =>
    total > 0 && Number.isFinite(total) ? (cents * Math.max(0, +x.weight)) / total : cents / items.length,
  )
  const floors = amounts.map(Math.floor)
  const remaining = cents - floors.reduce((a, b) => a + b, 0)
  amounts
    .map((x, i) => ({ i, remainder: x - floors[i] }))
    .sort((a, b) => b.remainder - a.remainder)
    .slice(0, remaining)
    .forEach(({ i }) => floors[i]++)
  return items.map((t, i) => ({ ...t, weight: floors[i] / 100 }))
}

export function appendWeight<T extends { weight: number | string }>(items: T[], next: T): T[] {
  return fit([...items, { ...next, weight: 100 / Math.max(1, items.length) }], 100)
}
