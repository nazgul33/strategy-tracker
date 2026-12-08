import { describe, expect, it } from 'bun:test'
import { acceptEnd } from './ib-accept-end'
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
    expect(s.marks()).toEqual([])
    expect(await s.flags()).toEqual([])
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('an assumed sell-out on a later day never refuses a write', async () => {
    const s = await assumedSellOut()
    // Booked for 12-08, after the assumed end of the cycle. Seeded through the repo: the route refuses that fill once the close of 12-07 is
    // stored; the state arises when that close is stored after the fill was typed.
    await s.fill('buy', 2, 340_000n, A_NEXT)
    // A "fix shares and price" on the split hold (from Monday 12-07, so that the answer dated the Friday before covers it), with exactly what the
    // run holds that morning (10 at $30.00): 12-07 is a later day, so the end its assumed sells imply is not held against the fill of 12-08.
    await s.splitHold(A_DAY)
    expect((await s.addCorrection({ kind: 'manual', effectiveOn: FRI, shares: 10, avgPrice: '30' })).status).toBe(201)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(10 - 10 + 2)
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('a take-profit fill is not refused when the assumed buy of its own day keeps the cycle alive', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    // The Friday's close fills a sell of 3: 7 shares are shown.
    await s.sent(FRI, [order('sell', 'moc', 'quarter', null, 3)])
    await s.close(FRI, 312_000n)
    // 12-07: the close of $31.00 fills the buy of 2; the high of $33.00 does not reach the take-profit of 7 at $34.00.
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 2), order('sell', 'limit', 'take-profit', 340_000n, 7)])
    await s.close(A_DAY, 310_000n, 330_000n)
    expect((await s.addFill(fillBody('buy', 1, '31', A_NEXT, 'main'))).status).toBe(201)
    expect((await s.books()).shares).toBe(10 - 3 + 2 + 1)
    // The take-profit filled after hours. It does not settle 12-07, so that day's assumed buy still counts: 10 - 3 - 7 + 2 = 2 shares are
    // held on the morning of 12-08. Without that buy the sells would empty the holding before the fill booked for 12-08.
    expect((await s.addFill(fillBody('sell', 7, '34', A_DAY, 'take-profit'))).status).toBe(201)
    expect(await s.flags()).toEqual([[FRI, null], [A_DAY, null]])
    expect((await s.books()).shares).toBe(10 - 3 - 7 + 2 + 1)
    expect(s.marks()).toEqual([])
    expect(s.f.ib.cycles).toHaveLength(1)
  })

  it('an assumed fill dated after an assumed end never refuses a write; a booked fill dated after it is refused', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    // The Friday's close sells all 10, and the close of 12-07 fills a buy of 2 sent before the Friday's close was stored.
    await s.sent(FRI, [order('sell', 'moc', 'quarter', null, 10)])
    await s.close(FRI, 312_000n)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 2)])
    await s.close(A_DAY, 310_000n)
    expect(await s.flags()).toEqual([[FRI, null], [A_DAY, null]])
    // A fill typed for 12-08 would be booked after the end the Friday's assumed sells imply.
    const before = s.stored()
    expect(await s.addFill(fillBody('buy', 1, '31', A_NEXT, 'main'))).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    // A split dated 12-08 puts no booked fill after that end: the assumed buy of 12-07 is not held against it.
    expect((await s.enterSplit({ effectiveOn: A_NEXT, ratioNum: 2, ratioDen: 1 })).status).toBe(201)
    expect(await s.flags()).toEqual([[FRI, null], [A_DAY, null]])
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
    const res = await acceptEnd((a) => s.addFill({ ...fillBody('sell', 3, '34.6', A_DAY, 'quarter'), fee: '0.08', ...a }))
    expect(res.status).toBe(201)
    expect(s.marks()).toEqual([])
    expect(await s.flags()).toEqual([])
    const bookedCash = CASH_HOLDING + 23_870 - 17 + 10_380 - 8
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: A_NEXT, openFillId: res.body.id, poolCents: 1_000_000, surplusCents: bookedCash - 1_000_000 })
    expect(await s.books()).toMatchObject({ shares: 0, cashCents: 1_000_000 })
  })
})
