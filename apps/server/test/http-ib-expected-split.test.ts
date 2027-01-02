import { describe, expect, it } from 'bun:test'
import { storeReference } from '../src/domain/reference-price'
import { acceptEnd } from './ib-accept-end'
import { A_DAY, A_NEXT, A_START, A_TICKER, order } from './ib-assumed-fixture'
import { assumedHttp, refused, type AssumedHttp } from './ib-assumed-http-fixture'
import { priceOfToday } from './ib-day-fixture'
import { fixSent } from './ib-plan-fixture'

/** Tuesday 2026-12-08, 10:00 New York. */
const TUE_AM = '2026-12-08T15:00:00Z'
const ENTRY = { entryId: 1, effectiveOn: A_NEXT, numerator: 2, denominator: 1, ratioText: '2 : 1' }

/** The assumed-fills run holding 100 shares, with Monday's close and Tuesday's reference price stored, and the calendar listing a 2-for-1 split for Tuesday. */
async function listed() {
  const s = await assumedHttp(TUE_AM)
  await s.hold(100)
  await s.close(A_DAY, 310_000n)
  await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 310_000n, source: 'premarket' })
  s.f.cal.seed([{ ticker: A_TICKER, effectiveOn: A_NEXT }])
  return s
}
const resend = (s: AssumedHttp) => s.req('POST', `/api/ib/runs/${s.runId}/resend`, {})
/** Tuesday fixed with nothing sent, as a pass would fix it once unblocked. */
const fix = (s: AssumedHttp) => fixSent(s.f.repos, s.runId, A_NEXT, '10:00')
const dismiss = (s: AssumedHttp, id = 1) => s.req('POST', `/api/split-calendar/${id}/decision`, { action: 'dismiss' })

describe('the run detail while the calendar expects a split', () => {
  it('is blocked with no orders and names the entry; "sent" is none; Resend sends nothing', async () => {
    const s = await listed()
    const detail = await s.detail()
    expect(detail.plan).toMatchObject({ blocked: 'split-expected', orders: [], expectedSplit: ENTRY, date: A_NEXT })
    expect(detail.sent).toBe('none')
    expect(await resend(s)).toEqual({ status: 409, body: { error: 'ib-nothing-to-send' } })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs).toEqual([])
  })

  it('an entry dated tomorrow does not block today, and does from the evening on, when the order day is tomorrow', async () => {
    const s = await listed()
    s.f.cal.rows[0]!.effectiveOn = '2026-12-09'
    expect((await s.detail()).plan).toMatchObject({ blocked: null, expectedSplit: null })
    s.setNow('2026-12-08T22:00:00Z')
    expect((await s.detail()).plan).toMatchObject({ blocked: 'split-expected', date: '2026-12-09' })
  })

  it('dismissing the entry unblocks it: "sent" is none, and a fixed day is resent once', async () => {
    const s = await listed()
    expect(await dismiss(s)).toEqual({ status: 200, body: { ok: true } })
    const detail = await s.detail()
    expect(detail.plan).toMatchObject({ blocked: null, expectedSplit: null, date: A_NEXT })
    expect(detail.plan.orders.length).toBeGreaterThan(0)
    expect(detail.sent).toBe('none')
    expect(s.f.sent).toEqual([])

    await fix(s)
    const res = await resend(s)
    expect(res).toMatchObject({ status: 200, body: { sent: true } })
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning', 'resend'])
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text).toContain(`Infinite Buying orders for ${A_NEXT}`)
    expect((await s.detail()).sent).toBe('same')
  })

  it('entering the split by hand unblocks it and the fixed day is resent', async () => {
    const s = await listed()
    const res = await s.enterSplit({ effectiveOn: A_NEXT, ratioNum: 2, ratioDen: 1 })
    expect(res.status).toBe(201)
    // the stored price from before the split went with his entry; the next look asks the price source, which answers in the new terms
    await storeReference({ repos: s.f.repos, fetchPriceOfToday: async (_ticker, day) => priceOfToday(155_000n, day) }, A_TICKER, A_NEXT)
    const detail = await s.detail()
    expect(detail.plan).toMatchObject({ blocked: null, expectedSplit: null, shares: 200 })
    expect(detail.sent).toBe('none')
    expect(s.f.sent).toEqual([])
    await fix(s)
    expect(await resend(s)).toMatchObject({ status: 200, body: { sent: true } })
    expect(s.f.sent).toHaveLength(1)
  })

  it('a manual correction ("fix shares and price") dated on the entry\'s day unblocks it; one dated before does not', async () => {
    const s = await listed()
    expect(await s.addCorrection({ kind: 'manual', effectiveOn: A_DAY, shares: 100, avgPrice: '31.5' })).toEqual(refused('ib-manual-not-split'))
    expect((await s.detail()).plan).toMatchObject({ blocked: 'split-expected', expectedSplit: ENTRY })

    expect((await s.addCorrection({ kind: 'manual', effectiveOn: A_NEXT, shares: 200, avgPrice: '15.75' })).status).toBe(201)
    const detail = await s.detail()
    expect(detail.plan).toMatchObject({ blocked: null, expectedSplit: null, shares: 200 })
    expect(detail.sent).toBe('none')
    await fix(s)
    expect(await resend(s)).toMatchObject({ status: 200, body: { sent: true } })
  })

  it('an entry dated before the run started is not the run\'s', async () => {
    const s = await listed()
    s.f.cal.rows[0]!.effectiveOn = '2026-11-30'
    expect(A_START > '2026-11-30').toBe(true)
    expect((await s.detail()).plan).toMatchObject({ blocked: null, expectedSplit: null })
  })

  it('a paused run is paused, not split-expected', async () => {
    const s = await listed()
    expect((await s.req('PATCH', `/api/ib/runs/${s.runId}`, { status: 'paused' })).status).toBe(200)
    expect((await s.detail()).plan).toMatchObject({ blocked: 'paused', expectedSplit: ENTRY })
  })
})

