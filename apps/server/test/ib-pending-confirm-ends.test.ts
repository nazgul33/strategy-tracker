import { describe, expect, test } from 'bun:test'
import { IbCycleEndBlockedError, IbCycleEndsError } from '../src/domain/ib/write-errors'
import { confirmIbPending } from '../src/domain/ib/pending'
import { confirmAllIbPending } from '../src/domain/ib/pending-all'
import { settleByHand } from '../src/domain/ib/settle'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { confirmSetup, seenOf, WED, type ConfirmSetup } from './ib-pending-confirm-fixture'
import { nyNow } from './ny-now-fixture'

const THU = '2026-12-03'
const FRI = '2026-12-04'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)
const ACCEPT = { acceptCycleEnd: true as const }

const thrown = async (p: Promise<unknown>): Promise<unknown> => {
  try { await p } catch (e) { return e }
  return null
}

/**
 * 10 shares booked at $31.50. A buy of 2 is assumed filled on 12-03 and a sell of 2 on 12-04; 12-07's buy is not reached. 12-08's orders sell
 * 12 at the close ($34.00): booked, with the two assumed days before it, that ends the cycle on the morning of 12-09.
 */
async function sellOutDay(): Promise<ConfirmSetup> {
  const t = await confirmSetup()
  await t.fill('buy', 10, 315_000n, A_START)
  await t.sent(THU, [BUY_2])
  await t.close(THU, 310_000n)
  await t.sent(FRI, [order('sell', 'moc', 'quarter', null, 2)])
  await t.close(FRI, 310_000n)
  await t.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
  await t.close(A_DAY, 310_000n)
  await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 10)])
  await t.close(A_NEXT, 340_000n)
  return t
}

describe('a confirm that ends the cycle', () => {
  test('answers ib-cycle-ends and the row waits; with the flag the closing is written with the confirm', async () => {
    const t = await sellOutDay()
    const id = await t.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: A_NEXT })
    const before = await t.snapshot()
    const e = await thrown(confirmIbPending(t.run, id, t.deps, await seenOf(t, id)))
    expect(e).toBeInstanceOf(IbCycleEndsError)
    expect(e).toMatchObject({ endsOn: WED, seq: 1, book: [
      { date: THU, fills: [{ side: 'buy', kind: 'main', shares: 2, price: 310_000n }] },
      { date: FRI, fills: [{ side: 'sell', kind: 'quarter', shares: 2, price: 310_000n }] },
      { date: A_DAY, fills: [] },
    ] })
    expect(await t.snapshot()).toEqual(before)
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('pending')

    const fillId = await confirmIbPending(t.run, id, t.deps, await seenOf(t, id), false, ACCEPT)
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('confirmed')
    expect(t.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true }])
    expect(t.f.ib.settles[0]!.fillIds).toHaveLength(2)
    expect(t.f.ib.fills.find((f) => f.id === fillId)).toMatchObject({ source: 'capture', orderKind: 'quarter' })
    expect(t.f.ib.settled.map((d) => [d.tradeDate, d.how])).toEqual([[THU, 'assumed'], [FRI, 'assumed'], [A_DAY, 'assumed']])
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  test('a take-profit sell-out confirmed from a screenshot before the close: 422 sale-before-close; the row waits', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 315_000n, A_START)
    await t.sent(A_DAY, [order('sell', 'limit', 'take-profit', 340_000n, 10)])
    const id = await t.pending({ side: 'sell', shares: 10, price: 340_000n, orderPrice: 340_000n })
    const deps = { repos: t.f.repos, now: nyNow(A_DAY, '11:00') }
    const before = await t.snapshot()
    for (const accept of [undefined, ACCEPT]) {
      const e = await thrown(confirmIbPending(t.run, id, deps, await seenOf({ run: t.run, deps }, id), false, accept))
      expect(e).toBeInstanceOf(IbCycleEndBlockedError)
      expect(e).toMatchObject({ endsOn: A_NEXT, seq: 1, days: [{ date: A_DAY, why: 'sale-before-close' }] })
    }
    expect(await t.snapshot()).toEqual(before)
    expect((await t.f.repos.ibPendingRepo.get(t.runId, id))!.status).toBe('pending')
  })
})

