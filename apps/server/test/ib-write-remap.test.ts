import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, order } from './ib-assumed-fixture'
import { SETTLE_FIRST, assumedHttp, fillBody, refused } from './ib-assumed-http-fixture'

const THU = '2026-12-03'
const BUY_12 = [order('buy', 'loc', 'main', 314_000n, 12)]

describe('the code of a write that puts a day back on assumed fills', () => {
  it('deleting the only typed fill of a day a later booked sell needs answers ib-negative-shares, not ib-settle-first', async () => {
    const s = await assumedHttp()
    // 12-07 has orders whose close would fill a buy of 12; a typed buy settles it, and a sell of 5 is typed for the next day.
    await s.sent(A_DAY, BUY_12)
    await s.close(A_DAY, 310_200n)
    const { id: buyId } = (await s.addFill(fillBody('buy', 10, '31.02', A_DAY, 'main'))).body
    expect((await s.addFill(fillBody('sell', 5, '32', A_NEXT, 'quarter'))).status).toBe(201)
    const before = s.stored()
    // Without the typed buy the day is assumed again and its 12 shares would carry the sell: the delete is the one that takes them away.
    expect(await s.deleteFill(buyId)).toEqual(refused('ib-negative-shares'))
    expect(s.stored()).toEqual(before)
    // The same for a move of the fill to a day after the sell.
    expect(await s.editFill(buyId, fillBody('buy', 10, '31.02', '2026-12-09', 'main'))).toEqual(refused('ib-negative-shares'))
    expect(s.stored()).toEqual(before)
  })

  it('a write a day assumed now carries still answers ib-settle-first', async () => {
    const s = await assumedHttp()
    // 12-03 is assumed (its buy of 12 would fill at the close) and 12-07 is settled by a typed buy of 5.
    await s.sent(THU, BUY_12)
    await s.close(THU, 310_200n)
    await s.sent(A_DAY, BUY_12)
    await s.close(A_DAY, 310_200n)
    const { id: buyId } = (await s.addFill(fillBody('buy', 5, '31.02', A_DAY, 'main'))).body
    // Only the assumed buy of 12-03 holds the 15 shares of this sell.
    expect(await s.addFill(fillBody('sell', 15, '32', A_NEXT, 'quarter'))).toEqual(SETTLE_FIRST)
    expect((await s.addFill(fillBody('sell', 3, '32', A_NEXT, 'quarter'))).status).toBe(201)
    const before = s.stored()
    // Without the typed buy the booked sell of 3 has no shares; the assumed buy of 12-03 carries it, so the owner settles that day first.
    expect(await s.deleteFill(buyId)).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
  })
})
