import { describe, expect, it } from 'bun:test'
import { feeCents } from '@st/core/money'
import { A_COST_PPM, A_DAY, A_NEXT, A_TICKER, order } from './ib-assumed-fixture'
import { FRI, WED, WED_AM, assumedHttp, fillBody, type AssumedHttp } from './ib-assumed-http-fixture'
import { acceptEnd, endsBody } from './ib-accept-end'
import { candlesKit } from './ib-candles-fixture'

const THU = '2026-12-03'
const TUE_AM = '2026-12-08T15:00:00Z'
const BUY_2 = order('buy', 'loc', 'main', 320_000n, 2)
const SELL_2 = order('sell', 'moc', 'quarter', null, 2)
const TAKE_PROFIT = order('sell', 'limit', 'take-profit', 340_000n, 10)
const FEE_2 = feeCents(310_000n, 2, A_COST_PPM)
const NO_END = '000000000000'
const sellOut = (filledOn = A_NEXT, kind = 'quarter') => fillBody('sell', 10, '34', filledOn, kind as 'quarter')

/**
 * 10 shares bought at $31.50 on 12-01. The Thursday's close fills a buy of 2 and the Friday's a sell of 2 (both at $31.00); the Monday's orders
 * fill nothing. A sell-out typed for 12-08 ends the cycle on 12-09, with those three days still assumed.
 */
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

const ends = (book: unknown[]) => ({ status: 409, body: endsBody(WED, 1, book) })
const THREE = [
  { date: THU, fills: [{ side: 'buy', kind: 'main', shares: 2, price: '310000' }] },
  { date: FRI, fills: [{ side: 'sell', kind: 'quarter', shares: 2, price: '310000' }] },
  { date: A_DAY, fills: [] },
]

describe('POST /api/ib/runs/:id/fills that ends the cycle', () => {
  it('answers 409 ib-cycle-ends with each open day and its fills, and writes nothing', async () => {
    const s = await threeDays()
    const before = s.stored()
    expect(await s.addFill(sellOut())).toEqual(ends(THREE))
    expect(s.stored()).toEqual(before)
  })

  it('the same request with acceptCycleEnd books the days\' assumed fills and marks, with one close record', async () => {
    const s = await threeDays()
    const res = await acceptEnd((a) => s.addFill({ ...sellOut(), ...a }))
    expect(res.status).toBe(201)
    const [hold, typed, buy, sell] = s.f.ib.fills
    expect([typed!.id, typed!.source, typed!.orderKind]).toEqual([res.body.id, 'manual', 'quarter'])
    expect(buy).toMatchObject({ side: 'buy', shares: 2, price: 310_000n, fee: FEE_2, filledOn: THU, source: 'assumed', orderKind: 'main', orderPrice: 320_000n, dayPart: 'close' })
    expect(sell).toMatchObject({ side: 'sell', shares: 2, price: 310_000n, fee: FEE_2, filledOn: FRI, source: 'assumed', orderKind: 'quarter', orderPrice: null, dayPart: 'close' })
    expect(hold!.source).toBe('manual')
    expect(s.marks()).toEqual([[THU, 'assumed'], [FRI, 'assumed'], [A_DAY, 'assumed']])
    expect(s.f.ib.settles).toEqual([expect.objectContaining({ how: 'close', endedCycle: true, runId: s.runId, cycleId: s.f.ib.cycles[0]!.id })])
    expect(s.f.ib.settles[0]!.fillIds).toEqual([buy!.id, sell!.id])
    expect(s.f.ib.settled.map((d) => d.settleId)).toEqual([1, 1, 1])
    expect(s.f.ib.cycles).toHaveLength(2)
  })

  it('the next cycle\'s pool equals the books with the days booked', async () => {
    const s = await threeDays()
    expect((await acceptEnd((a) => s.addFill({ ...sellOut(), ...a }))).status).toBe(201)
    // 10,000.00 less 315.00, the buy and the sell of 2 at 31.00 (both with their fee), plus 340.00.
    const end = 1_000_000 - 31_500 - 6_200 - FEE_2 + 6_200 - FEE_2 + 34_000
    expect(s.f.ib.cycles[1]).toMatchObject({ seq: 2, startDate: WED, poolCents: 1_000_000, surplusCents: end - 1_000_000 })
  })

  it('an accepted same-day sell-out locks cycle 1 until the next order day, which opens cycle 2', async () => {
    const s = await threeDays(TUE_AM)
    const res = await acceptEnd((a) => s.addFill({ ...sellOut(), ...a }))
    expect(res.status).toBe(201)
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(s.f.ib.settles).toHaveLength(1)
    const closed = { status: 422, body: { error: 'ib-cycle-closed' } }
    const before = s.stored()
    expect(await s.addFill(fillBody('buy', 1, '33', A_NEXT, 'main'))).toEqual(closed)
    expect(await s.editFill(res.body.id, fillBody('sell', 10, '35', A_NEXT, 'quarter'))).toEqual(closed)
    expect(await s.deleteFill(res.body.id)).toEqual(closed)
    expect(s.stored()).toEqual(before)

    s.setNow(WED_AM)
    expect((await s.detail()).cycle).toMatchObject({ seq: 2, startDate: WED })
    const end = 1_000_000 - 31_500 - 6_200 - FEE_2 + 6_200 - FEE_2 + 34_000
    expect(s.f.ib.cycles[1]).toMatchObject({ poolCents: 1_000_000, surplusCents: end - 1_000_000 })
  })
})

