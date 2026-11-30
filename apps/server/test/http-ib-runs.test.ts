import { describe, test, expect } from 'bun:test'
import { createRun } from './http-fakes'
import { ibSetup, newIbRun, seedClose, seedIbFill, startCycleOn, type IbSetup } from './ib-http-fixture'

const TUE_AM = '2026-12-08T15:00:00Z'
const BASE = { name: 'ib', ticker: 'TQQQ', poolCents: 200_000 }

const settingsOf = async (s: IbSetup, id: number) => (await s.req('GET', `/api/ib/runs/${id}`)).body.run

describe('auth', () => {
  test('401 without a token', async () => {
    const { app } = await ibSetup(TUE_AM)
    expect((await app.request('/api/ib/runs')).status).toBe(401)
  })
})

describe('POST /api/ib/runs', () => {
  test('applies the defaults of a TQQQ run and starts cycle 1 today', async () => {
    const s = await ibSetup(TUE_AM)
    const res = await s.req('POST', '/api/ib/runs', BASE)
    expect(res.status).toBe(201)
    expect(res.body).toEqual({ id: s.f.ib.runs[0]!.id })
    expect(s.f.ib.runs[0]).toMatchObject({
      ticker: 'TQQQ', name: 'ib', costPpm: 700, splits: 40, poolCents: 200_000, volatilityPpm: 150_000, takeProfitPpm: 150_000, takeProfitType: 'normal',
      acceptancePpm: 300_000, firstBigPpm: 100_000, midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30, compounding: false, status: 'active',
    })
    expect(s.f.ib.cycles).toHaveLength(1)
    expect(s.f.ib.cycles[0]).toMatchObject({ seq: 1, startDate: '2026-12-08', poolCents: 200_000, surplusCents: 0, costPpm: 700, openFillId: 0 })
  })
  test('a SOXL run defaults to 200_000 twice', async () => {
    const s = await ibSetup(TUE_AM)
    await newIbRun(s, { ticker: 'SOXL' })
    expect(s.f.ib.runs[0]).toMatchObject({ volatilityPpm: 200_000, takeProfitPpm: 200_000 })
  })
  test('honours every supplied field', async () => {
    const s = await ibSetup(TUE_AM)
    const body = {
      splits: 20, volatilityPpm: 100_000, takeProfitPpm: 120_000, takeProfitType: 'loc', acceptancePpm: 250_000, firstBigPpm: 0, midBigPpm: 250_000,
      ladderCoverPpm: 200_000, ladderMaxRows: 0, compounding: true, costPpm: 0,
    }
    await newIbRun(s, body)
    expect(s.f.ib.runs[0]).toMatchObject(body)
    expect(s.f.ib.cycles[0]).toMatchObject({ splits: 20, volatilityPpm: 100_000, costPpm: 0 })
  })
  test('the limits are accepted', async () => {
    const s = await ibSetup(TUE_AM)
    const res = await s.req('POST', '/api/ib/runs', {
      ...BASE, name: 'n'.repeat(128), ticker: 't'.repeat(16), poolCents: 2_147_483_647, volatilityPpm: 999_999, takeProfitPpm: 5_000_000,
      acceptancePpm: 999_999, firstBigPpm: 999_999, midBigPpm: 999_999, ladderCoverPpm: 999_999, ladderMaxRows: 30,
    })
    expect(res.status).toBe(201)
  })

  const bad: [string, Record<string, unknown>][] = [
    ['name', { name: ' ' }], ['name', { name: 5 }], ['name', { name: 'x'.repeat(129) }],
    ['ticker', { ticker: '' }], ['ticker', { ticker: undefined }], ['ticker', { ticker: 'x'.repeat(17) }],
    ['poolCents', { poolCents: undefined }], ['poolCents', { poolCents: '100' }], ['poolCents', { poolCents: 1.5 }], ['poolCents', { poolCents: 39 }],
    ['poolCents', { poolCents: 2_147_483_648 }], ['poolCents', { splits: 20, poolCents: 19 }],
    ['splits', { splits: 25 }], ['splits', { splits: '20' }],
    ['volatilityPpm', { volatilityPpm: 0 }], ['volatilityPpm', { volatilityPpm: 1_000_000 }], ['volatilityPpm', { volatilityPpm: 1.5 }],
    ['takeProfitPpm', { takeProfitPpm: 0 }], ['takeProfitPpm', { takeProfitPpm: 5_000_001 }],
    ['takeProfitType', { takeProfitType: 'x' }],
    ['acceptancePpm', { acceptancePpm: 0 }], ['acceptancePpm', { acceptancePpm: 1_000_000 }],
    ['firstBigPpm', { firstBigPpm: -1 }], ['firstBigPpm', { firstBigPpm: 300_001 }], ['firstBigPpm', { acceptancePpm: 100_000, firstBigPpm: 100_001 }],
    ['midBigPpm', { midBigPpm: -1 }], ['midBigPpm', { midBigPpm: 300_001 }],
    ['ladderCoverPpm', { ladderCoverPpm: 0 }], ['ladderCoverPpm', { ladderCoverPpm: 1_000_000 }],
    ['ladderMaxRows', { ladderMaxRows: -1 }], ['ladderMaxRows', { ladderMaxRows: 31 }],
    ['compounding', { compounding: 'yes' }], ['compounding', { compounding: 1 }],
    ['costPpm', { costPpm: 5 }], ['costPpm', { costPpm: 1_000_010 }], ['costPpm', { costPpm: -10 }],
  ]
  for (const [field, patch] of bad) {
    test(`${field} ${JSON.stringify(patch)} is refused`, async () => {
      const s = await ibSetup(TUE_AM)
      expect(await s.req('POST', '/api/ib/runs', { ...BASE, ...patch })).toEqual({ status: 400, body: { error: `invalid ${field}` } })
      expect(s.f.ib.runs).toHaveLength(0)
    })
  }

  test('a taken name answers 409, whichever strategy holds it', async () => {
    const s = await ibSetup(TUE_AM)
    await newIbRun(s)
    expect(await s.req('POST', '/api/ib/runs', BASE)).toEqual({ status: 409, body: { error: 'ib-name-taken' } })
    await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100_000 })
    expect((await s.req('POST', '/api/ib/runs', { ...BASE, name: 'mr' })).status).toBe(409)
    expect((await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 })).status).toBe(201)
    expect((await s.req('POST', '/api/ib/runs', { ...BASE, name: 'vr' })).body).toEqual({ error: 'ib-name-taken' })
  })
})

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
      id: a, name: 'a', ticker: 'TQQQ', status: 'active', costPpm: 700, createdAt: expect.any(String), holdReason: null, assumeFrom: '2026-12-08',
      settings: {
        splits: 40, poolCents: 200_000, volatilityPpm: 150_000, takeProfitPpm: 150_000, takeProfitType: 'normal', acceptancePpm: 300_000, firstBigPpm: 100_000,
        midBigPpm: 150_000, ladderCoverPpm: 300_000, ladderMaxRows: 30, compounding: false,
      },
      cycleSeq: 1, kind: 'first-buy', reverseDay: 0, t: '0.000', shares: 0, cashCents: 200_000, surplusCents: 0, valueCents: null, pendingCount: 0,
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
    const res = await s.req('GET', `/api/ib/runs/${id}`)
    expect(res.status).toBe(200)
    expect(res.body).toMatchObject({
      run: { id, name: 'ib', ticker: 'TQQQ', status: 'active', costPpm: 0, holdReason: null, settings: { splits: 40, poolCents: 200_000 } },
      today: '2026-12-08',
      lastClose: { date: '2026-12-07', close: '100000' },
      cycle: { seq: 1, startDate: '2026-12-08', endDate: null, poolCents: 200_000, surplusCents: 0, splits: 40, ended: false, feesCents: 0, realizedCents: 0 },
      books: { shares: 0, avg: null, cashCents: 200_000, surplusCents: 0, evalCents: 0, valueCents: 200_000, runFeesCents: 0 },
      plan: {
        date: '2026-12-08', provisional: true, blocked: null, kind: 'first-buy', mode: 'normal', reverseDay: 0, reverseEnteredOn: null, reverseReason: null,
        returned: false, t: '0.000', shares: 0, avg: null, cashCents: 200_000, unitCents: 5_000, starPrice: null, starPpm: null,
        ref: { price: '100000', source: 'provisional-close' }, lastClose: '100000', prevCloses: ['100000'],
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
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body).toMatchObject({ today: '2026-12-08', fillDate: '2026-12-07' })
    s.setNow('2026-12-08T22:00:00Z')
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body).toMatchObject({ today: '2026-12-08', fillDate: '2026-12-08' })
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
    expect(plan).toMatchObject({ date: '2026-12-07', provisional: true, kind: 'first-buy', blocked: null })
    expect(plan.orders[0]).toMatchObject({ kind: 'main', price: '110000' })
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
      { id: expect.any(Number), seq: 2, startDate: '2026-12-09', endDate: null, poolCents: 200_000, surplusCents: 896, splits: 20, volatilityPpm: 150_000, costPpm: 0, feesCents: 0, realizedCents: 0, ended: false, laterSplits: [] },
      { id: expect.any(Number), seq: 1, startDate: '2026-12-07', endDate: '2026-12-08', poolCents: 200_000, surplusCents: 0, splits: 20, volatilityPpm: 150_000, costPpm: 0, feesCents: 4, realizedCents: 896, ended: true, laterSplits: [] },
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

describe('PATCH /api/ib/runs/:id', () => {
  test('an unknown status is 400', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'x' })).toEqual({ status: 400, body: { error: 'invalid status' } })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, {})).toEqual({ status: 400, body: { error: 'invalid status' } })
  })
  test('closed runs cannot be resumed and a same-status change is refused', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).toEqual({ status: 409, body: { error: 'invalid transition' } })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).toEqual({ status: 200, body: { ok: true } })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).toEqual({ status: 409, body: { error: 'invalid transition' } })
    expect(s.f.ib.runs[0]!.status).toBe('closed')
  })
  test('a run held for a suspected split is not resumed by a status change', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    Object.assign(s.f.ib.runs[0]!, { status: 'paused', holdReason: 'split-suspected' })
    s.f.ib.holds.push({ id: 1, runId: id, fromDate: '2026-12-08', toDate: null, reason: 'split-suspected' })
    expect(await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).toEqual({ status: 409, body: { error: 'ib-split-hold' } })
    expect(s.f.ib.runs[0]).toMatchObject({ status: 'paused', holdReason: 'split-suspected' })
    expect(s.f.ib.holds[0]!.toDate).toBeNull()
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })).status).toBe(200)
    expect(s.f.ib.runs[0]).toMatchObject({ status: 'closed', holdReason: null })
    expect(s.f.ib.holds[0]!.toDate).toBe('2026-12-08')
  })
})

