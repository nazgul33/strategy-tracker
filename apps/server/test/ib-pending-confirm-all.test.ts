import { describe, test, expect } from 'bun:test'
import { ibBooks } from '@st/strategies/infinite-buying'
import { confirmAllIbPending, listIbPending } from '../src/domain/ib/pending'
import { sliceOf } from '../src/domain/ib/slice'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS, latestCycle, order } from './ib-assumed-fixture'
import { confirmSetup, threeDays, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'

const ZEROS = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0 }
const labels = async (t: ConfirmSetup) => (await listIbPending(t.run, t.deps)).map((r) => [r.id, r.label])
const statusOf = async (t: ConfirmSetup, id: number) => (await t.f.repos.ibPendingRepo.get(t.runId, id))!.status
const booked = (t: ConfirmSetup) => t.f.repos.ibFillRepo.listForRun(t.runId)

/** The books the readers show: the booked fills plus the assumed fills that count. */
async function books(t: ConfirmSetup) {
  const p = await t.partsAt(WED)
  const slice = sliceOf(p, latestCycle(p))
  const b = ibBooks(slice.cycle, slice.fills, slice.corrections)
  return { shares: b.shares, avg: b.avg, cashCents: b.cashCents }
}

describe('confirmAllIbPending', () => {
  test('books the rows labelled as expected and leaves the others, with their counts', async () => {
    const t = await threeDays()
    // 12-09 has orders and no stored close yet.
    await t.sent(WED, DAY_ORDERS)
    const asExpected = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const differs = await t.pending({ shares: 10, price: 305_000n, orderPrice: 305_500n }, false)
    const notExpected = await t.pending({ side: 'sell', shares: 3, price: 315_000n }, false)
    const marked = await t.pending({ shares: 5, price: 320_000n, filledOn: A_NEXT, dupPrice: 320_000n }, false)
    const undated = await t.pending({ shares: 7, price: 320_000n, filledOn: A_NEXT, dateRead: false }, false)
    const notChecked = await t.pending({ shares: 4, price: 310_000n, filledOn: WED }, false)
    expect((await labels(t)).map(([, l]) => l).sort()).toEqual(['as-expected', 'differs', 'not-checked', 'not-expected', 'not-expected', 'not-expected'])
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ confirmed: 1, refused: [], skippedDuplicates: 1, skippedUndated: 1, skippedLabel: 3 })
    expect(await statusOf(t, asExpected)).toBe('confirmed')
    for (const id of [differs, notExpected, marked, undated, notChecked]) expect(await statusOf(t, id)).toBe('pending')
    expect(await booked(t)).toHaveLength(2)
    expect((await booked(t)).at(-1)).toMatchObject({ source: 'capture', side: 'buy', shares: 12, orderKind: 'main', orderPrice: 314_000n, filledOn: A_DAY })
  })

  test('a row that is not expected is never booked by confirm all', async () => {
    const t = await threeDays()
    const id = await t.pending({ side: 'sell', shares: 3, price: 315_000n })
    const differs = await t.pending({ shares: 10, price: 305_000n, orderPrice: 305_500n }, false)
    const none = await t.pending({ shares: 5, price: 320_000n, filledOn: '2026-12-04' }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, skippedLabel: 3 })
    for (const row of [id, differs, none]) expect(await statusOf(t, row)).toBe('pending')
    expect(await booked(t)).toHaveLength(1)
    expect(t.f.captureImages).toHaveLength(1)
  })

  test('books by day, oldest first, and the take-profit fill before the close fills of its day', async () => {
    const t = await threeDays()
    // 12-07: the main buy fills at the close and the take-profit limit sell fills at its price (the high reached it).
    await t.close(A_DAY, 310_200n, 365_000n)
    const before = await books(t)
    expect(before.shares).toBe(100 + 12 - 75)
    // The buy has the lower id: only the order of booking puts the sell first.
    const buy = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const tp = await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n }, false)
    expect(await labels(t)).toEqual([[buy, 'as-expected'], [tp, 'as-expected']])
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    const fills = (await booked(t)).filter((f) => f.source === 'capture')
    expect(fills.map((f) => [f.side, f.orderKind])).toEqual([['sell', 'take-profit'], ['buy', 'main']])
    expect(fills[0]!.id).toBeLessThan(fills[1]!.id)
    expect(await books(t)).toEqual(before)
    expect(t.f.ib.settled).toEqual([])
  })

  test('an earlier day is booked before a later one whatever the ids, so a sell that needs the earlier buy goes in', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 310_200n)
    await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 112)])
    await t.close(A_NEXT, 320_000n)
    const later = await t.pending({ side: 'sell', shares: 112, price: 320_000n, filledOn: A_NEXT })
    const earlier = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    const fills = (await booked(t)).filter((f) => f.source === 'capture')
    expect(fills.map((f) => [f.filledOn, f.side])).toEqual([[A_DAY, 'buy'], [A_NEXT, 'sell']])
    expect([await statusOf(t, later), await statusOf(t, earlier)]).toEqual(['confirmed', 'confirmed'])
  })

  test('a refused row is listed with its code and the rest is booked', async () => {
    const t = await threeDays()
    // Orders were sent for 12-10 and a close is stored: the row is as expected, but it is dated after today.
    await t.sent('2026-12-10', DAY_ORDERS)
    await t.close('2026-12-10', 310_200n)
    const future = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, filledOn: '2026-12-10' })
    const ok = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    const res = await confirmAllIbPending(t.run, t.deps)
    expect(res).toEqual({ ...ZEROS, confirmed: 1, refused: [{ id: future, error: 'fill-date-in-future' }] })
    expect(await statusOf(t, ok)).toBe('confirmed')
    expect(await statusOf(t, future)).toBe('pending')
  })

  test('a row decided while the run goes on is refused as ib-not-pending and the rest is booked', async () => {
    const t = await threeDays()
    await t.close(A_DAY, 310_200n, 365_000n)
    const tp = await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const buy = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    // The owner rejects the buy after the list was read, between the two confirms.
    const confirm = t.f.repos.ibPendingRepo.confirm
    t.f.repos.ibPendingRepo.confirm = async (runId, id, fill) => {
      const res = await confirm(runId, id, fill)
      await t.f.repos.ibPendingRepo.reject(t.runId, buy)
      return res
    }
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 1, refused: [{ id: buy, error: 'ib-not-pending' }] })
    expect(await statusOf(t, tp)).toBe('confirmed')
    expect(await statusOf(t, buy)).toBe('rejected')
  })

  test('an error that is not a refusal stops the run and the rows booked before it stay booked', async () => {
    const t = await threeDays()
    await t.close(A_DAY, 310_200n, 365_000n)
    const tp = await t.pending({ side: 'sell', shares: 75, price: 362_000n, orderPrice: 362_000n })
    const buy = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n }, false)
    const confirm = t.f.repos.ibPendingRepo.confirm
    let calls = 0
    t.f.repos.ibPendingRepo.confirm = async (runId, id, fill) => {
      if (++calls === 2) throw new Error('db down')
      return confirm(runId, id, fill)
    }
    await expect(confirmAllIbPending(t.run, t.deps)).rejects.toThrow('db down')
    expect(await statusOf(t, tp)).toBe('confirmed')
    expect(await statusOf(t, buy)).toBe('pending')
  })

  test('with nothing waiting it answers zeros', async () => {
    const t = await threeDays()
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual(ZEROS)
    expect(await booked(t)).toHaveLength(1)
  })

  test('two waiting rows for one order: the marked one is left, and stays left by a second confirm all', async () => {
    const t = await threeDays()
    const first = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const second = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n, dupPrice: 310_200n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 1, skippedDuplicates: 1 })
    expect(await statusOf(t, first)).toBe('confirmed')
    // The order now has a booked fill: the second row is for an order already booked, and it is marked as well.
    expect(await labels(t)).toEqual([[second, 'already-booked']])
    // A marked row is counted as marked, whatever its label: it is never booked without the owner's own confirm.
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, skippedDuplicates: 1 })
    expect(await statusOf(t, second)).toBe('pending')
    expect(await booked(t)).toHaveLength(2)
  })
})
