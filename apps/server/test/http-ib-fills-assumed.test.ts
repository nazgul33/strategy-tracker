import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, DAY_ORDERS, assumedOf } from './ib-assumed-fixture'
import { FRI, SETTLE_FIRST, WED, assumedHttp, fillBody, refused, sellAtClose } from './ib-assumed-http-fixture'

/**
 * 100 shares booked ($6,850 of cash left). 12-07 is assumed: its close of $31.02 fills the main buy of 12 for $372.24 and a fee of 26c, which
 * leaves $6,477.50. 12-08 is assumed with nothing filled: no order sent that day is reached by its close of $32.00.
 */
async function base() {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n)
  await s.sent(A_NEXT, DAY_ORDERS)
  await s.close(A_NEXT, 320_000n)
  return s
}

describe('IB fills typed next to assumed days', () => {
  it('the fixture: 12-07 counts a buy of 12 and 12-08 counts nothing', async () => {
    const s = await base()
    expect(await s.flags()).toEqual([[A_DAY, null], [A_NEXT, null]])
    expect(await s.books()).toMatchObject({ shares: 112, cashCents: 647_750 })
    expect(s.marks()).toEqual([])
  })

  it('a fill typed for an assumed day settles it: the assumed fills stop counting', async () => {
    const s = await base()
    const res = await s.addFill(fillBody('buy', 5, '31', A_DAY, 'main'))
    expect(res.status).toBe(201)
    // The 5 typed, not the 12 assumed and the 5.
    expect(await s.books()).toMatchObject({ shares: 105, cashCents: 685_000 - 15_500 })
    // The fill settles the day by itself: no mark is written.
    expect(s.marks()).toEqual([])
    expect(await s.flags()).toEqual([[A_NEXT, null]])
  })

  it('a fill typed with no order kind settles its day too', async () => {
    const s = await base()
    expect((await s.addFill(fillBody('buy', 5, '31', A_DAY))).status).toBe(201)
    expect((await s.books()).shares).toBe(105)
    expect(s.marks()).toEqual([])
    expect(await s.flags()).toEqual([[A_NEXT, null]])
  })

  it('a take-profit fill leaves the day assumed', async () => {
    const s = await base()
    const res = await s.addFill(fillBody('sell', 75, '36.2', A_DAY, 'take-profit'))
    expect(res.status).toBe(201)
    // The buy of 12 still counts next to the booked sell of 75, and the take-profit order is answered by that fill.
    expect((await s.books()).shares).toBe(100 + 12 - 75)
    expect(s.marks()).toEqual([])
    const day = assumedOf(await s.partsAt(WED)).days[0]!
    expect(day).toMatchObject({ date: A_DAY, flag: null, fills: [{ side: 'buy', shares: 12 }] })
    expect(day.rows.map((r) => [r.order.kind, r.outcome])).toEqual([['main', 'filled'], ['average', 'not-filled'], ['quarter', 'not-filled'], ['take-profit', 'booked']])
  })

  it('deleting the typed fill brings the day\'s assumption back', async () => {
    const s = await base()
    const { id } = (await s.addFill(fillBody('buy', 5, '31', A_DAY, 'main'))).body
    expect(await s.deleteFill(id)).toEqual({ status: 204, body: null })
    expect(s.f.ib.fills).toHaveLength(1)
    // No mark was written, so the day is assumed again with its buy of 12.
    expect(s.marks()).toEqual([])
    expect(await s.flags()).toEqual([[A_DAY, null], [A_NEXT, null]])
    expect(await s.books()).toMatchObject({ shares: 112, cashCents: 647_750 })
    expect((await s.detail()).pendingCount).toBe(1)
  })

  it('a typed fill moved to the day after, and back: neither day is settled for good', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n)
    await s.sent(A_NEXT, DAY_ORDERS)
    await s.close(A_NEXT, 310_000n)
    expect((await s.books()).shares).toBe(124)
    expect((await s.detail()).pendingCount).toBe(2)
    // Monday's buy typed with Tuesday's date: Tuesday is settled by it.
    const { id } = (await s.addFill(fillBody('buy', 12, '31.02', A_NEXT, 'main'))).body
    expect(await s.flags()).toEqual([[A_DAY, null]])
    // The date corrected: Monday is settled by it and Tuesday is assumed again. Nothing was marked.
    expect(await s.editFill(id, fillBody('buy', 12, '31.02', A_DAY, 'main'))).toEqual({ status: 204, body: null })
    expect(s.marks()).toEqual([])
    expect(await s.flags()).toEqual([[A_NEXT, null]])
    expect((await s.books()).shares).toBe(124)
    // Tuesday can be settled on its own: it is an assumed day.
    expect((await s.settleByHand(A_NEXT, [])).status).toBe(201)
    expect((await s.books()).shares).toBe(112)
    // Deleting the fill brings Monday's assumed buy back.
    expect(await s.deleteFill(id)).toEqual({ status: 204, body: null })
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(112)
  })

  it('a sell typed for a later day is checked with the earlier assumed buy', async () => {
    const s = await base()
    const res = await s.addFill(fillBody('sell', 12, '32', A_NEXT, 'quarter'))
    expect(res.status).toBe(201)
    // 12-07 still counts its buy: 100 + 12 - 12. Only the day of the fill is settled.
    expect((await s.books()).shares).toBe(100)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect(s.marks()).toEqual([])
  })

  it('a fill the earlier assumed day makes impossible answers ib-settle-first', async () => {
    const s = await base()
    const before = s.stored()
    // $6,665 for 215 shares: the booked cash of $6,850 pays it, the $6,477.50 left after the assumed buy does not.
    expect(await s.addFill(fillBody('buy', 215, '31', A_NEXT, 'main'))).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null], [A_NEXT, null]])
    // $6,200 for 200 shares fits after the assumed buy.
    expect((await s.addFill(fillBody('buy', 200, '31', A_NEXT, 'main'))).status).toBe(201)
    expect(await s.books()).toMatchObject({ shares: 312, cashCents: 647_750 - 620_000 })
  })

  it('a fill that fails on the booked fills alone keeps its own code', async () => {
    const s = await base()
    const before = s.stored()
    // More than the 100 shares booked and more than the 112 shown.
    expect(await s.addFill(fillBody('sell', 115, '32', A_NEXT, 'quarter'))).toEqual(refused('ib-negative-shares'))
    // More than the booked cash pays, whatever is assumed.
    expect(await s.addFill(fillBody('buy', 230, '31', A_NEXT, 'main'))).toEqual(refused('ib-negative-cash'))
    expect(s.stored()).toEqual(before)
  })

  it('a later day\'s assumed fill never refuses a write', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, sellAtClose(60))
    await s.close(A_DAY, 310_200n)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(40)
    // A sell of 50 dated the Friday before leaves 50 shares: the assumed sell of 60 on 12-07 no longer fits and gives way.
    const res = await s.addFill(fillBody('sell', 50, '31', FRI, 'quarter'))
    expect(res.status).toBe(201)
    expect(await s.flags()).toEqual([[A_DAY, 'misfit']])
    expect((await s.books()).shares).toBe(50)
    expect(s.marks()).toEqual([])
  })

  it('an earlier day that is already a misfit refuses nothing', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    // The sell of 110 sent on the Friday was never possible with 100 shares: that day is a misfit before the write and after it.
    await s.sent(FRI, sellAtClose(110))
    await s.close(FRI, 312_000n)
    expect(await s.flags()).toEqual([[FRI, 'misfit']])
    expect((await s.addFill(fillBody('buy', 5, '31', A_DAY, 'main'))).status).toBe(201)
    expect(await s.flags()).toEqual([[FRI, 'misfit']])
    expect((await s.books()).shares).toBe(105)
  })

  it('moving a fill to an assumed day settles that day, and the day it left is assumed again', async () => {
    const s = await base()
    const { id } = (await s.addFill(fillBody('buy', 5, '31', A_NEXT, 'main'))).body
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(117)
    expect(await s.editFill(id, fillBody('buy', 5, '31', A_DAY, 'main'))).toEqual({ status: 204, body: null })
    // The day it moves to counts the typed fill instead of its assumed buy; the day it left is assumed again.
    expect(s.marks()).toEqual([])
    expect((await s.books()).shares).toBe(105)
    expect(await s.flags()).toEqual([[A_NEXT, null]])
  })

  it('an edit to a take-profit fill settles nothing, and an edit away from it settles the day while the fill stays', async () => {
    const s = await base()
    const { id } = (await s.addFill(fillBody('sell', 75, '36.2', A_DAY, 'take-profit'))).body
    expect(await s.editFill(id, fillBody('sell', 70, '36.2', A_DAY, 'take-profit'))).toEqual({ status: 204, body: null })
    expect(s.marks()).toEqual([])
    expect((await s.books()).shares).toBe(100 + 12 - 70)
    expect(await s.editFill(id, fillBody('sell', 70, '36.2', A_DAY, 'quarter'))).toEqual({ status: 204, body: null })
    expect(s.marks()).toEqual([])
    expect(await s.flags()).toEqual([[A_NEXT, null]])
    expect((await s.books()).shares).toBe(30)
  })
})
