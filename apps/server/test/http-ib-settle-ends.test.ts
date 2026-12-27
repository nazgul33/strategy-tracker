import { describe, expect, it } from 'bun:test'
import { acceptEnd, endsBody } from './ib-accept-end'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { assumedHttp, FRI, TUE_AM_ISO, WED, fillBody } from './ib-assumed-http-fixture'

const NO_END = '000000000000'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)

/**
 * 10 shares booked at $30.00. The orders sent on 12-07 sell them all (7 at the limit of $34.00, 3 at the close of $34.50): the cycle ends on
 * the morning of 12-08. Orders were sent on 12-08 as well, and its close fills the buy of 2.
 */
async function sellOutAndALaterDay() {
  const s = await assumedHttp()
  await s.fill('buy', 10, 300_000n, A_START)
  await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
  await s.close(A_DAY, 345_000n, 350_000n)
  await s.sent(A_NEXT, [order('buy', 'loc', 'main', 340_000n, 2)])
  await s.close(A_NEXT, 330_000n)
  return s
}

describe('"Filled as assumed" that ends the cycle', () => {
  it('answers 409 whose book is the press\'s own days before the end morning; with the flag the record has endedCycle and the days from the end on are left old-cycle', async () => {
    const s = await sellOutAndALaterDay()
    const before = s.stored()
    const asked = {
      status: 409,
      body: endsBody(A_NEXT, 1, [{ date: A_DAY, fills: [{ side: 'sell', kind: 'take-profit', shares: 7, price: '340000' }, { side: 'sell', kind: 'quarter', shares: 3, price: '345000' }] }], [A_NEXT]),
    }
    // A press through the day of the sell-out asks the same as one through the day after it.
    expect(await s.settle(A_DAY)).toEqual(asked)
    expect(await s.settle(A_NEXT)).toEqual(asked)
    expect(s.stored()).toEqual(before)

    const res = await acceptEnd((a) => s.settle(A_NEXT, a))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 2 }], left: [{ date: A_NEXT, flag: 'old-cycle' }] })
    expect(s.f.ib.settles).toMatchObject([{ how: 'assumed', endedCycle: true, fillIds: res.body.fillIds }])
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })

  it('a day before the sell-out that stays assumed is settled with it; only the days from the end morning are left', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(FRI, [order('buy', 'loc', 'main', 320_000n, 1)])
    await s.close(FRI, 310_000n)
    await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 11)])
    await s.close(A_DAY, 345_000n)
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 340_000n, 2)])
    await s.close(A_NEXT, 330_000n)
    const res = await acceptEnd((a) => s.settle(A_NEXT, a))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ date: FRI, fills: 1 }, { date: A_DAY, fills: 1 }], left: [{ date: A_NEXT, flag: 'old-cycle' }] })
    expect(s.f.ib.cycles).toHaveLength(2)
  })

  it('a flagged day before the end refuses the whole press: 422 ib-cycle-end-blocked, nothing booked (where the others were booked before)', async () => {
    const s = await assumedHttp()
    await s.hold(10)
    await s.sent(FRI, [BUY_2])
    await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 10)])
    await s.close(A_DAY, 345_000n)
    expect(await s.flags()).toEqual([[FRI, 'no-close'], [A_DAY, null]])
    const before = s.stored()
    const blocked = { status: 422, body: { error: 'ib-cycle-end-blocked', endsOn: A_NEXT, seq: 1, days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] } }
    expect(await s.settle(A_DAY)).toEqual(blocked)
    expect(await s.settle(A_DAY, { acceptCycleEnd: NO_END })).toEqual(blocked)
    expect(s.stored()).toEqual(before)
  })
})

