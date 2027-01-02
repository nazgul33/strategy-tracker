import { describe, test, expect } from 'bun:test'
import { createRun } from './http-fakes'
import { BASE, TUE_AM, ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn } from './ib-http-fixture'
import { seedRef } from './ib-day-fixture'

describe('GET /api/ib/runs', () => {
  test('lists a summary per run, ascending id, whatever the status', async () => {
    const s = await ibSetup(TUE_AM)
    const a = await newIbRun(s, { name: 'a' })
    const b = await newIbRun(s, { name: 'b', ticker: 'SOXL' })
    s.f.ib.runs[1]!.status = 'closed'
    const res = await s.req('GET', '/api/ib/runs')
    expect(res.status).toBe(200)
    expect(res.body.map((r: { id: number }) => r.id)).toEqual([a, b])
    expect(res.body[0]).toEqual({
      id: a, name: 'a', ticker: 'TQQQ', status: 'active', costPpm: 700, createdAt: expect.any(String), pauseCause: null, assumeFrom: '2026-12-08', closedOn: null,
      settings: {
        splits: 40, poolCents: 200_000, volatilityPpm: 150_000, takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000,
        midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30, compounding: false,
      },
      cycleSeq: 1, kind: 'first-buy', reverseDay: 0, t: '0.000', shares: 0, cashCents: 200_000, surplusCents: 0, valueCents: null, pendingCount: 0, waitingCount: 0, splitHold: null, blocked: null,
    })
    expect(res.body[1]).toMatchObject({ id: b, status: 'closed', cycleSeq: 1 })
  })
  test('an ended cycle is frozen into the next one', async () => {
    const s = await ibSetup('2026-12-10T15:00:00Z')
    const id = await newIbRun(s, { splits: 20 })
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 9, 110_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 9, 120_000n, '2026-12-08')
    const res = await s.req('GET', '/api/ib/runs')
    expect(res.body[0]).toMatchObject({ cycleSeq: 2, kind: 'first-buy', cashCents: 200_000, surplusCents: 900 })
    expect(s.f.ib.cycles).toHaveLength(2)
  })
})

