import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, order } from './ib-assumed-fixture'
import { FRI, WED, WED_AM, assumedHttp, fillBody } from './ib-assumed-http-fixture'
import { endsBody } from './ib-accept-end'

const THU = '2026-12-03'
const TUE_AM = '2026-12-08T15:00:00Z'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)
const SELL_2 = order('sell', 'moc', 'quarter', null, 2)
const TAKE_PROFIT = order('sell', 'limit', 'take-profit', 340_000n, 10)
const sellOut = () => fillBody('sell', 10, '34', A_NEXT, 'quarter')
const HEX12 = /^[0-9a-f]{12}$/
const THREE = [
  { date: THU, fills: [{ side: 'buy', kind: 'main', shares: 2, price: '310000' }] },
  { date: FRI, fills: [{ side: 'sell', kind: 'quarter', shares: 2, price: '310000' }] },
  { date: A_DAY, fills: [] },
]

/** 10 shares bought on 12-01; Thursday's close fills a buy of 2 and Friday's a sell of 2; Monday's orders fill nothing. A sell-out of 12-08 ends the cycle on 12-09. */
async function threeDays(nowIso = WED_AM) {
  const s = await assumedHttp(nowIso)
  await s.hold(10)
  await s.sent(THU, [BUY_2])
  await s.close(THU, 310_000n)
  await s.sent(FRI, [SELL_2])
  await s.close(FRI, 310_000n)
  await s.sent(A_DAY, [order('buy', 'loc', 'main', 290_000n, 2)])
  await s.close(A_DAY, 310_000n)
  return s
}

describe('the cycle-end token over HTTP', () => {
  it('the 409 carries a token; the same request again gives the same token', async () => {
    const s = await threeDays()
    const first = await s.addFill(sellOut())
    expect(first.status).toBe(409)
    expect(first.body).toEqual(endsBody(WED, 1, THREE))
    expect(first.body.token).toMatch(HEX12)
    const second = await s.addFill(sellOut())
    expect(second.body.token).toBe(first.body.token)
  })

  it('the matching token books: 201, one close record', async () => {
    const s = await threeDays()
    const asked = await s.addFill(sellOut())
    const res = await s.addFill({ ...sellOut(), acceptCycleEnd: asked.body.token })
    expect(res.status).toBe(201)
    expect(s.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true, runId: s.runId })])
    expect(s.marks()).toEqual([[THU, 'assumed'], [FRI, 'assumed'], [A_DAY, 'assumed']])
    expect(s.f.ib.cycles).toHaveLength(2)
  })

  it('a stale token: after another fill changed the book, the old token answers 409 with the new book and a new token; nothing written', async () => {
    const s = await threeDays()
    const asked = await s.addFill(sellOut())
    // A typed buy and sell of 1 on Monday settle that day: the book loses it, the booked shares still end the cycle.
    expect((await s.addFill(fillBody('buy', 1, '31', A_DAY, 'main'))).status).toBe(201)
    expect((await s.addFill(fillBody('sell', 1, '31', A_DAY, 'quarter'))).status).toBe(201)
    const before = s.stored()
    const stale = await s.addFill({ ...sellOut(), acceptCycleEnd: asked.body.token })
    expect(stale.status).toBe(409)
    expect(stale.body.token).toMatch(HEX12)
    expect(stale.body.token).not.toBe(asked.body.token)
    expect(stale.body.book).toEqual(THREE.slice(0, 2))
    expect(s.stored()).toEqual(before)
    expect((await s.addFill({ ...sellOut(), acceptCycleEnd: stale.body.token })).status).toBe(201)
  })

  it('a bare true over HTTP answers 409 and writes nothing', async () => {
    const s = await threeDays()
    const before = s.stored()
    const res = await s.addFill({ ...sellOut(), acceptCycleEnd: true })
    expect(res).toMatchObject({ status: 409, body: { error: 'ib-cycle-ends' } })
    expect(s.stored()).toEqual(before)
  })

  it('the clock passes 16:00 between the 409 and the accept: an equal end books; a changed one answers 409 again', async () => {
    const equal = await threeDays(TUE_AM)
    const asked = await equal.addFill(sellOut())
    expect(asked.status).toBe(409)
    equal.setNow('2026-12-08T21:30:00Z')
    expect((await equal.addFill({ ...sellOut(), acceptCycleEnd: asked.body.token })).status).toBe(201)
    expect(equal.f.ib.settles).toHaveLength(1)

    // A take-profit sale of 12-07 settles nothing: the day is an assumed day only once the order day has moved past it.
    const s = await assumedHttp('2026-12-07T20:00:00Z')
    await s.hold(10)
    await s.sent(A_DAY, [TAKE_PROFIT])
    await s.close(A_DAY, 345_000n, 350_000n)
    const tp = fillBody('sell', 10, '34', A_DAY, 'take-profit')
    const first = await s.addFill(tp)
    expect(first).toMatchObject({ status: 409, body: { error: 'ib-cycle-ends', endsOn: A_NEXT, seq: 1, book: [] } })
    s.setNow('2026-12-07T21:30:00Z')
    const before = s.stored()
    const again = await s.addFill({ ...tp, acceptCycleEnd: first.body.token })
    expect(again).toMatchObject({ status: 409, body: { error: 'ib-cycle-ends', endsOn: A_NEXT, seq: 1, book: [{ date: A_DAY, fills: [] }] } })
    expect(again.body.token).not.toBe(first.body.token)
    expect(s.stored()).toEqual(before)
    expect((await s.addFill({ ...tp, acceptCycleEnd: again.body.token })).status).toBe(201)
  })
})
