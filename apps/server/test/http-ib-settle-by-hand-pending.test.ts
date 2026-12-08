import { describe, expect, it } from 'bun:test'
import { feeCents } from '@st/core/money'
import { acceptEnd } from './ib-accept-end'
import { A_COST_PPM, A_DAY, A_NEXT, A_TICKER, DAY_ORDERS, assumedOf, order } from './ib-assumed-fixture'
import { FRI, assumedHttp, refused } from './ib-assumed-http-fixture'
import { candlesKit } from './ib-candles-fixture'

/** Monday 2026-12-07, 16:30 New York: the order day is 12-08, the orders of 12-07 were sent and its close is not stored yet. */
const AFTER_CLOSE = '2026-12-07T21:30:00Z'
const REACHED = 363_000n
const line = (side: 'buy' | 'sell', shares: number, price: string, orderKind?: string) => ({ side, shares, price, fee: '0', ...(orderKind === undefined ? {} : { orderKind }) })

/** 100 shares booked ($6,850 of cash left); the orders of 12-07 sent at 04:30, with a candle of 12-07 that reached the take-profit when `reached`. */
async function pending(reached = false) {
  const s = await assumedHttp(AFTER_CLOSE)
  const k = candlesKit(s.f, s.runId, A_TICKER)
  await s.hold(100)
  await k.sentAt(A_DAY, '04:30', DAY_ORDERS)
  if (reached) k.candle(A_DAY, '10:00', 'regular', REACHED)
  return s
}

describe('IB "Edit and book" on the day not counted yet', () => {
  it('books the day not counted yet with lines, and with nothing filled', async () => {
    const s = await pending()
    expect(assumedOf(await s.partsAt(A_NEXT)).closePending).toMatchObject({ date: A_DAY, close: null })
    const res = await s.settleByHand(A_DAY, [
      { ...line('buy', 12, '31.02', 'main'), fee: undefined },
      line('sell', 25, '33.1', 'quarter'),
    ])
    expect(res).toEqual({ status: 201, body: { ids: s.f.ib.fills.slice(1).map((f) => f.id), resent: false, delivered: false } })
    expect(res.body.ids).toHaveLength(2)
    expect(s.f.ib.fills.slice(1).map((f) => [f.filledOn, f.side, f.shares, f.source, f.orderKind])).toEqual([
      [A_DAY, 'buy', 12, 'manual', 'main'], [A_DAY, 'sell', 25, 'manual', 'quarter'],
    ])
    expect(s.f.ib.fills[1]!.fee).toBe(feeCents(310_200n, 12, A_COST_PPM))
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
    expect((await s.books()).shares).toBe(100 + 12 - 25)

    const n = await pending()
    expect(await n.settleByHand(A_DAY, [])).toEqual({ status: 201, body: { ids: [], resent: false, delivered: false } })
    expect(n.f.ib.fills).toHaveLength(1)
    expect(n.marks()).toEqual([[A_DAY, 'manual']])
    expect(await n.books()).toMatchObject({ shares: 100, cashCents: 685_000 })
  })

  it('its early sale stops counting once marked', async () => {
    const s = await pending(true)
    expect((await s.detail()).plan.early).toMatchObject([{ date: A_DAY, why: 'assumed' }])
    expect((await s.books()).shares).toBe(25)
    expect((await s.settleByHand(A_DAY, [line('buy', 12, '31.02', 'main')])).status).toBe(201)
    const plan = (await s.detail()).plan
    expect(plan.early.filter((e: { date: string }) => e.date === A_DAY)).toEqual([])
    expect((await s.books()).shares).toBe(112)
  })

  it('the close stored later changes nothing for that day', async () => {
    const s = await pending()
    expect((await s.settleByHand(A_DAY, [line('buy', 5, '31', 'main')])).status).toBe(201)
    const figures = async () => { const { shares, cashCents, runFeesCents, surplusCents } = await s.books(); return { shares, cashCents, runFeesCents, surplusCents } }
    const before = await figures()
    const stored = s.stored()
    // The 17:00 write stores a close that would fill all four orders (only the valuation at the last close moves).
    await s.close(A_DAY, 310_200n, 370_000n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toEqual([])
    expect(await figures()).toEqual(before)
    expect(await s.flags(A_NEXT)).toEqual([])
    expect(s.stored()).toEqual(stored)
    expect((await s.detail()).plan.assumedDays).toEqual([])
  })

  it('a close stored between the dialog and the press: the lines typed settle the day, the assumed fills of the close do not count', async () => {
    const s = await pending()
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toEqual([])
    await s.close(A_DAY, 310_200n)
    expect(assumedOf(await s.partsAt(A_NEXT)).days).toMatchObject([{ date: A_DAY, fills: [{ side: 'buy', shares: 12 }] }])
    expect((await s.settleByHand(A_DAY, [line('buy', 3, '31', 'main')])).status).toBe(201)
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
    expect((await s.books()).shares).toBe(103)
    expect(await s.flags(A_NEXT)).toEqual([])
  })

  it('the order day is still refused, and an earlier cycle\'s day still', async () => {
    const s = await pending()
    await s.sent(A_NEXT, DAY_ORDERS)
    const before = s.stored()
    expect(await s.settleByHand(A_NEXT, [])).toEqual(refused('ib-day-not-assumed'))
    expect(s.stored()).toEqual(before)
    // Days of an earlier cycle: a sale of all 100 shares dated 12-07 ends cycle 1 and opens cycle 2 on 12-08.
    await s.sent(FRI, [order('buy', 'loc', 'main', 290_000n, 2)])
    await s.close(FRI, 312_000n)
    expect((await acceptEnd((a) => s.addFill({ ...line('sell', 100, '32', 'quarter'), filledOn: A_DAY, ...a }))).status).toBe(201)
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: A_NEXT }])
    const after = s.stored()
    for (const day of [FRI, A_DAY]) expect([day, await s.settleByHand(day, [])]).toEqual([day, refused('ib-cycle-closed')])
    expect(s.stored()).toEqual(after)
  })

  it('a take-profit sale that sells every share asks the cycle-end question first', async () => {
    const s = await assumedHttp(AFTER_CLOSE)
    await s.hold(100)
    await s.sent(A_DAY, [order('sell', 'limit', 'take-profit', 362_000n, 100)])
    const before = s.stored()
    const ask = await s.settleByHand(A_DAY, [line('sell', 100, '36.2', 'take-profit')])
    expect(ask).toMatchObject({ status: 409, body: { error: 'ib-cycle-ends', endsOn: A_NEXT, seq: 1 } })
    expect(s.stored()).toEqual(before)
    const res = await s.settleByHand(A_DAY, [line('sell', 100, '36.2', 'take-profit')], { acceptCycleEnd: ask.body.token })
    expect(res.status).toBe(201)
    expect(s.f.ib.cycles.map((c) => c.seq)).toEqual([1, 2])
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
  })
})