describe('the orders that go out after a settle, while the calendar expects a split', () => {
  // Monday's sells are assumed filled, so cycle 1 looks ended and waits to be settled; the 04:30 job skipped the day.
  async function soldOut() {
    const s = await assumedHttp(TUE_AM)
    await s.fill('buy', 10, 300_000n, A_START)
    await s.sent(A_DAY, [order('sell', 'loc', 'quarter', 310_000n, 3), order('sell', 'limit', 'take-profit', 340_000n, 7)])
    await s.close(A_DAY, 345_000n, 350_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: A_TICKER, tradeDate: A_NEXT, price: 340_000n, source: 'premarket' })
    s.f.cal.seed([{ ticker: A_TICKER, effectiveOn: A_NEXT }])
    return s
  }

  it('POST /assumed settles the day and sends nothing; once the entry is dismissed, the fixed day of cycle 2 is resent', async () => {
    const s = await soldOut()
    const res = await acceptEnd((a) => s.settle(A_DAY, a))
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({ days: [{ date: A_DAY, fills: 2 }], orders: null })
    expect(s.f.ib.cycles).toHaveLength(2)
    expect(s.f.ib.logs.map((l) => [l.kind, l.tradeDate])).toEqual([['morning', A_DAY]])
    expect(s.f.sent).toEqual([])
    expect((await s.detail()).plan).toMatchObject({ blocked: 'split-expected', expectedSplit: ENTRY })

    await dismiss(s)
    await fix(s)
    expect(await resend(s)).toMatchObject({ status: 200, body: { sent: true } })
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text).toContain('(cycle 2)')
  })

  it('PUT /assumed/:date sends nothing either', async () => {
    const s = await soldOut()
    const res = await acceptEnd((a) => s.settleByHand(A_DAY, [{ side: 'sell', shares: 10, price: '34.5', orderKind: 'quarter' }], a))
    expect(res.status).toBe(201)
    expect(res.body).toMatchObject({ orders: null })
    expect(s.f.sent).toEqual([])
    expect(s.f.ib.logs.map((l) => l.kind)).toEqual(['morning'])
  })
})
