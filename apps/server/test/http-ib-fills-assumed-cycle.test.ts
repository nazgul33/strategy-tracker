import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, A_START, order } from './ib-assumed-fixture'
import { FRI, SETTLE_FIRST, assumedHttp, fillBody } from './ib-assumed-http-fixture'

/** The $10,000 pool less the 10 shares bought at $30.00. */
const CASH_HOLDING = 1_000_000 - 30_000

/**
 * 10 shares booked at $30.00. The orders sent on 12-07 sell them all, and that day's close of $34.50 with a high of $35.00 fills both:
 * 7 at the limit of $34.00 and 3 at the close. The cycle then looks ended on the morning of 12-08, and it waits.
 */
async function assumedSellOut() {
  const s = await assumedHttp()
  await s.fill('buy', 10, 300_000n, A_START)
  await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
  await s.close(A_DAY, 345_000n, 350_000n)
  return s
}

describe('IB fills typed next to an assumed sell-out', () => {
  it('a fill dated after an assumed sell-out answers ib-settle-first', async () => {
    const s = await assumedSellOut()
    expect((await s.books()).shares).toBe(0)
    const before = s.stored()
    expect(before.cycles).toHaveLength(1)
    // The booked fills alone do not end the cycle; with the assumed sells of 12-07 it ends on the morning of 12-08, before this fill.
    expect(await s.addFill(fillBody('buy', 2, '34', A_NEXT, 'main'))).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null]])
  })

  it('a fill dated the day of the assumed sell-out is taken: it settles that day', async () => {
    const s = await assumedSellOut()
    expect((await s.addFill(fillBody('buy', 2, '34', A_DAY, 'main'))).status).toBe(201)
    expect((await s.books()).shares).toBe(12)
    expect(s.marks()).toEqual([[A_DAY, 'fill']])
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('an assumed sell-out on a later day never refuses a write', async () => {
    const s = await assumedSellOut()
    // Booked for 12-08, as when the close of 12-07 is stored late: a buy of 2 after the assumed end of the cycle.
    await s.fill('buy', 2, 340_000n, A_NEXT)
    // A deposit dated the Friday before: 12-07 is a later day, so the end its assumed sells imply is not held against the fill of 12-08.
    expect((await s.addCorrection({ kind: 'cash', effectiveOn: FRI, amountCents: 10_000 })).status).toBe(201)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(10 - 10 + 2)
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('typing the fills of an assumed sell-out opens the next cycle', async () => {
    const s = await assumedSellOut()
    // The take-profit fill alone settles nothing: the sell of 3 is still assumed, and the cycle still waits.
    expect((await s.addFill({ ...fillBody('sell', 7, '34.1', A_DAY, 'take-profit'), fee: '0.17' })).status).toBe(201)
    expect(s.marks()).toEqual([])
    expect(s.f.ib.cycles).toHaveLength(1)
    expect((await s.books()).shares).toBe(0)
    // The second fill settles the day; the cycle is sold out by booked fills and the next one opens on its end morning.
    const res = await s.addFill({ ...fillBody('sell', 3, '34.6', A_DAY, 'quarter'), fee: '0.08' })
    expect(res.status).toBe(201)
    expect(s.marks()).toEqual([[A_DAY, 'fill']])
    const bookedCash = CASH_HOLDING + 23_870 - 17 + 10_380 - 8
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: A_NEXT, openFillId: res.body.id, poolCents: 1_000_000, surplusCents: bookedCash - 1_000_000 })
    expect(await s.books()).toMatchObject({ shares: 0, cashCents: 1_000_000 })
  })
})