describe('"Edit and book" that ends the cycle', () => {
  /** 10 shares; a buy of 2 is assumed filled on 12-04 and a sell of 2 on 12-07, so that the sell of 10 booked for 12-08 sells them out. */
  async function openDaysBefore() {
    const s = await assumedHttp()
    await s.hold(10)
    await s.sent(FRI, [BUY_2])
    await s.close(FRI, 310_000n)
    await s.sent(A_DAY, [order('sell', 'moc', 'quarter', null, 2)])
    await s.close(A_DAY, 310_000n)
    await s.sent(A_NEXT, [order('sell', 'moc', 'quarter', null, 10)])
    await s.close(A_NEXT, 345_000n)
    return s
  }
  const lines = [fillBody('sell', 10, '34.5', A_NEXT, 'quarter')]

  it('of the sell-out day with open assumed days before it: 409 lists their fills; with the flag all are booked in one record', async () => {
    const s = await openDaysBefore()
    const before = s.stored()
    expect(await s.settleByHand(A_NEXT, lines)).toEqual({
      status: 409,
      body: endsBody(WED, 1, [
        { date: FRI, fills: [{ side: 'buy', kind: 'main', shares: 2, price: '310000' }] },
        { date: A_DAY, fills: [{ side: 'sell', kind: 'quarter', shares: 2, price: '310000' }] },
      ]),
    })
    expect(s.stored()).toEqual(before)

    const res = await acceptEnd((a) => s.settleByHand(A_NEXT, lines, a))
    expect(res.status).toBe(201)
    expect(s.f.ib.fills.map((f) => [f.filledOn, f.source, f.side, f.shares])).toEqual([
      [A_START, 'manual', 'buy', 10], [FRI, 'assumed', 'buy', 2], [A_DAY, 'assumed', 'sell', 2], [A_NEXT, 'manual', 'sell', 10],
    ])
    expect(res.body.ids).toEqual([s.f.ib.fills[3]!.id])
    expect(s.marks()).toEqual([[A_NEXT, 'manual'], [FRI, 'assumed'], [A_DAY, 'assumed']])
    expect(s.f.ib.settles).toMatchObject([{ how: 'manual', endedCycle: true, fillIds: [s.f.ib.fills[1]!.id, s.f.ib.fills[2]!.id, s.f.ib.fills[3]!.id] }])
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
  })
})

describe('a settle that ends no cycle', () => {
  it('writes a record with endedCycle false, for both settles', async () => {
    const s = await assumedHttp()
    await s.hold(10)
    await s.sent(FRI, [BUY_2])
    await s.close(FRI, 310_000n)
    await s.sent(A_DAY, [BUY_2])
    await s.close(A_DAY, 310_000n)
    expect((await s.settle(FRI)).status).toBe(200)
    expect((await s.settleByHand(A_DAY, [])).status).toBe(201)
    expect(s.f.ib.settles).toMatchObject([{ how: 'assumed', endedCycle: false }, { how: 'manual', endedCycle: false }])
    expect(s.f.ib.cycles).toHaveLength(1)
  })
})

describe('a settle into an ended cycle', () => {
  it('answers 422 ib-cycle-closed and writes nothing, "Edit and book" with no fills included', async () => {
    const s = await assumedHttp(TUE_AM_ISO)
    await s.hold(10)
    await s.sent(A_DAY, [BUY_2])
    await s.close(A_DAY, 310_000n)
    // An accepted end whose morning the order day has not reached: the cycle is locked meanwhile.
    await s.f.repos.ibSettledDayRepo.settle(s.runId, { cycleId: s.f.ib.cycles[0]!.id, how: 'close', endedCycle: true }, [], [])
    const before = s.stored()
    const closed = { status: 422, body: { error: 'ib-cycle-closed' } }
    expect(await s.settleByHand(A_DAY, [])).toEqual(closed)
    expect(await s.settle(A_DAY)).toEqual(closed)
    expect(s.stored()).toEqual(before)
  })

  it('"Edit and book" with an invalid fill body answers the body error, not ib-cycle-closed, and writes nothing', async () => {
    const s = await assumedHttp(TUE_AM_ISO)
    await s.hold(10)
    await s.sent(A_DAY, [BUY_2])
    await s.close(A_DAY, 310_000n)
    await s.f.repos.ibSettledDayRepo.settle(s.runId, { cycleId: s.f.ib.cycles[0]!.id, how: 'close', endedCycle: true }, [], [])
    const before = s.stored()
    expect(await s.settleByHand(A_DAY, [{ side: 'hold', shares: 1, price: '31' }])).toEqual({ status: 422, body: { error: 'invalid-side' } })
    expect(await s.settleByHand(A_DAY, 'buy')).toEqual({ status: 422, body: { error: 'invalid-body' } })
    expect(s.stored()).toEqual(before)
  })
})
