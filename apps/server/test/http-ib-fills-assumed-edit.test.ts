import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, DAY_ORDERS } from './ib-assumed-fixture'
import { FRI, SETTLE_FIRST, WED, assumedHttp, fillBody, sellAtClose } from './ib-assumed-http-fixture'

/** 100 shares booked, and 12-07 assumed with a sell of `shares` at its close of $31.02. */
async function assumedSell(shares: number) {
  const s = await assumedHttp()
  await s.hold(100)
  await s.sent(A_DAY, sellAtClose(shares))
  await s.close(A_DAY, 310_200n)
  return s
}

describe('IB fills edited and deleted next to assumed days', () => {
  it('an edit that raises a later buy beyond the cash left after the earlier assumed buy answers ib-settle-first', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, DAY_ORDERS)
    await s.close(A_DAY, 310_200n)
    // $6,477.50 is left after the assumed buy of 12-07. A buy of 10 for 12-08 fits; raised to 215 it costs $6,665.
    const { id } = (await s.addFill(fillBody('buy', 10, '31', A_NEXT, 'main'))).body
    const before = s.stored()
    expect(await s.editFill(id, fillBody('buy', 215, '31', A_NEXT, 'main'))).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect(await s.editFill(id, fillBody('buy', 200, '31', A_NEXT, 'main'))).toEqual({ status: 204, body: null })
    expect((await s.books()).shares).toBe(312)
  })

  it('deleting a booked buy that a later booked sell needs once the earlier assumed sell counts answers ib-settle-first', async () => {
    const s = await assumedSell(60)
    // 100 - 60 assumed = 40; a buy of 30 for 12-08 makes 70; a sell of 65 for 12-09 leaves 5.
    const { id } = (await s.addFill(fillBody('buy', 30, '31', A_NEXT, 'main'))).body
    expect((await s.addFill(fillBody('sell', 65, '32', WED, 'quarter'))).status).toBe(201)
    expect((await s.books()).shares).toBe(5)
    // Without the buy the booked fills still fit (100 - 65), but the assumed sell of 12-07 would have to give way.
    const before = s.stored()
    expect(await s.deleteFill(id)).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect(await s.flags()).toEqual([[A_DAY, null]])
  })

  it('deleting a fill dated before an assumed day is not refused: that day gives way', async () => {
    const s = await assumedSell(110)
    const buyId = await s.fill('buy', 20, 310_000n, FRI)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect(await s.deleteFill(buyId)).toEqual({ status: 204, body: null })
    expect(await s.flags()).toEqual([[A_DAY, 'misfit']])
    expect((await s.books()).shares).toBe(100)
    // A delete marks nothing.
    expect(s.marks()).toEqual([])
  })

  it('moving a fill uses the earlier of its two days: moved later, from before the assumed day', async () => {
    const s = await assumedSell(110)
    // The buy of 20 dated the Friday before carries the assumed sell of 110. Moved to 12-08 it no longer does.
    const buyId = await s.fill('buy', 20, 310_000n, FRI)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    // The day written is the Friday, so 12-07 is a later day: it gives way and the edit is taken.
    expect(await s.editFill(buyId, fillBody('buy', 20, '31', A_NEXT, 'main'))).toEqual({ status: 204, body: null })
    expect(await s.flags()).toEqual([[A_DAY, 'misfit']])
    expect((await s.books()).shares).toBe(120)
    expect(s.marks()).toEqual([])
  })

  it('moving a fill uses the earlier of its two days: moved earlier, to before the assumed day', async () => {
    const s = await assumedSell(60)
    // 12-08: a buy of 20, then a sell of 50: 40 + 20 - 50 = 10 at the end of that day.
    await s.fill('buy', 20, 310_000n, A_NEXT)
    const sellId = await s.fill('sell', 50, 320_000n, A_NEXT)
    expect(await s.flags()).toEqual([[A_DAY, null]])
    // Moved to the Friday the sell leaves 50 shares for the assumed sell of 60. The day written is the Friday, so 12-07 gives way.
    expect(await s.editFill(sellId, fillBody('sell', 50, '32', FRI, 'quarter'))).toEqual({ status: 204, body: null })
    expect(await s.flags()).toEqual([[A_DAY, 'misfit']])
    expect((await s.books()).shares).toBe(70)
    expect(s.marks()).toEqual([])
  })

  it('an edited assumed fill is a manual fill', async () => {
    const s = await assumedSell(60)
    const [id] = (await s.settle(A_DAY)).body.fillIds as number[]
    expect(s.f.ib.fills.find((f) => f.id === id)).toMatchObject({ source: 'assumed', side: 'sell', shares: 60, orderKind: 'quarter' })
    expect(await s.editFill(id!, fillBody('sell', 55, '31', A_DAY, 'quarter'))).toEqual({ status: 204, body: null })
    expect(s.f.ib.fills.find((f) => f.id === id)).toMatchObject({ source: 'manual', shares: 55 })
  })

  it('deleting the typed fill of an assumed day brings its assumption back: accepted when a later booked fill does not carry it, the day then gives way', async () => {
    const s = await assumedSell(60)
    // The typed sell of 10 settles 12-07 in place of the assumed sell of 60; 12-08 then sells 85 of the 90 shares left.
    const { id } = (await s.addFill(fillBody('sell', 10, '31', A_DAY, 'quarter'))).body
    expect((await s.addFill(fillBody('sell', 85, '32', A_NEXT, 'quarter'))).status).toBe(201)
    expect(await s.flags()).toEqual([])
    // With the typed fill gone 12-07 is assumed again, but the sell of 60 cannot be carried by the 100 booked shares and the booked sell of 85.
    expect(await s.deleteFill(id)).toEqual({ status: 204, body: null })
    expect(await s.flags()).toEqual([[A_DAY, 'misfit']])
    expect((await s.books()).shares).toBe(15)
    expect(s.marks()).toEqual([])
  })

  it('deleting the typed fill of a day that an earlier assumed day makes impossible answers ib-settle-first', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(FRI, sellAtClose(60))
    await s.close(FRI, 312_000n)
    await s.sent(A_DAY, sellAtClose(30))
    await s.close(A_DAY, 310_200n)
    // 100 - 60 assumed on the Friday = 40; a typed buy of 30 for 12-07 makes 70 and a typed sell of 65 for 12-08 leaves 5.
    const { id } = (await s.addFill(fillBody('buy', 30, '31', A_DAY, 'main'))).body
    expect((await s.addFill(fillBody('sell', 65, '32', A_NEXT, 'quarter'))).status).toBe(201)
    expect(await s.flags()).toEqual([[FRI, null]])
    // Without the buy the booked fills alone still fit (100 - 65), but the Friday's assumed sell of 60 would have to give way.
    const before = s.stored()
    expect(await s.deleteFill(id)).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
  })
})
