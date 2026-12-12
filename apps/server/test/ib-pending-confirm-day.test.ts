import { describe, test, expect } from 'bun:test'
import { confirmIbPending, listIbPending, listIbPendingDays } from '../src/domain/ib/pending'
import { confirmAllIbPending } from '../src/domain/ib/pending-all'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { codeOf, confirmSetup, seenOf, ZEROS, type ConfirmSetup } from './ib-pending-confirm-fixture'

const FRIDAY = '2026-12-04'
const status = async (t: ConfirmSetup, id: number) => (await t.f.repos.ibPendingRepo.get(t.runId, id))!.status
const booked = (t: ConfirmSetup) => t.f.repos.ibFillRepo.listForRun(t.runId)

/**
 * 50 shares booked. 12-04 is assumed: its close fills a main buy of 60. 12-07 is assumed: a main buy of 12 and a take-profit sell of 100 both fill.
 * The shown shares are 50 + 60 + 12 - 100 = 22. The rows of 12-07 are the buy (the lower id) and the sell, both as expected.
 */
async function twoOpenDays() {
  const t = await confirmSetup()
  await t.fill('buy', 50, 315_000n, A_START)
  await t.sent(FRIDAY, [order('buy', 'loc', 'main', 320_000n, 60)])
  await t.close(FRIDAY, 310_000n)
  await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'limit', 'take-profit', 362_000n, 100)])
  await t.close(A_DAY, 310_200n, 365_000n)
  const buy = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
  const sell = await t.pending({ side: 'sell', shares: 100, price: 362_000n, orderPrice: 362_000n }, false)
  return { t, buy, sell }
}