describe('"Confirm all" at the end of a cycle', () => {
  /**
   * 10 shares at $31.50 and a buy row of 2 on 12-03 that ends nothing; 12-04 and 12-07 fill nothing; the sell row of 12 on 12-08 sells every
   * share once the buy is booked.
   */
  async function twoDays() {
    const t = await confirmSetup()
    await t.fill('buy', 10, 315_000n, A_START)
    await t.sent(THU, [BUY_2])
    await t.close(THU, 310_000n)
    await t.sent(FRI, [order('buy', 'loc', 'main', 290_000n, 2)])
    await t.close(FRI, 310_000n)
    await t.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
    await t.close(A_DAY, 310_000n)
    await t.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 12)])
    await t.close(A_NEXT, 340_000n)
    const buy = await t.pending({ side: 'buy', shares: 2, price: 310_000n, filledOn: THU, orderPrice: 320_000n })
    const sell = await t.pending({ side: 'sell', shares: 12, price: 340_000n, filledOn: A_NEXT }, false)
    return { t, buy, sell }
  }

  test('stops before the day that would end the cycle: cycleEnds { date, endsOn, seq, book }, that day\'s rows wait and are not counted', async () => {
    const { t, buy, sell } = await twoDays()
    const res = await confirmAllIbPending(t.run, t.deps)
    expect(res).toEqual({
      confirmed: 1, refused: [], skippedDuplicates: 0, skippedUndated: 0, skippedLabel: 0, skippedSettledByHand: 0, skippedClosedCycle: 0,
      cycleEnds: { date: A_NEXT, endsOn: WED, seq: 1, book: [{ date: FRI, fills: [] }, { date: A_DAY, fills: [] }], token: expect.stringMatching(/^[0-9a-f]{12}$/), leaves: [] },
      cycleEndBlocked: null,
    })
    expect((await t.f.repos.ibPendingRepo.get(t.runId, buy))!.status).toBe('confirmed')
    expect((await t.f.repos.ibPendingRepo.get(t.runId, sell))!.status).toBe('pending')
    expect(t.f.ib.cycles).toHaveLength(1)
    expect(t.f.ib.settles).toEqual([])
  })

  test('with the flag books that day with ruling B\'s days and goes on; a later day that would end the new cycle stops it again', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 300_000n, A_START)
    await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
    await t.close(A_DAY, 340_000n)
    await t.sent(A_NEXT, [order('buy', 'loc', 'main', 310_000n, 10)], { cycleSeq: 2 })
    await t.close(A_NEXT, 300_000n)
    await t.sent(WED, [order('sell', 'moc', 'quarter', null, 10)], { cycleSeq: 2 })
    await t.close(WED, 340_000n)
    const ids = [
      await t.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: A_DAY }),
      await t.pending({ side: 'buy', shares: 10, price: 300_000n, filledOn: A_NEXT, orderPrice: 310_000n }, false),
      await t.pending({ side: 'sell', shares: 10, price: 340_000n, filledOn: WED }, false),
    ]
    // The clock is a day on from the usual one, so that 12-09 is a finished day and the order day is 12-10.
    const deps = { repos: t.f.repos, now: nyNow('2026-12-10', '10:00') }
    const first = await confirmAllIbPending(t.run, deps)
    expect(first).toMatchObject({ confirmed: 0, refused: [], cycleEnds: { date: A_DAY, endsOn: A_NEXT, seq: 1, book: [] } })

    const second = await confirmAllIbPending(t.run, deps, ACCEPT)
    expect(second).toMatchObject({ confirmed: 2, refused: [], cycleEnds: { date: WED, endsOn: '2026-12-10', seq: 2, book: [] }, cycleEndBlocked: null })
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(t.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true }])
    expect((await t.f.repos.ibPendingRepo.get(t.runId, ids[2]!))!.status).toBe('pending')

    const third = await confirmAllIbPending(t.run, deps, ACCEPT)
    expect(third).toMatchObject({ confirmed: 1, cycleEnds: null })
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2, 3])
    expect(t.f.ib.settles).toHaveLength(2)
  })

  test('with the flag a blocked day is refused (ib-cycle-end-blocked, no by), cycleEndBlocked is set, and the flag still books the end once the day is settled', async () => {
    const t = await confirmSetup()
    await t.fill('buy', 10, 315_000n, A_START)
    await t.sent(FRI, [BUY_2])
    await t.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
    await t.close(A_DAY, 340_000n)
    const sell = await t.pending({ side: 'sell', shares: 10, price: 340_000n })
    const before = await t.snapshot()
    const res = await confirmAllIbPending(t.run, t.deps, ACCEPT)
    expect(res.refused).toEqual([{ id: sell, error: 'ib-cycle-end-blocked' }])
    expect(res).toMatchObject({ confirmed: 0, cycleEnds: null, cycleEndBlocked: { date: A_DAY, days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] } })
    expect(await t.snapshot()).toEqual(before)

    await settleByHand(t.run, FRI, { fills: [] }, t.deps)
    const again = await confirmAllIbPending(t.run, t.deps, ACCEPT)
    expect(again).toMatchObject({ confirmed: 1, refused: [], cycleEnds: null, cycleEndBlocked: null })
    expect(t.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })
})
