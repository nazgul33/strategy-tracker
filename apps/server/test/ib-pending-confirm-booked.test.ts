import { describe, test, expect } from 'bun:test'
import { ibBooks } from '@st/strategies/infinite-buying'
import { confirmIbPending, listIbPending } from '../src/domain/ib/pending'
import { confirmAllIbPending } from '../src/domain/ib/pending-all'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { sliceOf } from '../src/domain/ib/slice'
import { A_DAY, A_NEXT, A_START, DAY_ORDERS, latestCycle, order } from './ib-assumed-fixture'
import { confirmSetup, seenOf, threeDays, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'

const ZEROS = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null }
const labels = async (t: ConfirmSetup) => (await listIbPending(t.run, t.deps)).map((r) => [r.id, r.label])
const captured = async (t: ConfirmSetup) => (await t.f.repos.ibFillRepo.listForRun(t.runId)).filter((f) => f.source === 'capture')

async function books(t: ConfirmSetup) {
  const p = await t.partsAt(WED)
  const slice = sliceOf(p, latestCycle(p))
  const b = ibBooks(slice.cycle, slice.fills, slice.corrections)
  return { shares: b.shares, avg: b.avg, cashCents: b.cashCents }
}

/** 100 shares held; 12-07's close of $30.00 fills both buys of 12: the main one (LOC @ 31.40) and the average one (LOC @ 30.55). */
async function bothBuys(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, DAY_ORDERS)
  await t.close(A_DAY, 300_000n)
  return t
}

describe('two rows for the buys of one day: each order is taken once', () => {
  test('confirm all books two 12-share buys with no order price as main and average', async () => {
    const t = await bothBuys()
    const first = await t.pending({ shares: 12, price: 299_000n })
    const second = await t.pending({ shares: 12, price: 299_500n }, false)
    expect(await labels(t)).toEqual([[first, 'as-expected'], [second, 'as-expected']])
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    expect((await captured(t)).map((f) => [f.price, f.orderKind])).toEqual([[299_000n, 'main'], [299_500n, 'average']])
  })

  test('two single confirms in a row do the same', async () => {
    const t = await bothBuys()
    const first = await t.pending({ shares: 12, price: 299_000n })
    const second = await t.pending({ shares: 12, price: 299_500n }, false)
    await confirmIbPending(t.run, first, t.deps, await seenOf(t, first))
    // The main order has its fill: the second row is on the average order now, not on the main one again.
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ id: second, label: 'as-expected', order: { kind: 'average' } })
    await confirmIbPending(t.run, second, t.deps, await seenOf(t, second))
    expect((await captured(t)).map((f) => f.orderKind)).toEqual(['main', 'average'])
  })

  test('a third row finds both orders booked and is left by confirm all', async () => {
    const t = await bothBuys()
    await t.pending({ shares: 12, price: 299_000n })
    await t.pending({ shares: 12, price: 299_500n }, false)
    const third = await t.pending({ shares: 12, price: 299_900n }, false)
    expect(await labels(t)).toEqual([[expect.any(Number), 'as-expected'], [expect.any(Number), 'as-expected'], [third, 'not-expected']])
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2, skippedLabel: 1 })
    expect(await labels(t)).toEqual([[third, 'already-booked']])
  })
})

describe('rows that wait while their day is booked', () => {
  /** Two rows wait for 12-07 (the main buy of 12, assumed filled at the close of $31.02), then the day is booked with "Filled as assumed". */
  async function waitingThenBooked() {
    const t = await threeDays()
    const exact = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const bare = await t.pending({ shares: 12, price: 310_200n }, false)
    expect(await labels(t)).toEqual([[exact, 'as-expected'], [bare, 'not-expected']])
    const before = await books(t)
    const res = await settleAsAssumed(t.run, A_DAY, t.deps)
    expect(res.days).toEqual([{ date: A_DAY, fills: 1 }])
    return { t, exact, bare, before }
  }

  test('every row is already booked, and confirm all books none of them', async () => {
    const { t, exact, bare, before } = await waitingThenBooked()
    expect(await books(t)).toEqual(before)
    const list = await listIbPending(t.run, t.deps)
    expect(list.map((r) => [r.id, r.label, r.order?.kind])).toEqual([[exact, 'already-booked', 'main'], [bare, 'already-booked', 'main']])
    const fills = await t.f.repos.ibFillRepo.listForRun(t.runId)
    // The exact row equals the booked fill (same day, shares, price and order price): it is also shown as a possible duplicate. The bare row finds
    // that booked fill used up by the exact one, so it is left only for its label.
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, skippedDuplicates: 1, skippedLabel: 1 })
    expect(await t.f.repos.ibFillRepo.listForRun(t.runId)).toEqual(fills)
    expect(await books(t)).toEqual(before)
    expect((await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')).map((r) => r.id)).toEqual([exact, bare])
  })

  test('an already booked row can still be confirmed by hand, with the kind of its order', async () => {
    const { t, exact } = await waitingThenBooked()
    const fillId = await confirmIbPending(t.run, exact, t.deps, await seenOf(t, exact))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ source: 'capture', orderKind: 'main', orderPrice: 314_000n, shares: 12, filledOn: A_DAY })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, exact))!.status).toBe('confirmed')
  })
})

describe('the order of booking with a take-profit that is a limit-on-close order', () => {
  // The run setting only decides the type of the take-profit order the engine sends; the sent orders carry it, so this day is sent that way.
  test('its fill ranks with the sells, after the buys of its day, as the assumption counts it', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    // The close of $30.00 fills the main buy of 12 (LOC @ 31.40) and the take-profit sell of 75 (LOC @ 29.00).
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'loc', 'take-profit', 290_000n, 75)])
    await t.close(A_DAY, 300_000n)
    await t.sent(A_NEXT, DAY_ORDERS)
    await t.close(A_NEXT, 320_000n)
    const before = await books(t)
    // The sell has the lower id: only its rank puts the buy first.
    await t.pending({ side: 'sell', shares: 75, price: 300_000n, orderPrice: 290_000n })
    await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({ ...ZEROS, confirmed: 2 })
    const fills = await captured(t)
    expect(fills.map((f) => [f.side, f.orderKind])).toEqual([['buy', 'main'], ['sell', 'take-profit']])
    expect(fills[0]!.id).toBeLessThan(fills[1]!.id)
    expect(await books(t)).toEqual(before)
  })
})
