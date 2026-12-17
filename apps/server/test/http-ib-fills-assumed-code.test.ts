import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { FRI, SETTLE_FIRST, assumedHttp, fillBody, refused } from './ib-assumed-http-fixture'

const BUY_2 = [order('buy', 'loc', 'main', 314_000n, 2)]

/** 10 shares booked at $30.00, and orders sent on the Friday. */
async function tenHeld() {
  const s = await assumedHttp()
  await s.fill('buy', 10, 300_000n, A_START)
  await s.sent(FRI, BUY_2)
  return s
}

// The booked entries always pass their checks on their own: no booked fill rests on an assumed one. A write that only an assumed fill
// would carry is refused, and the code tells the owner to settle the assumed day first.
describe('the code of an IB write that the booked entries alone refuse', () => {
  it('a fill typed after a booked sell-out that an earlier assumed buy outlives answers ib-settle-first', async () => {
    const s = await tenHeld()
    // The Friday's close fills the buy of 2: 12 shares are shown. The sell of 10 typed for 12-07 empties the booked holding.
    await s.close(FRI, 310_000n)
    expect((await s.addFill(fillBody('sell', 10, '32', A_DAY, 'quarter'))).status).toBe(201)
    expect((await s.books()).shares).toBe(2)
    expect(s.f.ib.cycles).toHaveLength(1)
    // By the booked fills the cycle ended on the morning of 12-08; with the assumed buy it did not.
    const before = s.stored()
    expect(await s.addFill(fillBody('buy', 1, '31', A_NEXT, 'main'))).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    // Once the buy of the Friday is booked, the same fill is taken.
    expect((await s.addFill(fillBody('buy', 2, '31', FRI, 'main'))).status).toBe(201)
    expect((await s.addFill(fillBody('buy', 1, '31', A_NEXT, 'main'))).status).toBe(201)
    expect((await s.books()).shares).toBe(3)
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('a sell-out typed while an earlier day is flagged is refused with ib-cycle-end-blocked, with or without the flag', async () => {
    const s = await tenHeld()
    // No close is stored for the Friday: that day is flagged, and the cycle would end on the morning of 12-08 with that day unbooked.
    expect(await s.flags()).toEqual([[FRI, 'no-close']])
    const before = s.stored()
    const blocked = { status: 422, body: { error: 'ib-cycle-end-blocked', endsOn: A_NEXT, seq: 1, days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] } }
    expect(await s.addFill(fillBody('sell', 10, '32', A_DAY, 'quarter'))).toEqual(blocked)
    expect(await s.addFill({ ...fillBody('sell', 10, '32', A_DAY, 'quarter'), acceptCycleEnd: '000000000000' })).toEqual(blocked)
    expect(s.stored()).toEqual(before)
  })

  it('a sell of shares only an earlier assumed buy holds answers ib-settle-first', async () => {
    const s = await assumedHttp()
    // Nothing is booked. 12-07: the close of $31.02 fills the first buy of 12.
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await s.close(A_DAY, 310_200n)
    expect((await s.books()).shares).toBe(12)
    const before = s.stored()
    expect(await s.addFill(fillBody('sell', 5, '32', A_NEXT, 'quarter'))).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    // More than the assumed buy holds: the assumed fill does not help, and the own code stands.
    expect(await s.addFill(fillBody('sell', 13, '32', A_NEXT, 'quarter'))).toEqual(refused('ib-negative-shares'))
    expect(s.stored()).toEqual(before)
    // Once the buy is booked, the sell is taken.
    expect((await s.addFill(fillBody('buy', 12, '31.02', A_DAY, 'main'))).status).toBe(201)
    expect((await s.addFill(fillBody('sell', 5, '32', A_NEXT, 'quarter'))).status).toBe(201)
    expect((await s.books()).shares).toBe(7)
  })

  it('an edit and a delete that only an assumed fill would carry answer ib-settle-first', async () => {
    const s = await tenHeld()
    await s.close(FRI, 310_000n)
    const { id: buyId } = (await s.addFill(fillBody('buy', 3, '31', A_DAY, 'main'))).body
    const { id: sellId } = (await s.addFill(fillBody('sell', 12, '32', A_NEXT, 'quarter'))).body
    expect((await s.books()).shares).toBe(10 + 2 + 3 - 12)
    // The booked fills hold 13 shares before the sell; the assumed buy of the Friday makes them 15.
    const before = s.stored()
    expect(await s.editFill(sellId, fillBody('sell', 14, '32', A_NEXT, 'quarter'))).toEqual(SETTLE_FIRST)
    expect(await s.editFill(sellId, fillBody('sell', 16, '32', A_NEXT, 'quarter'))).toEqual(refused('ib-negative-shares'))
    // Without the booked buy of 3 the sell of 12 rests on the assumed buy: 10 + 2 - 12.
    expect(await s.deleteFill(buyId)).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
  })

  it('a sell-out that needs the buys of the day not counted yet answers ib-negative-shares-uncounted', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 2)])
    const before = s.stored()
    expect(await s.addFill(fillBody('sell', 12, '32', A_NEXT, 'quarter'))).toEqual(refused('ib-negative-shares-uncounted'))
    // A sell dated before that day keeps its own code.
    expect(await s.addFill(fillBody('sell', 12, '32', A_DAY, 'quarter'))).toEqual(refused('ib-negative-shares'))
    expect(s.stored()).toEqual(before)
  })

  it('"Edit and book" on the day not counted yet answers the plain ib-negative-shares: the write itself settles that day', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 314_000n, 2)])
    const before = s.stored()
    expect(await s.settleByHand(A_NEXT, [fillBody('sell', 12, '32', A_NEXT, 'quarter')])).toEqual(refused('ib-negative-shares'))
    expect(s.stored()).toEqual(before)
  })
})
