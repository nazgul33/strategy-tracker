import { describe, expect, test } from 'bun:test'
import { ensureCycle } from '../src/domain/ib/cycles'
import type { IbRefPriceRow } from '../src/domain/ib/repo-types'
import { splitJumpOf } from '../src/domain/ib/split-check'
import { A_NEXT, assumedKit, assumedRun, DAY_ORDERS, A_DAY } from './ib-assumed-fixture'
import { addIbRun, IB_PREV, IB_TODAY, ibFill, noneCorrection, seedCloses } from './ib-day-fixture'
import { makeFakes } from './http-fakes'

const ref = (price: bigint, source: IbRefPriceRow['source'] = 'premarket'): IbRefPriceRow => ({ ticker: 'TQQQ', tradeDate: IB_TODAY, price, source })

interface Setup { shares?: number; close?: bigint; correction?: boolean; provider?: boolean; owner?: boolean }

/** A run on TQQQ since 2026-12-01 with 10 shares bought at 100.0000 and the last close of the day before the order day, read on the order day. */
async function read(o: Setup = {}) {
  const f = makeFakes()
  const runId = await addIbRun(f, 'TQQQ', 'Tq', '2026-12-01')
  if (o.shares !== 0) await ibFill(f, runId, 'buy', o.shares ?? 10, 1_000_000n, '2026-12-02')
  await seedCloses(f, 'TQQQ', [[IB_PREV, o.close ?? 1_000_000n]])
  if (o.correction) await noneCorrection(f, runId, IB_TODAY)
  if (o.provider) await f.repos.priceSplitRepo.record({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 }, [], null)
  if (o.owner) await f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: IB_TODAY, numerator: 2, denominator: 1 })
  const { parts, morning } = await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, IB_TODAY)
  return { parts, morning }
}

describe('splitJumpOf', () => {
  test('a stored premarket 505_000n on the order day is a 2-for-1 jump', async () => {
    const { parts, morning } = await read()
    expect(morning).toMatchObject({ lastClose: 1_000_000n, books: { shares: 10 } })
    expect(splitJumpOf(parts, ref(505_000n), morning, IB_TODAY, IB_TODAY)).toEqual({ ratioNum: 2, ratioDen: 1, lastClose: 1_000_000n, price: 505_000n })
    expect(splitJumpOf(parts, ref(3_000_000n), morning, IB_TODAY, IB_TODAY)).toEqual({ ratioNum: 1, ratioDen: 3, lastClose: 1_000_000n, price: 3_000_000n })
  })

  test.each([
    ['a non-cash correction dated today', { correction: true }, ref(505_000n), IB_TODAY],
    ['a provider\'s split recorded for today (the stored closes are already refreshed)', { provider: true, close: 500_000n }, ref(505_000n), IB_TODAY],
    ['an owner\'s split recorded for today', { owner: true }, ref(505_000n), IB_TODAY],
    ['a last-close reference row', {}, ref(505_000n, 'last-close'), IB_TODAY],
    ['a plan day that is not today', {}, ref(505_000n), '2026-12-09'],
    ['no shares on the morning', { shares: 0 }, ref(505_000n), IB_TODAY],
    ['a move inside no band (1_010_000n)', {}, ref(1_010_000n), IB_TODAY],
    ['no stored reference', {}, null, IB_TODAY],
  ] as const)('no jump: %s', async (_name, setup: Setup, storedRef, today) => {
    const { parts, morning } = await read(setup)
    expect(splitJumpOf(parts, storedRef, morning, IB_TODAY, today)).toBeNull()
  })

  test('an owner\'s split recorded for today converts the pre-split close: lastClose reads 500_000n and 505_000n is no jump, with the row absent it is', async () => {
    const without = await read()
    expect(without.morning.lastClose).toBe(1_000_000n)
    expect(splitJumpOf(without.parts, ref(505_000n), without.morning, IB_TODAY, IB_TODAY)).not.toBeNull()
    const split = await read({ owner: true })
    expect(split.morning.lastClose).toBe(500_000n)
    expect(splitJumpOf(split.parts, ref(505_000n), split.morning, IB_TODAY, IB_TODAY)).toBeNull()
  })

  test('a provider\'s split recorded for today leaves the stored close as it is, which the recorder\'s refresh has adjusted already: 500_000n, no jump', async () => {
    const split = await read({ provider: true, close: 500_000n })
    expect(split.morning.lastClose).toBe(500_000n)
    expect(splitJumpOf(split.parts, ref(505_000n), split.morning, IB_TODAY, IB_TODAY)).toBeNull()
  })

  test('a cash correction dated today is no answer: the jump stands', async () => {
    const { morning } = await read()
    const cash = { id: 1, runId: 1, kind: 'cash' as const, effectiveOn: IB_TODAY, ratioNum: null, ratioDen: null, shares: null, avgPrice: null, amountCents: 100, note: null, createdAt: 'x' }
    expect(splitJumpOf({ corrections: [cash] }, ref(505_000n), morning, IB_TODAY, IB_TODAY)).toMatchObject({ ratioNum: 2, ratioDen: 1 })
  })

  test('shares that come only from an assumed fill count: a jump', async () => {
    const f = makeFakes()
    const runId = await assumedRun(f)
    const k = assumedKit(f, runId)
    await k.sent(A_DAY, DAY_ORDERS)
    await k.close(A_DAY, 310_000n)
    const { parts, morning } = await ensureCycle((await f.repos.ibRunRepo.get(runId))!, f.repos, A_NEXT)
    expect(parts.fills).toEqual([])
    expect(morning.books.shares).toBeGreaterThan(0)
    expect(splitJumpOf(parts, { ticker: 'TQQQ', tradeDate: A_NEXT, price: 155_000n, source: 'premarket' }, morning, A_NEXT, A_NEXT))
      .toEqual({ ratioNum: 2, ratioDen: 1, lastClose: 310_000n, price: 155_000n })
  })
})