describe('GET /api/ib/runs/:id', () => {
  test('a new run on a trading morning', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { costPpm: 0 })
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await seedRef(s.f, '2026-12-08', 100_000n)
    const res = await s.req('GET', `/api/ib/runs/${id}`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      run: { id, name: 'ib', ticker: 'TQQQ', status: 'active', costPpm: 0, pauseCause: null, settings: { splits: 40, poolCents: 200_000 } },
      today: '2026-12-08', nowTime: expect.stringMatching(/^\d\d:\d\d$/),
      lastClose: { date: '2026-12-07', close: '100000' },
      cycle: { seq: 1, startDate: '2026-12-08', endDate: null, poolCents: 200_000, surplusCents: 0, splits: 40, ended: false, feesCents: 0, realizedCents: 0 },
      books: { shares: 0, avg: null, cashCents: 200_000, surplusCents: 0, evalCents: 0, valueCents: 200_000, runFeesCents: 0 },
      plan: {
        date: '2026-12-08', provisional: false, blocked: null, kind: 'first-buy', mode: 'normal', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
        t: '0.000', shares: 0, avg: null, cashCents: 200_000, budgetCents: 5_000, starPrice: null, starPpm: null, reverseOnPrice: false,
        ref: { price: '100000', source: 'premarket' }, lastClose: '100000', prevCloses: ['100000'],
      },
      splitHold: null,
    })
    expect(res.body.plan.orders[0]).toMatchObject({ side: 'buy', type: 'loc', kind: 'main', price: '110000', shares: 4 })
    expect(res.body.plan.buyAmountCents).toBe(5_000)
    expect(res.body.plan.explain.length).toBeGreaterThan(0)
  })
  test('fillDate is the last trading day whose close has passed', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-01')
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body).toMatchObject({ today: '2026-12-08', fillDate: '2026-12-07' })
    s.setNow('2026-12-08T22:00:00Z')
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body).toMatchObject({ today: '2026-12-08', fillDate: '2026-12-08' })
  })
  test("fillDate is never before the first cycle's start: on a run's first day before the close it is that day", async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body).toMatchObject({ today: '2026-12-08', fillDate: '2026-12-08' })
  })
  describe("fillDate is never before the latest cycle's start, unless that start is after today", () => {
    /** A cycle from 12-07 sold out on 12-08: the next cycle starts on the morning after the sell-out. */
    const soldOut = async (nowIso: string) => {
      const s = await ibSetup(nowIso)
      const id = await newIbRun(s, { splits: 20 })
      startCycleOn(s, id, '2026-12-07')
      await seedIbFill(s, id, 'buy', 9, 110_000n, '2026-12-07')
      await seedIbFill(s, id, 'sell', 9, 120_000n, '2026-12-08')
      return { s, id }
    }
    test('a second cycle that starts today: before the close the default is that day, not the day before', async () => {
      const { s, id } = await soldOut('2026-12-09T15:00:00Z')
      const body = (await s.req('GET', `/api/ib/runs/${id}`)).body
      expect(body).toMatchObject({ today: '2026-12-09', cycle: { seq: 2, startDate: '2026-12-09' }, fillDate: '2026-12-09' })
    })
    test('a second cycle that started yesterday: the default is not before it', async () => {
      const { s, id } = await soldOut('2026-12-10T15:00:00Z')
      const body = (await s.req('GET', `/api/ib/runs/${id}`)).body
      expect(body).toMatchObject({ cycle: { seq: 2, startDate: '2026-12-09' } })
      expect(body.fillDate >= '2026-12-09').toBe(true)
    })
    test('the evening of a sell-out day: the next cycle starts tomorrow and the default is not tomorrow', async () => {
      const { s, id } = await soldOut('2026-12-08T22:00:00Z')
      const body = (await s.req('GET', `/api/ib/runs/${id}`)).body
      expect(body).toMatchObject({ today: '2026-12-08', cycle: { seq: 2, startDate: '2026-12-09' }, fillDate: '2026-12-08' })
    })
  })
  test('a stored reference price makes the plan final', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: '2026-12-08', price: 105_000n, source: 'premarket' })
    const { plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(plan).toMatchObject({ provisional: false, ref: { price: '105000', source: 'premarket' } })
    expect(plan.orders[0].price).toBe('115500')
  })
  test('with no close stored the plan is blocked and the page still answers', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const res = await s.req('GET', `/api/ib/runs/${id}`)
    expect(res.status).toBe(200)
    expect(res.body.lastClose).toBeNull()
    expect(res.body.plan).toMatchObject({ blocked: 'no-close', orders: [], lastClose: null, cashCents: 200_000 })
    expect(res.body.books.valueCents).toBeNull()
  })
  test('the plan carries the fills of earlier days; the books carry every fill', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    startCycleOn(s, id, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await seedIbFill(s, id, 'buy', 9, 110_000n, '2026-12-07')
    await seedIbFill(s, id, 'buy', 1, 100_000n, '2026-12-08')
    const { books, plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(books).toMatchObject({ shares: 10, cashCents: 200_000 - 9_900 - 1_000 })
    expect(plan).toMatchObject({ shares: 9, avg: '110000', cashCents: 190_100, kind: 'first-half' })
  })
  test('Saturday after the close: Monday is the order day, as a first buy, and no log row is written', async () => {
    const s = await ibSetup('2026-12-05T16:00:00Z')
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-04', 100_000n)
    const { plan } = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(plan).toMatchObject({ date: '2026-12-07', provisional: false, kind: 'first-buy', blocked: 'no-price', orders: [], ref: null })
    expect(s.f.ib.logs).toHaveLength(0)
  })
  test('a closed run is blocked as a paused one', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).status).toBe(200)
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.plan).toMatchObject({ blocked: 'paused', orders: [] })
  })
})