describe('PUT and DELETE /api/ib/runs/:id/fills that end the cycle', () => {
  /** 11 shares, and a sell of 10 on 12-08 that leaves one: the edit to 11 or the delete of the extra buy sells them out. */
  async function eleven(): Promise<{ s: AssumedHttp; sellId: number; extra: number }> {
    const s = await assumedHttp()
    await s.hold(10)
    const extra = await s.fill('buy', 1, 315_000n, '2026-12-02')
    const sellId = await s.fill('sell', 10, 340_000n, A_NEXT)
    return { s, sellId, extra }
  }

  it('answer 409 without the flag and change nothing; with it 204 (DELETE reads the flag from its body)', async () => {
    const { s, sellId, extra } = await eleven()
    const before = s.stored()
    expect(await s.editFill(sellId, fillBody('sell', 11, '34', A_NEXT))).toEqual(ends([]))
    expect(await s.deleteFill(extra)).toEqual(ends([]))
    expect(s.stored()).toEqual(before)
    expect((await s.req('DELETE', `/api/ib/runs/${s.runId}/fills/${extra}`, { acceptCycleEnd: false })).status).toBe(409)
    expect((await acceptEnd((a) => s.req('DELETE', `/api/ib/runs/${s.runId}/fills/${extra}`, a))).status).toBe(204)
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true, fillIds: [] }])

    const other = await eleven()
    expect((await acceptEnd((a) => other.s.editFill(other.sellId, { ...fillBody('sell', 11, '34', A_NEXT), ...a }))).status).toBe(204)
    expect(other.s.f.ib.cycles).toHaveLength(2)
    expect(other.s.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true, fillIds: [], runId: other.s.runId }])
  })
})

describe('corrections and owner splits that end the cycle', () => {
  // 20 shares bought on 12-02, 10 sold on 12-03; a 1-for-20 split on 12-04 takes what is left.
  async function reverseSplit(recorded: boolean) {
    const s = await assumedHttp()
    await s.fill('buy', 20, 500_000n, '2026-12-02')
    await s.fill('sell', 10, 600_000n, THU, 'quarter')
    if (recorded) await s.f.repos.priceSplitRepo.record({ ticker: A_TICKER, effectiveOn: FRI, numerator: 1, denominator: 20 }, [])
    return s
  }
  const answer = { status: 409, body: endsBody(FRI, 1, []) }

  it('POST /corrections (a split answer) answers 409, and 201 with the flag', async () => {
    const s = await reverseSplit(true)
    const before = s.stored()
    expect(await s.addCorrection({ kind: 'split', effectiveOn: FRI })).toEqual(answer)
    expect(s.stored()).toEqual(before)
    expect((await acceptEnd((a) => s.addCorrection({ kind: 'split', effectiveOn: FRI, ...a }))).status).toBe(201)
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: FRI }])
    expect(s.f.ib.settles).toMatchObject([{ how: 'close', endedCycle: true }])
  })

  it('POST /splits answers 409 and records no split; with the flag it records it and ends the cycle', async () => {
    const s = await reverseSplit(false)
    const before = s.stored()
    const body = { effectiveOn: FRI, ratioNum: 1, ratioDen: 20 }
    expect(await s.enterSplit(body)).toEqual(answer)
    expect(await s.f.repos.priceSplitRepo.listForTicker(A_TICKER)).toEqual([])
    expect(s.stored()).toEqual(before)
    expect(await acceptEnd((a) => s.enterSplit({ ...body, ...a }))).toMatchObject({ status: 201, body: { applied: true } })
    expect(await s.f.repos.priceSplitRepo.listForTicker(A_TICKER)).toHaveLength(1)
    expect(s.f.ib.cycles).toMatchObject([{ seq: 1 }, { seq: 2, startDate: FRI }])
  })
})

