import { describe, expect, it } from 'bun:test'
import { feeCents } from '@st/core/money'
import { acceptEnd } from './ib-accept-end'
import { A_COST_PPM, A_DAY, A_NEXT, A_START, DAY_ORDERS, order } from './ib-assumed-fixture'
import { FRI, SETTLE_FIRST, WED, assumedHttp, refused, sellAtClose, type AssumedHttp } from './ib-assumed-http-fixture'

const NOT_ASSUMED = refused('ib-day-not-assumed')
const SAT = '2026-12-05'
/** A line of the dialog: no date, and a fee of 0 unless the case is about the fee. */
const line = (side: 'buy' | 'sell', shares: number, price: string, orderKind?: string) => ({ side, shares, price, fee: '0', ...(orderKind === undefined ? {} : { orderKind }) })
const booked = (s: AssumedHttp) => s.f.ib.fills.slice(1).map((f) => [f.filledOn, f.side, f.shares, f.price, f.fee, f.source, f.orderKind, f.orderPrice])

/**
 * 100 shares booked ($6,850 of cash left). Monday 12-07 is assumed: its close of $31.02 fills the main buy of 12. Tuesday 12-08 is assumed
 * with nothing filled.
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

describe('IB "Edit and book"', () => {
  it('books the edited fills as manual fills and marks the day', async () => {
    const s = await base()
    // No fee on the first line: it comes from the cycle's rate. A date in a line is not read.
    const res = await s.settleByHand(A_DAY, [
      { side: 'buy', shares: 10, price: '31.05', orderKind: 'main', filledOn: '2026-12-02' },
      { side: 'sell', shares: 20, price: '33.1', fee: '0.5' },
    ])
    expect(res).toEqual({ status: 201, body: { ids: s.f.ib.fills.slice(1).map((f) => f.id), resent: false, delivered: false } })
    expect(res.body.ids[1]).toBeGreaterThan(res.body.ids[0])
    expect(booked(s)).toEqual([
      [A_DAY, 'buy', 10, 310_500n, feeCents(310_500n, 10, A_COST_PPM), 'manual', 'main', null],
      [A_DAY, 'sell', 20, 331_000n, 50, 'manual', null, null],
    ])
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
    // The 10 and the 20 typed, not the 12 assumed.
    expect((await s.books()).shares).toBe(100 + 10 - 20)
    expect(await s.flags()).toEqual([[A_NEXT, null]])
  })

  it('no fills records that nothing filled: the assumed fills stop counting', async () => {
    const s = await base()
    expect((await s.books()).shares).toBe(112)
    expect(await s.settleByHand(A_DAY, [])).toEqual({ status: 201, body: { ids: [], resent: false, delivered: false } })
    expect(s.f.ib.fills).toHaveLength(1)
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
    expect(await s.books()).toMatchObject({ shares: 100, cashCents: 685_000 })
    expect(await s.flags()).toEqual([[A_NEXT, null]])
  })

  it('a ticked take-profit row is booked with the others', async () => {
    const s = await base()
    const res = await s.settleByHand(A_DAY, [line('buy', 12, '31.02', 'main'), line('sell', 75, '36.2', 'take-profit')])
    expect(res.status).toBe(201)
    // The take-profit order is a limit order of the day: its fill is stored first.
    expect(booked(s).map((f) => [f[1], f[2], f[6]])).toEqual([['sell', 75, 'take-profit'], ['buy', 12, 'main']])
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
    expect((await s.books()).shares).toBe(100 + 12 - 75)
  })

  it('only a take-profit fill given: the day is settled all the same', async () => {
    const s = await base()
    // The day's own assumed buy is gone from the books the fill is checked on: a sell of 105 is not carried by it, and keeps its own code.
    const before = s.stored()
    expect(await s.settleByHand(A_DAY, [line('sell', 105, '36.2', 'take-profit')])).toEqual(refused('ib-negative-shares'))
    expect(s.stored()).toEqual(before)
    expect((await s.settleByHand(A_DAY, [line('sell', 75, '36.2', 'take-profit')])).status).toBe(201)
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
    // The day's assumed buy of 12 stops counting: a take-profit fill typed on the Fills tab would have left it assumed.
    expect((await s.books()).shares).toBe(100 - 75)
    expect(await s.flags()).toEqual([[A_NEXT, null]])
  })

  it('settles a flagged day', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    // No close is stored for the Friday, and the sell of 110 sent on 12-07 was never possible with 100 shares.
    await s.sent(FRI, sellAtClose(10))
    await s.sent(A_DAY, sellAtClose(110))
    await s.close(A_DAY, 310_200n)
    expect(await s.flags()).toEqual([[FRI, 'no-close'], [A_DAY, 'misfit']])
    expect((await s.settleByHand(FRI, [])).status).toBe(201)
    expect((await s.settleByHand(A_DAY, [line('sell', 50, '31.02', 'quarter')])).status).toBe(201)
    expect(s.marks()).toEqual([[FRI, 'manual'], [A_DAY, 'manual']])
    expect(await s.flags()).toEqual([])
    expect(booked(s)).toEqual([[A_DAY, 'sell', 50, 310_200n, 0, 'manual', 'quarter', null]])
    expect((await s.books()).shares).toBe(50)
  })

  it('refuses a day that is not assumed', async () => {
    const s = await base()
    await s.sent(WED, DAY_ORDERS)
    // A row and a close stored for the Saturday make no assumed day of it.
    await s.sent(SAT, DAY_ORDERS)
    await s.close(SAT, 310_200n)
    expect((await s.settleByHand(A_DAY, [])).status).toBe(201)
    const before = s.stored()
    // A settled day, a day with no sent orders, a day that is not a trading day, and today before its close: the order day is still today.
    for (const day of [A_DAY, '2026-12-03', SAT, WED]) expect([day, await s.settleByHand(day, [line('buy', 1, '31')])]).toEqual([day, NOT_ASSUMED])
    expect(s.stored()).toEqual(before)
  })

  it('books the day not counted yet; refuses a day of an earlier cycle', async () => {
    // Tuesday 12-08, 17:00 New York: the order day is 12-09, and the close of 12-08 is not stored yet.
    const s = await assumedHttp('2026-12-08T22:00:00Z')
    await s.fill('buy', 10, 300_000n, A_START)
    // Nothing sent on the Friday is filled by its close: the day is left behind when the cycle ends.
    await s.sent(FRI, [order('buy', 'loc', 'main', 290_000n, 2)])
    await s.close(FRI, 312_000n)
    await s.sent(A_NEXT, DAY_ORDERS)
    expect((await acceptEnd((a) => s.addFill({ ...line('sell', 10, '32', 'quarter'), filledOn: A_DAY, ...a }))).status).toBe(201)
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: A_NEXT }])
    const before = s.stored()
    // The lock comes before the day's own rules: a day of an earlier cycle is `ib-cycle-closed`.
    expect([FRI, await s.settleByHand(FRI, [])]).toEqual([FRI, refused('ib-cycle-closed')])
    expect(s.stored()).toEqual(before)
    // Decision 2: the day not counted yet is booked like an assumed day. Its row was sent under cycle 1 (the fixture's default cycleSeq),
    // before the sell-out opened cycle 2 on A_NEXT: a pending day sent under an older cycle number is booked, as an old-cycle day is.
    expect(await s.settleByHand(A_NEXT, [])).toEqual({ status: 201, body: { ids: [], resent: false, delivered: false } })
    expect(s.marks()).toEqual([[FRI, 'assumed'], [A_NEXT, 'manual']])
  })

  it('refuses 51 fills', async () => {
    const s = await base()
    const lines = (n: number) => Array.from({ length: n }, () => line('buy', 1, '31', 'main'))
    const before = s.stored()
    expect(await s.settleByHand(A_DAY, lines(51))).toEqual(refused('invalid-body'))
    expect(s.stored()).toEqual(before)
    const res = await s.settleByHand(A_DAY, lines(50))
    expect(res.status).toBe(201)
    expect(res.body.ids).toHaveLength(50)
    expect((await s.books()).shares).toBe(150)
  })

  it('a fill the books cannot carry is refused and nothing is stored', async () => {
    const s = await base()
    const before = s.stored()
    // More than the 100 shares held, and more than the $6,850 of cash pays.
    expect(await s.settleByHand(A_DAY, [line('sell', 115, '32', 'quarter')])).toEqual(refused('ib-negative-shares'))
    expect(await s.settleByHand(A_DAY, [line('buy', 12, '31.02', 'main'), line('buy', 230, '31', 'average')])).toEqual(refused('ib-negative-cash'))
    // One line that cannot be read refuses them all.
    expect(await s.settleByHand(A_DAY, [line('buy', 12, '31.02'), { ...line('buy', 1, '31'), side: 'hold' }])).toEqual(refused('invalid-side'))
    expect(await s.settleByHand(A_DAY, [line('buy', 0, '31')])).toEqual(refused('invalid-shares'))
    expect(await s.settleByHand(A_DAY, [line('buy', 1, '31', 'stop')])).toEqual(refused('invalid-order-kind'))
    // A line that is not an object names no side.
    for (const bad of [7, null, 'buy', [line('buy', 1, '31')]]) expect([bad, await s.settleByHand(A_DAY, [bad])]).toEqual([bad, refused('invalid-side')])
    expect(s.stored()).toEqual(before)
  })

  it('Tuesday booked by hand while Monday is assumed: a sell that needs Monday\'s assumed buy answers ib-settle-first; one the booked shares carry is taken and Monday stays assumed', async () => {
    const s = await base()
    const before = s.stored()
    // 105 shares are more than the 100 booked and fewer than the 112 shown.
    expect(await s.settleByHand(A_NEXT, [line('sell', 105, '32', 'quarter')])).toEqual(SETTLE_FIRST)
    // $6,665 for 215 shares: the booked cash pays it, the $6,477.50 left after Monday's assumed buy does not.
    expect(await s.settleByHand(A_NEXT, [line('buy', 215, '31', 'main')])).toEqual(SETTLE_FIRST)
    expect(s.stored()).toEqual(before)
    expect((await s.settleByHand(A_NEXT, [line('sell', 90, '32', 'quarter')])).status).toBe(201)
    expect(s.marks()).toEqual([[A_NEXT, 'manual']])
    expect(await s.flags()).toEqual([[A_DAY, null]])
    expect((await s.books()).shares).toBe(100 + 12 - 90)
  })

  it('settling Monday as nothing filled while Tuesday\'s assumed sell needs Monday\'s assumed buy is taken, and Tuesday turns misfit', async () => {
    const s = await assumedHttp()
    await s.hold(100)
    await s.sent(A_DAY, [order('buy', 'loc', 'main', 314_000n, 12)])
    await s.close(A_DAY, 310_200n)
    await s.sent(A_NEXT, sellAtClose(105))
    await s.close(A_NEXT, 320_000n)
    expect(await s.flags()).toEqual([[A_DAY, null], [A_NEXT, null]])
    expect((await s.books()).shares).toBe(100 + 12 - 105)
    expect(await s.settleByHand(A_DAY, [])).toEqual({ status: 201, body: { ids: [], resent: false, delivered: false } })
    expect(s.marks()).toEqual([[A_DAY, 'manual']])
    expect(await s.flags()).toEqual([[A_NEXT, 'misfit']])
    expect((await s.books()).shares).toBe(100)
  })

  it('a sell-out booked by hand opens the next cycle, and one that a later booked fill follows is refused', async () => {
    const s = await assumedHttp()
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(FRI, [order('buy', 'loc', 'main', 314_000n, 2)])
    await s.close(FRI, 320_000n)
    await s.sent(A_DAY, sellAtClose(3))
    await s.close(A_DAY, 345_000n)
    const later = (await s.addFill({ ...line('buy', 2, '34', 'main'), filledOn: A_NEXT })).body.id
    // Selling all 10 on the Friday would end the cycle on the morning of 12-07, before the fill booked for 12-08.
    const before = s.stored()
    expect(await s.settleByHand(FRI, [line('sell', 10, '32', 'quarter')])).toMatchObject(refused('ib-fill-after-cycle-end'))
    expect(s.stored()).toEqual(before)
    expect(await s.deleteFill(later)).toEqual({ status: 204, body: null })
    // Monday's assumed sell of 3 is a later day's: it does not refuse the sell-out, and it has no part in the cycle that ends.
    const res = await acceptEnd((a) => s.settleByHand(FRI, [line('sell', 10, '32', 'quarter')], a))
    expect(res.status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: A_DAY, openFillId: res.body.ids[0], poolCents: 1_000_000, surplusCents: 2_000 })
    expect(await s.books()).toMatchObject({ shares: 0, cashCents: 1_000_000 })
  })

  it('a body without a list of fills, a malformed day and an unknown run are refused', async () => {
    const s = await base()
    const before = s.stored()
    const put = (path: string, body: unknown) => s.req('PUT', `/api/ib/runs/${path}`, body)
    for (const fills of [undefined, null, 'buy', { side: 'buy' }, 3]) expect([fills, await s.settleByHand(A_DAY, fills)]).toEqual([fills, refused('invalid-body')])
    // A body that is not an object has no list either.
    for (const body of [[line('buy', 1, '31')], 'x', 7]) expect(await put(`${s.runId}/assumed/${A_DAY}`, body)).toEqual(refused('invalid-body'))
    for (const day of ['2026-12-7', '2026-02-30', 'monday']) expect([day, await s.settleByHand(day, [])]).toEqual([day, refused('invalid-date')])
    for (const id of [s.runId + 1, 'x']) expect(await put(`${id}/assumed/${A_DAY}`, { fills: [] })).toEqual({ status: 404, body: { error: 'not found' } })
    expect(s.stored()).toEqual(before)
  })
})
