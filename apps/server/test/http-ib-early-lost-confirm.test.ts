import { describe, expect, it } from 'bun:test'
import { A_TICKER, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { candlesKit } from './ib-candles-fixture'
import { press } from './ib-press-http-fixture'

/** Wednesday 2026-12-09, 10:35 New York. */
const WED_1035 = '2026-12-09T15:35:00Z'
/** Thursday 2026-12-10, 10:35 New York. */
const THU_1035 = '2026-12-10T15:35:00Z'
const WED = '2026-12-09'
const TUE = '2026-12-08'

/** 100 shares held, the order day's orders sent at 04:30 and a regular candle of 10:00 that reached its take-profit: the day's sale is assumed (early). */
async function earlyDay(now: string, day: string) {
  const s = await assumedHttp(now)
  const k = candlesKit(s.f, s.runId, A_TICKER)
  await s.hold(100)
  await s.close(TUE, 310_000n, 318_000n)
  const tp = DAY_ORDERS.find((o) => o.kind === 'take-profit')!
  await k.sentAt(day, '04:30', DAY_ORDERS)
  k.candle(day, '10:00', 'regular', tp.price! + 1_000n)
  return { ...s, tp }
}

const LOST = { status: 409, body: { error: 'ib-early-sale-lost', dates: [WED] } }

describe('a screenshot row confirmed or an assumed day edited and booked that loses another day\'s early sale', () => {
  it('a press of a row that loses another day\'s early sale asks early-loss with its dates; with acceptEarlyLoss it books', async () => {
    const s = press(await earlyDay(WED_1035, WED))
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'assumed' }])
    const pid = await s.pending({ side: 'sell', shares: 100 - s.tp.shares + 1, price: 320_000n, filledOn: TUE })
    const before = s.stored()
    const asked = await s.bookRow(pid)
    expect(asked.status).toBe(200)
    expect(asked.body.ask).toEqual({ day: TUE, kind: 'early-loss', dates: [WED] })
    expect(s.stored()).toEqual(before)
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('pending')
    const done = await s.bookRow(pid, { acceptEarlyLoss: true })
    expect(done.status).toBe(200)
    expect(done.body.days[0]).toMatchObject({ status: 'done', booked: 1 })
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.status).toBe('confirmed')
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'misfit' }])
  })

  it('"Edit and book" that loses another day\'s early sale answers 409; with acceptEarlyLoss it books', async () => {
    const s = await earlyDay(WED_1035, WED)
    await s.sent(TUE, DAY_ORDERS)
    const lines = [{ side: 'sell', shares: 100 - s.tp.shares + 1, price: '32', orderKind: 'quarter' }]
    const before = s.stored()
    expect(await s.req('PUT', `/api/ib/runs/${s.runId}/assumed/${TUE}`, { fills: lines })).toEqual(LOST)
    expect(s.stored()).toEqual(before)
    const done = await s.req('PUT', `/api/ib/runs/${s.runId}/assumed/${TUE}`, { fills: lines, acceptEarlyLoss: true })
    expect(done.status).toBe(201)
    expect(s.marks()).toEqual([[TUE, 'manual']])
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'misfit' }])
  })

  it('"Edit and book" of the early day itself does not ask', async () => {
    // Thursday: Wednesday's close is not stored, so Wednesday is the day not counted yet and its take-profit is early.
    const s = await earlyDay(THU_1035, WED)
    expect((await s.detail()).plan.early).toMatchObject([{ date: WED, why: 'assumed' }])
    const lines = [{ side: 'sell', shares: 100 - s.tp.shares + 1, price: '32', orderKind: 'quarter' }]
    const done = await s.req('PUT', `/api/ib/runs/${s.runId}/assumed/${WED}`, { fills: lines })
    expect(done.status).toBe(201)
    expect(s.marks()).toEqual([[WED, 'manual']])
    expect((await s.detail()).plan.early).toEqual([])
  })
})