describe('a cycle end that cannot be booked', () => {
  it('a flagged day before M: 422 ib-cycle-end-blocked with and without the flag; after "Edit and book" of that day the end goes through', async () => {
    const s = await assumedHttp()
    await s.hold(10)
    await s.sent(FRI, [BUY_2])
    const before = s.stored()
    const blocked = { status: 422, body: { error: 'ib-cycle-end-blocked', endsOn: A_NEXT, seq: 1, days: [{ date: FRI, why: 'flagged', flag: 'no-close' }] } }
    expect(await s.addFill(fillBody('sell', 10, '34', A_DAY, 'quarter'))).toEqual(blocked)
    expect(await s.addFill({ ...fillBody('sell', 10, '34', A_DAY, 'quarter'), acceptCycleEnd: NO_END })).toEqual(blocked)
    expect(s.stored()).toEqual(before)

    expect((await s.settleByHand(FRI, [])).status).toBe(201)
    expect(await s.addFill(fillBody('sell', 10, '34', A_DAY, 'quarter'))).toEqual({ status: 409, body: endsBody(A_NEXT, 1, []) })
    expect((await acceptEnd((a) => s.addFill({ ...fillBody('sell', 10, '34', A_DAY, 'quarter'), ...a }))).status).toBe(201)
  })

  it('a take-profit sell-out at 11:00 on its day: 422 sale-before-close with and without the flag; after the close is stored: 409, then 201 with the flag', async () => {
    const s = await assumedHttp('2026-12-07T16:00:00Z')
    const k = candlesKit(s.f, s.runId, A_TICKER)
    await s.hold(10)
    await k.sentAt(A_DAY, '04:30', [TAKE_PROFIT])
    k.candle(A_DAY, '10:00', 'regular', 341_000n)
    // The candle shows the take-profit price reached, so the books already count the sale.
    expect((await s.books()).shares).toBe(0)
    const before = s.stored()
    const tp = fillBody('sell', 10, '34', A_DAY, 'take-profit')
    const blocked = { status: 422, body: { error: 'ib-cycle-end-blocked', endsOn: A_NEXT, seq: 1, days: [{ date: A_DAY, why: 'sale-before-close' }] } }
    expect(await s.addFill(tp)).toEqual(blocked)
    expect(await s.addFill({ ...tp, acceptCycleEnd: NO_END })).toEqual(blocked)
    expect(s.stored()).toEqual(before)
    expect((await s.books()).shares).toBe(0)

    // After 17:00 New York the close is stored.
    s.setNow('2026-12-07T22:00:00Z')
    await s.close(A_DAY, 345_000n, 350_000n)
    expect(await s.addFill(tp)).toEqual({ status: 409, body: endsBody(A_NEXT, 1, [{ date: A_DAY, fills: [] }]) })
    expect((await acceptEnd((a) => s.addFill({ ...tp, ...a }))).status).toBe(201)
    expect(s.marks()).toEqual([[A_DAY, 'assumed']])
    expect(s.f.ib.cycles).toHaveLength(2)
  })
})

describe('a write that ends no cycle', () => {
  it('is taken without the flag, and the flag changes nothing', async () => {
    const s = await assumedHttp()
    await s.hold(10)
    expect((await s.addFill(fillBody('sell', 4, '34', A_NEXT, 'quarter'))).status).toBe(201)
    expect((await s.addFill({ ...fillBody('buy', 1, '34', A_NEXT, 'main'), acceptCycleEnd: NO_END })).status).toBe(201)
    expect(s.f.ib.settles).toEqual([])
    expect(s.f.ib.cycles).toHaveLength(1)
  })
})

describe('the cycle-end token over HTTP', () => {
  it('a stale token: after another fill changed the book, the old token answers 409 with the new book and a new token; nothing written', async () => {
    const s = await threeDays()
    const asked = await s.addFill(sellOut())
    // A typed buy and sell of 1 on Monday settle that day: the book loses it, the booked shares still end the cycle.
    expect((await s.addFill(fillBody('buy', 1, '31', A_DAY, 'main'))).status).toBe(201)
    expect((await s.addFill(fillBody('sell', 1, '31', A_DAY, 'quarter'))).status).toBe(201)
    const before = s.stored()
    const stale = await s.addFill({ ...sellOut(), acceptCycleEnd: asked.body.token })
    expect(stale.status).toBe(409)
    expect(stale.body.token).toMatch(/^[0-9a-f]{12}$/)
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
