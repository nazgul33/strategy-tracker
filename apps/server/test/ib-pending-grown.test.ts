import { describe, test, expect } from 'bun:test'
import { listIbPending } from '../src/domain/ib/pending'
import { A_DAY } from './ib-assumed-fixture'
import { threeDays } from './ib-pending-confirm-fixture'
import { grownHints } from '../src/domain/ib/pending-grown'

const D1 = '2026-12-07' as const
const D2 = '2026-12-08' as const
const fill = (side: 'buy' | 'sell', shares: number, filledOn: typeof D1 | typeof D2, orderPrice: bigint | null) => ({ side, shares, filledOn, orderPrice })
const row = (shares: number, orderPrice: bigint | null = 314_000n) =>
  ({ id: 1, side: 'buy' as const, shares, price: 310_200n, filledOn: D1, orderPrice, dupPrice: null })
const hint = (shares: number, booked: ReturnType<typeof fill>[], orderPrice: bigint | null = 314_000n, marked = true) =>
  grownHints([row(shares, orderPrice)], new Map(marked ? [[1, 310_200n]] : []), booked).get(1) ?? null

describe('grownHints on its own', () => {
  const partials = [fill('buy', 3, D1, 314_000n), fill('buy', 4, D1, 314_000n)]
  test('booked partials of one order add up: a re-read of 10 gets 7', () => {
    expect(hint(10, partials)).toBe(7)
  })
  test('a re-read of 4 or 7 (not more than the sum) gets none', () => {
    expect(hint(4, partials)).toBeNull()
    expect(hint(7, partials)).toBeNull()
  })
  test('fills of another order price, side or date do not count', () => {
    expect(hint(10, [fill('buy', 3, D1, 305_500n)])).toBeNull()
    expect(hint(10, [fill('buy', 3, D1, null)])).toBeNull()
    expect(hint(10, [fill('sell', 3, D1, 314_000n)])).toBeNull()
    expect(hint(10, [fill('buy', 3, D2, 314_000n)])).toBeNull()
    expect(hint(10, [...partials, fill('sell', 5, D1, 314_000n), fill('buy', 5, D2, 314_000n)])).toBe(7)
  })
  test('an unmarked row or one with no known order price gets none', () => {
    expect(hint(10, partials, 314_000n, false)).toBeNull()
    expect(hint(10, partials, null)).toBeNull()
  })
})

async function booked(shares: number, orderPrice: bigint | null) {
  const t = await threeDays()
  await t.f.repos.ibFillRepo.insert({ runId: t.runId, side: 'buy', shares, price: 310_200n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: 'main', orderPrice })
  return t
}

describe('a re-read of a partly booked order', () => {
  test('a re-read with more shares of a booked order gets the grown hint', async () => {
    const t = await booked(4, 314_000n)
    const id = await t.pending({ shares: 10, price: 310_200n, orderPrice: 314_000n, dupPrice: 310_200n })
    const row = (await listIbPending(t.run, t.deps)).find((r) => r.id === id)!
    expect(row.dupPrice).not.toBeNull()
    expect(row.grownFrom).toBe(4)
  })

  test('two booked partials of one order add up in the listed row', async () => {
    const t = await booked(3, 314_000n)
    await t.f.repos.ibFillRepo.insert({ runId: t.runId, side: 'buy', shares: 4, price: 310_200n, fee: 0, filledOn: A_DAY, source: 'capture', orderKind: 'main', orderPrice: 314_000n })
    const id = await t.pending({ shares: 10, price: 310_200n, orderPrice: 314_000n, dupPrice: 310_200n })
    expect((await listIbPending(t.run, t.deps)).find((r) => r.id === id)!.grownFrom).toBe(7)
  })

  test('equal shares do not', async () => {
    const t = await booked(10, 314_000n)
    const id = await t.pending({ shares: 10, price: 310_200n, orderPrice: 314_000n, dupPrice: 310_200n })
    const row = (await listIbPending(t.run, t.deps)).find((r) => r.id === id)
    expect(row?.grownFrom ?? null).toBeNull()
  })

  test('another order price, or fewer shares, do not', async () => {
    const t = await booked(12, 314_000n)
    const fewer = await t.pending({ shares: 10, price: 310_200n, orderPrice: 314_000n, dupPrice: 310_200n })
    const other = await t.pending({ shares: 20, price: 310_200n, orderPrice: 305_500n }, false)
    const rows = await listIbPending(t.run, t.deps)
    expect(rows.filter((r) => [fewer, other].includes(r.id)).map((r) => r.grownFrom)).toEqual([null, null])
  })
})