describe('pause intervals', () => {
  test('pausing on a trading morning before any log row starts today', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })).status).toBe(200)
    expect(s.f.ib.runs[0]!.status).toBe('paused')
    expect(s.f.ib.holds).toEqual([{ id: expect.any(Number), runId: id, fromDate: '2026-12-08', toDate: null, reason: 'owner' }])
  })
  test('pausing after the morning was sent starts on the next trading day', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.f.repos.ibDayLogRepo.insert({ runId: id, tradeDate: '2026-12-08', kind: 'morning', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 1 })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect(s.f.ib.holds[0]).toMatchObject({ fromDate: '2026-12-09', toDate: null, reason: 'owner' })
  })
  test('a day served only by a resend row counts as sent: pausing starts the hold on the next trading day', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.f.repos.ibDayLogRepo.insert({ runId: id, tradeDate: '2026-12-08', kind: 'resend', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 1 })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect(s.f.ib.holds[0]).toMatchObject({ fromDate: '2026-12-09', toDate: null, reason: 'owner' })
  })
  test('a log row of another kind does not count as the morning', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.f.repos.ibDayLogRepo.insert({ runId: id, tradeDate: '2026-12-08', kind: 'provisional', stateJson: '{}', ordersJson: '[]', explainJson: '[]', engineVersion: 1 })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect(s.f.ib.holds[0]).toMatchObject({ fromDate: '2026-12-08' })
  })
  test('resuming on a trading morning ends the interval today', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    expect((await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })).status).toBe(200)
    expect(s.f.ib.holds[0]).toMatchObject({ fromDate: '2026-12-08', toDate: '2026-12-08' })
    expect(s.f.ib.runs[0]!.status).toBe('active')
  })
  test('resuming after the close ends the interval on the next trading day', async () => {
    const s = await ibSetup('2026-12-08T22:00:00Z')
    const id = await newIbRun(s)
    Object.assign(s.f.ib.runs[0]!, { status: 'paused' })
    s.f.ib.holds.push({ id: 1, runId: id, fromDate: '2026-12-08', toDate: null, reason: 'owner' })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'active' })
    expect(s.f.ib.holds[0]!.toDate).toBe('2026-12-09')
  })
  test('closing a paused run ends the interval too', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'paused' })
    await s.req('PATCH', `/api/ib/runs/${id}`, { status: 'closed' })
    expect(s.f.ib.holds[0]!.toDate).toBe('2026-12-08')
  })
})

