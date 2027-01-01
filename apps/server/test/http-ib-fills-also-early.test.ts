import { describe, expect, it } from 'bun:test'
import type { IbOrderDto } from '../src/domain/ib/order-wire'
import { A_TICKER, order } from './ib-assumed-fixture'
import { assumedHttp, fillBody } from './ib-assumed-http-fixture'
import { priceAtLastClose } from './ib-day-fixture'
import { candlesKit } from './ib-candles-fixture'

const WED_1035 = '2026-12-09T15:35:00Z'
const WED = '2026-12-09'
const TUE = '2026-12-08'

/** 100 shares held and today's take-profit assumed filled by a candle: a typed sale dated Tuesday can make it stop counting. */
async function wednesday() {
  const s = await assumedHttp(WED_1035)
  priceAtLastClose(s.f)
  const k = candlesKit(s.f, s.runId, A_TICKER)
  await s.hold(100)
  await s.close(TUE, 310_000n, 318_000n)
  const planned: IbOrderDto[] = (await s.detail()).plan.orders
  const tp = planned.find((o) => o.kind === 'take-profit')!
  await k.sentAt(WED, '04:30', planned.map((o) => order(o.side, o.type as 'loc', o.kind as 'main', o.price === null ? null : BigInt(o.price), o.shares, o.remarks as [])))
  k.candle(WED, '10:00', 'regular', BigInt(tp.price!) + 1_000n)
  return { ...s, tp }
}

describe('POST /api/ib/runs/:id/fills with alsoFills and an early take-profit', () => {
  it('a set that makes the early sale stop counting is refused 409 ib-early-sale-lost and goes through with acceptEarlyLoss', async () => {
    const s = await wednesday()
    const shares = 100 - s.tp.shares
    const body = { ...fillBody('sell', shares, '32', TUE, 'quarter'), alsoFills: [{ side: 'sell', shares: 1, price: '32', fee: '0', orderKind: 'quarter' }] }
    const before = s.stored()
    expect(await s.addFill(body)).toEqual({ status: 409, body: { error: 'ib-early-sale-lost', dates: [WED] } })
    expect(s.stored()).toEqual(before)
    expect((await s.addFill({ ...body, acceptEarlyLoss: true })).status).toBe(201)
    expect(s.f.ib.fills.filter((f) => f.filledOn === TUE)).toHaveLength(2)
  })
})
