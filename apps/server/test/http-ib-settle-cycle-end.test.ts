import { describe, expect, it } from 'bun:test'
import { acceptEnd, endsBody } from './ib-accept-end'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { assumedHttp, FRI } from './ib-assumed-http-fixture'

/**
 * 10 shares booked at $30.00 and the cycle's $10,000 pool. The orders sent on 12-07 sell them all, and that day's close of $34.50 with a high of
 * $35.00 fills both (7 at the limit of $34.00 and 3 at the close): the cycle ends on the morning of 12-08. Orders were sent on 12-08 as well,
 * from before the sell-out was visible, and the buy of 2 among them fills at that day's close of $33.00.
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

describe('IB "Filled as assumed" at the end of a cycle', () => {
  it('the fixture: both days are assumed, and the cycle waits', async () => {
    const s = await sellOutAndALaterDay()
    expect(await s.flags()).toEqual([[A_DAY, null], [A_NEXT, null]])
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.books()).shares).toBe(2)
  })

  it('a press through the later day settles the days before the end and leaves the later day as an old-cycle day', async () => {
    const s = await sellOutAndALaterDay()
    const res = await acceptEnd((a) => s.settle(A_NEXT, a))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 2 }], left: [{ date: A_NEXT, flag: 'old-cycle' }] })
    expect(res.body.fillIds).toHaveLength(2)
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    // Cycle 2 is open from the end morning, with the pool and the books of the sold-out cycle.
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: A_NEXT, poolCents: 1_000_000 })
    expect(await s.books()).toMatchObject({ shares: 0, cashCents: 1_000_000 })
    // The day left is an old-cycle day of cycle 2 and counts no fill.
    expect(await s.flags()).toEqual([[A_NEXT, 'old-cycle']])
    expect(s.f.ib.fills.filter((f) => f.filledOn === A_NEXT)).toEqual([])
  })

  it('a press through the day of the sell-out gives the same cycle', async () => {
    const s = await sellOutAndALaterDay()
    const before = s.stored()
    expect(await s.settle(A_DAY)).toEqual({
      status: 409,
      body: endsBody(A_NEXT, 1, [{ date: A_DAY, fills: [{ side: 'sell', kind: 'take-profit', shares: 7, price: '340000' }, { side: 'sell', kind: 'quarter', shares: 3, price: '345000' }] }], [A_NEXT]),
    })
    expect(s.stored()).toEqual(before)
    const res = await acceptEnd((a) => s.settle(A_DAY, a))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 2 }], left: [] })
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: A_NEXT })
    expect(await s.flags()).toEqual([[A_NEXT, 'old-cycle']])
    expect(await s.books()).toMatchObject({ shares: 0, cashCents: 1_000_000 })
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

  it('a press where no cycle ends is as before', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 340_000n, 2)])
    await s.close(A_DAY, 330_000n)
    await s.sent(A_NEXT, [order('buy', 'loc', 'main', 340_000n, 2)])
    await s.close(A_NEXT, 330_000n)
    const res = await s.settle(A_NEXT)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 1 }, { date: A_NEXT, fills: 1 }], left: [] })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.books()).shares).toBe(14)
  })
})