describe('"Confirm all" books a day whole or not at all', () => {
  test('a refusal inside a day leaves the day as it was: the buy is not booked without the sell', async () => {
    const { t, buy, sell } = await twoOpenDays()
    expect(await t.shares()).toBe(22)
    const before = await t.snapshot()
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({
      ...ZEROS, refused: [{ id: sell, error: 'ib-settle-first' }, { id: buy, error: 'ib-confirm-day-held', by: sell }],
    })
    expect(await t.snapshot()).toEqual(before)
    expect(await t.shares()).toBe(22)
    expect(await t.days()).toEqual([[FRIDAY, null], [A_DAY, null]])
    expect([await status(t, buy), await status(t, sell)]).toEqual(['pending', 'pending'])
    expect(await booked(t)).toHaveLength(1)
  })

  test('a day that refuses does not stop a later day that passes', async () => {
    const { t, buy, sell } = await twoOpenDays()
    await t.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 12)])
    await t.close(A_NEXT, 310_200n)
    const later = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, filledOn: A_NEXT }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({
      ...ZEROS, confirmed: 1, refused: [{ id: sell, error: 'ib-settle-first' }, { id: buy, error: 'ib-confirm-day-held', by: sell }],
    })
    expect([await status(t, buy), await status(t, sell), await status(t, later)]).toEqual(['pending', 'pending', 'confirmed'])
    expect((await booked(t)).map((f) => [f.filledOn, f.side, f.shares])).toEqual([[A_START, 'buy', 50], [A_NEXT, 'buy', 12]])
  })

  test('a press that commits between the first read and the day\'s hold leaves the rows unbooked: they are read again and counted as skipped', async () => {
    const { t, buy, sell } = await twoOpenDays()
    const listForRun = t.f.repos.ibPendingRepo.listForRun
    let first = true
    t.f.repos.ibPendingRepo.listForRun = async (runId, st) => {
      const rows = await listForRun(runId, st)
      if (first) {
        first = false
        await settleAsAssumed(t.run, A_DAY, t.deps)
      }
      return rows
    }
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, skippedDuplicates: 2 })
    t.f.repos.ibPendingRepo.listForRun = listForRun
    expect([await status(t, buy), await status(t, sell)]).toEqual(['pending', 'pending'])
    expect((await booked(t)).map((f) => [f.filledOn, f.side, f.shares, f.source])).toEqual([
      [A_START, 'buy', 50, 'manual'], [FRIDAY, 'buy', 60, 'assumed'], [A_DAY, 'sell', 100, 'assumed'], [A_DAY, 'buy', 12, 'assumed'],
    ].sort((a, b) => (a[0]! < b[0]! ? -1 : a[0]! > b[0]! ? 1 : 0)))
    expect(await t.shares()).toBe(22)
    expect((await listIbPending(t.run, t.deps)).map((r) => [r.id, r.label])).toEqual([[buy, 'already-booked'], [sell, 'already-booked']])
  })

  // The day is decided inside its hold of the lock: a settle that arrives while the day is being read there waits for the hold, and then finds
  // the day booked. With the rows chosen from a read made outside the lock, the settle would get in first and the rows be booked on top of it.
  test('a "Filled as assumed" press that arrives while a day is being read waits for the day: every fill is booked once', async () => {
    const { t, buy, sell } = await twoOpenDays()
    await settleAsAssumed(t.run, FRIDAY, t.deps)
    const listForRun = t.f.repos.ibPendingRepo.listForRun
    let reads = 0
    let settle: ReturnType<typeof settleAsAssumed> | undefined
    t.f.repos.ibPendingRepo.listForRun = async (runId, st) => {
      const rows = await listForRun(runId, st)
      // The first read is the press's own, for the dates; the second is the day's, under the lock.
      if (++reads === 2) settle = settleAsAssumed(t.run, A_DAY, t.deps)
      return rows
    }
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    t.f.repos.ibPendingRepo.listForRun = listForRun
    expect(settle).toBeDefined()
    expect((await settle!).days).toEqual([])
    expect([await status(t, buy), await status(t, sell)]).toEqual(['confirmed', 'confirmed'])
    expect((await booked(t)).map((f) => [f.filledOn, f.side, f.shares, f.source])).toEqual([
      [A_START, 'buy', 50, 'manual'], [FRIDAY, 'buy', 60, 'assumed'], [A_DAY, 'sell', 100, 'capture'], [A_DAY, 'buy', 12, 'capture'],
    ])
    expect(await t.shares()).toBe(22)
  })

  test('two fills of one day that pass only together are both booked: a buy that needs the cash of the day\'s sell', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 300, 330_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 50), order('sell', 'loc', 'quarter', 300_000n, 100)])
    await t.close(A_DAY, 310_000n)
    const buy = await t.pending({ shares: 50, price: 310_000n, orderPrice: 314_000n })
    const sell = await t.pending({ side: 'sell', shares: 100, price: 310_000n, orderPrice: 300_000n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    expect((await booked(t)).filter((f) => f.source === 'capture').map((f) => [f.side, f.orderKind])).toEqual([['buy', 'main'], ['sell', 'quarter']])
    expect([await status(t, buy), await status(t, sell)]).toEqual(['confirmed', 'confirmed'])
  })

  test('two fills of one day that pass only together: a take-profit sell that needs the shares of the day\'s buy', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 50, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 60), order('sell', 'limit', 'take-profit', 362_000n, 100)])
    await t.close(A_DAY, 310_000n, 365_000n)
    const buy = await t.pending({ shares: 60, price: 310_000n, orderPrice: 314_000n })
    const sell = await t.pending({ side: 'sell', shares: 100, price: 362_000n, orderPrice: 362_000n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    expect((await booked(t)).filter((f) => f.source === 'capture').map((f) => [f.side, f.orderKind])).toEqual([['sell', 'take-profit'], ['buy', 'main']])
    expect([await status(t, buy), await status(t, sell)]).toEqual(['confirmed', 'confirmed'])
    expect(await t.shares()).toBe(10)
  })
})

describe('the order the fills of "Confirm all" are stored in', () => {
  test('within a day: limit-order fills, then buys, then sells, then id', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [
      order('buy', 'loc', 'main', 314_000n, 12), order('buy', 'loc', 'average', 313_000n, 5), order('sell', 'loc', 'quarter', 300_000n, 25),
      order('sell', 'limit', 'take-profit', 362_000n, 75),
    ])
    await t.close(A_DAY, 310_000n, 365_000n)
    // Ids ascend in this order: the quarter sell, the 12-share buy, the take-profit sell, the 5-share buy.
    await t.pending({ side: 'sell', shares: 25, price: 310_000n, orderPrice: 300_000n })
    await t.pending({ shares: 12, price: 310_000n, orderPrice: 314_000n }, false)
    await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n }, false)
    await t.pending({ shares: 5, price: 309_000n, orderPrice: 313_000n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 4 })
    const stored = (await booked(t)).filter((f) => f.source === 'capture')
    expect(stored.map((f) => [f.side, f.orderKind])).toEqual([['sell', 'take-profit'], ['buy', 'main'], ['buy', 'average'], ['sell', 'quarter']])
    expect(stored.map((f) => f.id)).toEqual([...stored.map((f) => f.id)].sort((a, b) => a - b))
  })

  test('across days: an earlier day is stored before a later one, whatever the ids and the ranks of their rows', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await t.close(A_DAY, 310_200n)
    await t.sent(A_NEXT, [order('sell', 'limit', 'take-profit', 362_000n, 105)])
    await t.close(A_NEXT, 320_000n, 365_000n)
    // The later day's row has the lower id and the better rank (a limit order), and its sell needs the earlier day's buy.
    await t.pending({ side: 'sell', shares: 105, price: 362_000n, orderPrice: 362_000n, filledOn: A_NEXT })
    await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    const stored = (await booked(t)).filter((f) => f.source === 'capture')
    expect(stored.map((f) => [f.filledOn, f.side])).toEqual([[A_DAY, 'buy'], [A_NEXT, 'sell']])
    expect(stored[0]!.id).toBeLessThan(stored[1]!.id)
  })
})