describe('GET /api/ib/runs/:id/cycles', () => {
  test('newest first', async () => {
    const s = await ibSetup('2026-12-10T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 9, 110_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 9, 120_000n, '2026-12-08', 4)
    await s.req('GET', `/api/ib/runs/${id}`)
    const res = await s.req('GET', `/api/ib/runs/${id}/cycles`)
    expect(res.status).toBe(200)
    expect(res.body).toEqual([
      { id: expect.any(Number), seq: 2, startDate: '2026-12-09', endDate: null, poolCents: 200_000, surplusCents: 896, splits: 20, volatilityPpm: 150_000, costPpm: 0, feesCents: 0, realizedCents: 0, ended: false, laterSplits: [], days: 0, highestT: null, reverseDays: 0 },
      { id: expect.any(Number), seq: 1, startDate: '2026-12-07', endDate: '2026-12-08', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0, feesCents: 4, realizedCents: 896, ended: true, laterSplits: [], days: 2, highestT: null, reverseDays: 0 },
    ])
  })
})

describe('other runs', () => {
  test('an MR run, a VR run, an unknown id and a malformed id answer 404 on every route', async () => {
    const s = await ibSetup(TUE_AM)
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100_000 })
    const vr = (await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 })).body.id as number
    const settings = { ...BASE, splits: 40, volatilityPpm: 150_000, takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30, compounding: false, costPpm: 700 }
    for (const id of [mr, vr, 99_999_999, 'abc']) {
      const notFound = { status: 404, body: { error: 'not found' } }
      expect(await s.req('GET', `/api/ib/runs/${id}`)).toEqual(notFound)
      expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).toEqual(notFound)
      expect(await s.req('POST', `/api/ib/runs/${id}/settings`, settings)).toEqual(notFound)
      expect(await s.req('GET', `/api/ib/runs/${id}/cycles`)).toEqual(notFound)
    }
  })
})


describe('GET /api/ib/runs: a plan a price of today blocks', () => {
  /** Two runs of one ticker with the close of the day before and today's price; the second is paused. */
  async function priced(price: bigint) {
    const s = await ibSetup(TUE_AM)
    await newIbRun(s, { name: 'a' })
    await newIbRun(s, { name: 'b' })
    for (const run of s.f.ib.runs) run.createdAt = '2026-12-01 12:00:00'
    s.f.ib.runs[1]!.status = 'paused'
    await seedClose(s, 'TQQQ', '2026-12-07', 120_000n)
    await seedRef(s.f, '2026-12-08', price)
    const blocked = async () => (await s.req('GET', '/api/ib/runs')).body.map((r: { blocked: string | null }) => r.blocked)
    return { s, blocked }
  }

  test('a jump of today: split-jump on the active run, null on the paused one', async () => {
    const x = await priced(60_000n)
    expect(await x.blocked()).toEqual(['split-jump', null])
  })

  test('a split reported and not recorded is the reason the run page gives: the row names none', async () => {
    const x = await priced(60_000n)
    await x.s.f.repos.priceSplitPendingRepo.put([{ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1, quiet: false }])
    expect(await x.blocked()).toEqual([null, null])
  })

  test('a counted split of today and a price from before it: price-old-terms', async () => {
    const x = await priced(120_000n)
    await x.s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
    expect(await x.blocked()).toEqual(['price-old-terms', null])
  })

  test('after the close the order day is the next one, which today\'s price does not block: null', async () => {
    const AFTER_CLOSE = '2026-12-08T22:00:00Z'
    const jump = await priced(60_000n)
    jump.s.setNow(AFTER_CLOSE)
    expect(await jump.blocked()).toEqual([null, null])
    const old = await priced(120_000n)
    await old.s.f.repos.priceSplitRepo.recordOwner({ ticker: 'TQQQ', effectiveOn: '2026-12-08', numerator: 2, denominator: 1 })
    old.s.setNow(AFTER_CLOSE)
    expect(await old.blocked()).toEqual([null, null])
  })

  test('an ordinary price: null', async () => {
    expect(await (await priced(120_000n)).blocked()).toEqual([null, null])
  })
})
