import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, order } from './ib-assumed-fixture'
import { FRI, WED, assumedHttp, refused, sellAtClose, type AssumedHttp } from './ib-assumed-http-fixture'

const WED_2 = '2026-12-02'
const THU_3 = '2026-12-03'
const buyAtClose = (shares: number) => [order('buy', 'loc', 'main', 314_000n, shares)]
const figures = async (s: AssumedHttp) => {
  const d = await s.detail()
  return { books: d.books, orders: d.plan.orders }
}
/** The flagged days as a reader sees them, in the shape of the answer's `left`. */
const flagged = async (s: AssumedHttp) => (await s.flags()).filter(([, flag]) => flag !== null).map(([date, flag]) => ({ date, flag }))

/**
 * 100 shares booked, and a sell of 50 booked for 12-07. Assumed: sells of 60 on 12-02 and of 35 on 12-03, a buy of 20 on the Friday and a
 * sell of 40 on 12-08. The two early sells give way: 100 + 20 - 50 - 40 = 30 shares are shown.
 * With the Friday's buy the sell of 12-02 fits (100 - 60 + 20 - 50 = 10), but not next to the sell of 12-08, which counts.
 */
async function twoMisfits() {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(WED_2, sellAtClose(60))
  await s.close(WED_2, 312_000n)
  await s.sent(THU_3, sellAtClose(35))
  await s.close(THU_3, 312_000n)
  await s.sent(FRI, buyAtClose(20))
  await s.close(FRI, 310_200n)
  await s.fill('sell', 50, 311_000n, A_DAY, 'quarter')
  await s.sent(A_NEXT, sellAtClose(40))
  await s.close(A_NEXT, 312_000n)
  return s
}

describe('IB "Filled as assumed" and the days it leaves', () => {
  it('the fixture: the two early sells are misfits and 30 shares are shown', async () => {
    const s = await twoMisfits()
    expect(await s.flags()).toEqual([[WED_2, 'misfit'], [THU_3, 'misfit'], [FRI, null], [A_NEXT, null]])
    expect((await s.books()).shares).toBe(30)
  })

  it('a press that would change what a day it leaves counts for answers ib-settle-flagged-first', async () => {
    const s = await twoMisfits()
    const before = s.stored()
    // With the Friday's buy booked and 12-08 still assumed, the fit starts from other facts: the sell of 12-02 would count (10 shares
    // left) and the sell of 12-08 would give way. The press books one day and would move the books from 30 shares to 10.
    expect(await s.settle(FRI)).toEqual(refused('ib-settle-flagged-first'))
    expect(await s.settle(A_DAY)).toEqual(refused('ib-settle-flagged-first'))
    expect(s.stored()).toEqual(before)
    expect((await s.books()).shares).toBe(30)
  })

  it('the days left keep their flags, and the answer names exactly the days still flagged', async () => {
    const s = await twoMisfits()
    const before = await figures(s)
    // Through 12-08 the sell of 40 is booked too: neither early sell fits next to it, before the press and after it.
    const res = await s.settle(A_NEXT)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ date: FRI, fills: 1 }, { date: A_NEXT, fills: 1 }], left: [{ date: WED_2, flag: 'misfit' }, { date: THU_3, flag: 'misfit' }] })
    expect(await s.flags()).toEqual([[WED_2, 'misfit'], [THU_3, 'misfit']])
    expect(res.body.left).toEqual(await flagged(s))
    expect(s.marks()).toEqual([[FRI, 'assumed'], [A_NEXT, 'assumed']])
    expect(await figures(s)).toEqual(before)
  })

  it('once the flagged days are booked by hand, the press is taken', async () => {
    const s = await twoMisfits()
    expect((await s.settleByHand(WED_2, [])).status).toBe(201)
    expect((await s.settleByHand(THU_3, [])).status).toBe(201)
    const before = await figures(s)
    expect((await s.settle(FRI)).body).toMatchObject({ days: [{ date: FRI, fills: 1 }], left: [] })
    expect(await s.flags()).toEqual([[A_NEXT, null]])
    expect(await figures(s)).toEqual(before)
  })

  it('a day that counts only with a later assumed day is booked with it, and no figure changes', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(FRI, sellAtClose(95))
    await s.close(FRI, 312_000n)
    await s.sent(A_DAY, sellAtClose(80))
    await s.close(A_DAY, 312_000n)
    await s.sent(A_NEXT, buyAtClose(20))
    await s.close(A_NEXT, 310_200n)
    await s.fill('sell', 30, 311_000n, WED, 'quarter')
    // The sell of 12-07 counts with the buy of 12-08 (100 - 80 + 20 - 30 = 10); the Friday's sell of 95 fits with neither.
    expect(await s.flags()).toEqual([[FRI, 'misfit'], [A_DAY, null], [A_NEXT, null]])
    const before = await figures(s)
    expect(before.books.shares).toBe(10)
    const res = await s.settle(A_NEXT)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 1 }, { date: A_NEXT, fills: 1 }], left: [{ date: FRI, flag: 'misfit' }] })
    expect(await s.flags()).toEqual([[FRI, 'misfit']])
    expect(res.body.left).toEqual(await flagged(s))
    expect(await figures(s)).toEqual(before)
  })

  it('a later day that stays assumed counts what it counted: its fills are only numbered anew', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(FRI, sellAtClose(10))
    await s.close(FRI, 312_000n)
    await s.sent(A_DAY, buyAtClose(12))
    await s.close(A_DAY, 310_200n)
    await s.close(A_NEXT, 320_000n)
    const before = await figures(s)
    expect(before.orders.length).toBeGreaterThan(0)
    expect((await s.settle(FRI)).body).toMatchObject({ days: [{ date: FRI, fills: 1 }], left: [] })
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect(await figures(s)).toEqual(before)
  })
})