describe('the kind a confirm books is the row\'s, labelled with all the day\'s waiting rows', () => {
  test('a row that only differs gives the order to the row that matches it exactly, so a single confirm books it with no kind', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await t.close(A_DAY, 310_200n)
    // Labelled alone, the 7-share row would take the main order (as `differs`); the 12-share row, with the higher id, matches it exactly.
    const odd = await t.pending({ shares: 7, price: 310_200n, orderPrice: 314_000n })
    const exact = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    const seen = await seenOf(t, odd)
    expect(seen).toMatchObject({ label: 'not-expected', kind: null })
    expect(await seenOf(t, exact)).toMatchObject({ label: 'as-expected', kind: 'main' })
    expect(await codeOf(confirmIbPending(t.run, odd, t.deps, { ...seen, label: 'differs', kind: 'main' }))).toBe('ib-pending-changed')
    await confirmIbPending(t.run, odd, t.deps, seen)
    expect((await booked(t)).at(-1)).toMatchObject({ shares: 7, source: 'capture', orderKind: null })
    // With the 7-share row gone, the other one is the day's only waiting row and still matches.
    expect(await seenOf(t, exact)).toMatchObject({ label: 'as-expected', kind: 'main' })
  })
})

describe('the place a day\'s rows are ranked by is the place they are stored with', () => {
  test('a take-profit row of a run that turned LOC after the press began is ranked and stored at the close, after the buy', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 366_000n, 12), order('sell', 'loc', 'take-profit', 362_000n, 75)])
    await t.close(A_DAY, 365_000n)
    // The sell has the lower id, and ranks first only when it is taken as a limit order (before the close).
    await t.pending({ side: 'sell', shares: 75, price: 365_000n, orderPrice: 362_000n })
    await t.pending({ shares: 12, price: 365_000n, orderPrice: 366_000n }, false)
    // The run row the press holds is from before the owner saved the take-profit as LOC; the lock re-reads it.
    t.f.ib.runs.find((r) => r.id === t.runId)!.takeProfitType = 'loc'
    expect(t.run.takeProfitType).toBe('normal')
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    const stored = (await booked(t)).filter((f) => f.source === 'capture')
    expect(stored.map((f) => [f.orderKind, f.dayPart])).toEqual([['main', 'close'], ['take-profit', 'close']])
    expect(stored[0]!.id).toBeLessThan(stored[1]!.id)
  })

  test('a take-profit sell reached before the close is ranked first and stored before the close', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'limit', 'take-profit', 362_000n, 75)])
    await t.close(A_DAY, 310_200n, 365_000n)
    await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    const stored = (await booked(t)).filter((f) => f.source === 'capture')
    expect(stored.map((f) => [f.orderKind, f.dayPart])).toEqual([['take-profit', 'before-close'], ['main', 'close']])
  })
})

describe('a day read alone is the day as the full list shows it', () => {
  test('labels, order and marks of each day are the same', async () => {
    const { t, buy, sell } = await twoOpenDays()
    await t.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 12), order('buy', 'loc', 'average', 305_500n, 12)])
    await t.close(A_NEXT, 300_000n)
    const later = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n, filledOn: A_NEXT }, false)
    const marked = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n, filledOn: A_NEXT, dupPrice: 111_000n }, false)
    const other = await t.pending({ side: 'sell', shares: 3, price: 300_000n, filledOn: A_NEXT }, false)
    await t.fill('buy', 24, 299_000n, A_NEXT)
    const full = await listIbPending(t.run, t.deps)
    expect(full.map((r) => r.id)).toEqual([buy, sell, later, marked, other])
    expect(full.map((r) => r.dupPrice)).toEqual([null, null, 299_000n, 111_000n, null])
    for (const day of [A_DAY, A_NEXT]) {
      expect(await listIbPendingDays(t.run, t.deps, [day])).toEqual(full.filter((r) => r.filledOn === day))
    }
    expect(await listIbPendingDays(t.run, t.deps, [])).toEqual([])
  })
})
