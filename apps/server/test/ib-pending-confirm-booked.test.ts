import { describe, test, expect } from 'bun:test'
import { confirmIbPending, listIbPending } from '../src/domain/ib/pending'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { A_DAY, A_START, DAY_ORDERS } from './ib-assumed-fixture'
import { confirmSetup, seenOf, threeDays, books, type ConfirmSetup } from './ib-pending-confirm-fixture'

const labels = async (t: ConfirmSetup) => (await listIbPending(t.run, t.deps)).map((r) => [r.id, r.label])
const captured = async (t: ConfirmSetup) => (await t.f.repos.ibFillRepo.listForRun(t.runId)).filter((f) => f.source === 'capture')

/** 100 shares held; 12-07's close of $30.00 fills both buys of 12: the main one (LOC @ 31.40) and the average one (LOC @ 30.55). */
async function bothBuys(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 100, 315_000n, A_START)
  await t.sent(A_DAY, DAY_ORDERS)
  await t.close(A_DAY, 300_000n)
  return t
}

describe('two rows for the buys of one day: each order is taken once', () => {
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

  test('a third row finds both orders booked and reads already booked once the two are confirmed', async () => {
    const t = await bothBuys()
    const first = await t.pending({ shares: 12, price: 299_000n })
    const second = await t.pending({ shares: 12, price: 299_500n }, false)
    const third = await t.pending({ shares: 12, price: 299_900n }, false)
    expect(await labels(t)).toEqual([[first, 'as-expected'], [second, 'as-expected'], [third, 'not-expected']])
    await confirmIbPending(t.run, first, t.deps, await seenOf(t, first))
    await confirmIbPending(t.run, second, t.deps, await seenOf(t, second))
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

  test('every row is already booked, and its books stay as they were', async () => {
    const { t, exact, bare, before } = await waitingThenBooked()
    expect(await books(t)).toEqual(before)
    const list = await listIbPending(t.run, t.deps)
    expect(list.map((r) => [r.id, r.label, r.order?.kind])).toEqual([[exact, 'already-booked', 'main'], [bare, 'already-booked', 'main']])
    expect((await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')).map((r) => r.id)).toEqual([exact, bare])
  })

  test('an already booked row can still be confirmed by hand, with the kind of its order', async () => {
    const { t, exact } = await waitingThenBooked()
    const fillId = await confirmIbPending(t.run, exact, t.deps, await seenOf(t, exact))
    expect(await t.f.repos.ibFillRepo.get(t.runId, fillId)).toMatchObject({ source: 'capture', orderKind: 'main', orderPrice: 314_000n, shares: 12, filledOn: A_DAY })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, exact))!.status).toBe('confirmed')
  })
})
