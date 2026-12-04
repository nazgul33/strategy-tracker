import { describe, test, expect } from 'bun:test'
import { confirmAllIbPending } from '../src/domain/ib/pending-all'
import { A_DAY, A_START, DAY_ORDERS, order } from './ib-assumed-fixture'
import { confirmSetup } from './ib-pending-confirm-fixture'

const ZEROS = { confirmed: 0, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, skippedSettledByHand: 0, skippedClosedCycle: 0, cycleEnds: null, cycleEndBlocked: null }
const status = async (t: Awaited<ReturnType<typeof confirmSetup>>, id: number) => (await t.f.repos.ibPendingRepo.get(t.runId, id))!.status

describe('"Confirm all" names the fill a refused day failed on', () => {
  test('a row that fails on its own (invalid-price) is named with its code; the others are held by it', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 300_000n)
    const main = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const average = await t.pending({ shares: 12, price: 0n, orderPrice: 305_500n }, false)
    const before = await t.snapshot()
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({
      ...ZEROS, refused: [{ id: main, error: 'ib-confirm-day-held', by: average }, { id: average, error: 'invalid-price' }],
    })
    expect(await t.snapshot()).toEqual(before)
  })

  test('rows that fail on their own (fill-date-in-future) are each named with their code, none is held', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent('2026-12-10', DAY_ORDERS)
    await t.close('2026-12-10', 300_000n)
    const main = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n, filledOn: '2026-12-10' })
    const average = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n, filledOn: '2026-12-10' }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({
      ...ZEROS, refused: [{ id: main, error: 'fill-date-in-future' }, { id: average, error: 'fill-date-in-future' }],
    })
    expect([await status(t, main), await status(t, average)]).toEqual(['pending', 'pending'])
  })

  test('a books failure is named by the shortest refused prefix in storing order', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 40, 315_000n, A_START)
    await t.sent(A_DAY, [
      order('buy', 'loc', 'main', 314_000n, 12), order('sell', 'loc', 'quarter', 300_000n, 25), order('sell', 'limit', 'take-profit', 362_000n, 30),
    ])
    await t.close(A_DAY, 310_000n, 365_000n)
    // Stored in the order: the take-profit sell (before the close), the buy, the quarter sell. 40 - 30 + 12 - 25 is below 0 at the third.
    const quarter = await t.pending({ side: 'sell', shares: 25, price: 310_000n, orderPrice: 300_000n })
    const main = await t.pending({ shares: 12, price: 310_000n, orderPrice: 314_000n }, false)
    const sell = await t.pending({ side: 'sell', shares: 30, price: 362_000n, orderPrice: 362_000n }, false)
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({
      ...ZEROS, refused: [
        { id: sell, error: 'ib-confirm-day-held', by: quarter }, { id: main, error: 'ib-confirm-day-held', by: quarter }, { id: quarter, error: 'ib-negative-shares' },
      ],
    })
    expect([await status(t, quarter), await status(t, main), await status(t, sell)]).toEqual(['pending', 'pending', 'pending'])
  })

  test('a confirmMany that answers null lists every row ib-not-pending with no by', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 100, 315_000n, A_START)
    await t.sent(A_DAY, DAY_ORDERS)
    await t.close(A_DAY, 300_000n)
    const main = await t.pending({ shares: 12, price: 300_000n, orderPrice: 314_000n })
    const average = await t.pending({ shares: 12, price: 300_000n, orderPrice: 305_500n }, false)
    t.f.repos.ibPendingRepo.confirmMany = async () => null
    expect(await confirmAllIbPending(t.run, t.deps)).toEqual({
      ...ZEROS, refused: [{ id: main, error: 'ib-not-pending' }, { id: average, error: 'ib-not-pending' }],
    })
  })
})