describe('POST /api/ib/runs/:id/settings', () => {
  const full = (run: Record<string, any>, over: Record<string, unknown> = {}) => ({ ...run.settings, costPpm: run.costPpm, ...over })

  test('204 and the run holds the new values', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const run = await settingsOf(s, id)
    const res = await s.req('POST', `/api/ib/runs/${id}/settings`, full(run, { compounding: true, ladderMaxRows: 10, costPpm: 0 }))
    expect(res).toEqual({ status: 204, body: null })
    expect(s.f.ib.runs[0]).toMatchObject({ compounding: true, ladderMaxRows: 10, costPpm: 0 })
  })
  test('every field is required and validated', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s)
    const run = await settingsOf(s, id)
    for (const k of Object.keys(full(run))) {
      const body = full(run)
      delete body[k]
      expect(await s.req('POST', `/api/ib/runs/${id}/settings`, body)).toEqual({ status: 400, body: { error: `invalid ${k}` } })
    }
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, full(run, { firstBigPpm: 300_001 }))).body).toEqual({ error: 'invalid firstBigPpm' })
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, full(run, { costPpm: 5 }))).body).toEqual({ error: 'invalid costPpm' })
    expect((await s.req('POST', `/api/ib/runs/${id}/settings`, full(run, { splits: 25 }))).body).toEqual({ error: 'invalid splits' })
  })
  test('a new take-profit rate changes the take-profit price on the next read', async () => {
    const s = await ibSetup('2026-12-08T15:00:00Z')
    const id = await newIbRun(s, { costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    await seedIbFill(s, id, 'buy', 9, 110_000n, '2026-12-07')
    const tp = async () => (await s.req('GET', `/api/ib/runs/${id}`)).body.plan.orders.find((o: { kind: string }) => o.kind === 'take-profit').price
    expect(await tp()).toBe('126500')
    await s.req('POST', `/api/ib/runs/${id}/settings`, full(await settingsOf(s, id), { takeProfitPpm: 200_000 }))
    expect(await tp()).toBe('132000')
  })
  test('a new split count leaves the current cycle alone', async () => {
    const s = await ibSetup(TUE_AM)
    const id = await newIbRun(s, { splits: 20, poolCents: 220_000 })
    await seedClose(s, 'TQQQ', '2026-12-07', 100_000n)
    const unit = async () => (await s.req('GET', `/api/ib/runs/${id}`)).body.plan.unitCents
    expect(await unit()).toBe(11_000)
    await s.req('POST', `/api/ib/runs/${id}/settings`, full(await settingsOf(s, id), { splits: 40, poolCents: 100_000 }))
    expect(await unit()).toBe(11_000)
    expect(s.f.ib.cycles[0]).toMatchObject({ splits: 20, poolCents: 220_000 })
    expect((await s.req('GET', `/api/ib/runs/${id}`)).body.run.settings).toMatchObject({ splits: 40, poolCents: 100_000 })
  })
  test('a fee change freezes an ended cycle first, so the ended cycle keeps its rate', async () => {
    const s = await ibSetup('2026-12-10T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, poolCents: 220_000, costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedIbFill(s, id, 'buy', 10, 110_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 10, 120_000n, '2026-12-08')
    expect(s.f.ib.cycles).toHaveLength(1)
    const { id: _id, strategyKey: _k, ticker: _t, name: _n, status: _s, createdAt: _c, holdReason: _h, costPpm: _p, ...settings } = s.f.ib.runs[0]!
    const res = await s.req('POST', `/api/ib/runs/${id}/settings`, { ...settings, costPpm: 10_000 })
    expect(res.status).toBe(204)
    expect(s.f.ib.runs[0]!.costPpm).toBe(10_000)
    expect(s.f.ib.cycles.map((c) => [c.seq, c.costPpm])).toEqual([[1, 0], [2, 10_000]])
  })
  test('the fee rate is per cycle', async () => {
    const s = await ibSetup('2026-12-10T15:00:00Z')
    const id = await newIbRun(s, { splits: 20, poolCents: 220_000, costPpm: 0 })
    startCycleOn(s, id, '2026-12-07')
    await seedClose(s, 'TQQQ', '2026-12-09', 100_000n)
    await seedIbFill(s, id, 'buy', 10, 110_000n, '2026-12-07')
    await seedIbFill(s, id, 'sell', 10, 120_000n, '2026-12-08')
    const before = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(before.cycle).toMatchObject({ seq: 2, costPpm: 0 })
    expect(before.plan.orders[0]).toMatchObject({ kind: 'main', price: '110000', shares: 10 })

    await s.req('POST', `/api/ib/runs/${id}/settings`, full(before.run, { costPpm: 10_000 }))
    const after = (await s.req('GET', `/api/ib/runs/${id}`)).body
    expect(after.run.costPpm).toBe(10_000)
    expect(after.cycle).toMatchObject({ seq: 2, costPpm: 10_000 })
    expect(after.plan.orders[0]).toMatchObject({ kind: 'main', shares: 9 })
    const cycles = (await s.req('GET', `/api/ib/runs/${id}/cycles`)).body
    expect(cycles.map((c: { seq: number; costPpm: number }) => [c.seq, c.costPpm])).toEqual([[2, 10_000], [1, 0]])
  })
})
