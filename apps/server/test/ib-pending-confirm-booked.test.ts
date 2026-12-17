import { describe, test, expect } from 'bun:test'
import { listIbPending } from '../src/domain/ib/pending'
import { settleAsAssumed } from '../src/domain/ib/settle'
import { A_DAY } from './ib-assumed-fixture'
import { bookRow, pressTools } from './ib-confirm-checked-fixture'
import { bothBuys, threeDays, books, type ConfirmSetup } from './ib-pending-confirm-fixture'

const labels = async (t: ConfirmSetup) => (await listIbPending(t.run, t.deps)).map((r) => [r.id, r.label])
const captured = async (t: ConfirmSetup) => (await t.f.repos.ibFillRepo.listForRun(t.runId)).filter((f) => f.source === 'capture')

describe('two rows for the buys of one day: each order is taken once', () => {
  test('two rows booked one press at a time do the same', async () => {
    const t = await bothBuys()
    const first = await t.pending({ shares: 12, price: 299_000n })
    const second = await t.pending({ shares: 12, price: 299_500n }, false)
    await bookRow(t, first)
    // The main order has its fill: the second row is on the average order now, not on the main one again.
    expect((await listIbPending(t.run, t.deps))[0]).toMatchObject({ id: second, label: 'as-expected', order: { kind: 'average' } })
    await bookRow(t, second)
    expect((await captured(t)).map((f) => f.orderKind)).toEqual(['main', 'average'])
  })

  test('a third row finds both orders booked and reads already booked once the two are confirmed', async () => {
    const t = await bothBuys()
    const first = await t.pending({ shares: 12, price: 299_000n })
    const second = await t.pending({ shares: 12, price: 299_500n }, false)
    const third = await t.pending({ shares: 12, price: 299_900n }, false)
    expect(await labels(t)).toEqual([[first, 'as-expected'], [second, 'as-expected'], [third, 'not-expected']])
    await bookRow(t, first)
    await bookRow(t, second)
    expect(await labels(t)).toEqual([[third, 'already-booked']])
  })
})

describe('rows that wait while their day is booked', () => {
  /** Two rows wait for 12-07 (the main buy of 12, assumed filled at the close of $31.02), then the day is booked with "Filled as assumed". */
  async function waitingThenBooked() {
    const t = await threeDays()
    const exact = await t.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    const bare = await t.pending({ shares: 12, price: 310_200n }, false)
    expect(await labels(t)).toEqual([[exact, 'as-expected'], [bare, 'differs']])
    const before = await books(t)
    const res = await settleAsAssumed(t.run, A_DAY, t.deps)
    expect(res.days).toEqual([{ date: A_DAY, fills: 1 }])
    return { t, exact, bare, before }
  }

  test('the exact row is already booked, the bare one takes the free average order; the books stay as they were', async () => {
    const { t, exact, bare, before } = await waitingThenBooked()
    expect(await books(t)).toEqual(before)
    const list = await listIbPending(t.run, t.deps)
    expect(list.map((r) => [r.id, r.label, r.order?.kind])).toEqual([[exact, 'already-booked', 'main'], [bare, 'differs', 'average']])
    expect((await t.f.repos.ibPendingRepo.listForRun(t.runId, 'pending')).map((r) => r.id)).toEqual([exact, bare])
  })

  test('an already booked row with the booked fill\'s own order price is cleared by the press, and nothing is booked twice', async () => {
    const { t, exact } = await waitingThenBooked()
    expect((await pressTools(t).press({})).days[0]).toMatchObject({ status: 'done', booked: 0, cleared: 1 })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, exact))!.status).toBe('confirmed')
    expect(await captured(t)).toEqual([])
  })
})
