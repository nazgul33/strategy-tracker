import { describe, expect, it } from 'bun:test'
import { A_DAY, A_NEXT, DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp, fillBody } from './ib-assumed-http-fixture'
import { priceAtLastClose } from './ib-day-fixture'
import { foreignPending } from './ib-pending-confirm-fixture'
import { fixSent } from './ib-plan-fixture'

/** Tuesday 2026-12-08, 10:00 New York: Monday can be an assumed day. */
const TUE_AM = '2026-12-08T15:00:00Z'

// The four orders of DAY_ORDERS as the wire carries them.
const sentRow = (kind: string, type: string, side: string, price: string, shares: number) => ({ side, type, kind, price, shares, remarks: [] })
const none = { outcome: 'not-filled', fillPrice: null, feeCents: null, place: null, seen: null, highReached: false }
const MONDAY_ROWS = [
    { ...sentRow('main', 'loc', 'buy', '314000', 12), outcome: 'filled', fillPrice: '310200', feeCents: 26, place: 'close', seen: null, highReached: false },
    { ...sentRow('average', 'loc', 'buy', '305500', 12), ...none },
    { ...sentRow('quarter', 'loc', 'sell', '331000', 25), ...none },
    { ...sentRow('take-profit', 'limit', 'sell', '362000', 75), ...none, outcome: 'uncertain' },
]
const MONDAY = { date: A_DAY, close: '310200', high: '318000', flag: null, open: true, rows: MONDAY_ROWS, book: MONDAY_ROWS }

/** 100 shares held; Monday's orders were sent and its close of $31.02 fills the main buy of 12. */
async function monday() {
  const s = await assumedHttp(TUE_AM)
  priceAtLastClose(s.f)
  await s.hold(100)
  await s.sent(A_DAY, DAY_ORDERS)
  await s.close(A_DAY, 310_200n, 318_000n)
  return s
}

describe('GET /api/ib/runs/:id with assumed days', () => {
  it('the wire form of the assumed days, the count and the days a typed fill would settle', async () => {
    const s = await monday()
    const res = await s.req('GET', `/api/ib/runs/${s.runId}`)
    expect(res.status).toBe(200)
    expect(res.body.plan.assumedDays).toEqual([MONDAY])
    expect(res.body.plan.notCountedYet).toBeNull()
    expect(res.body).toMatchObject({ pendingCount: 1, sent: 'none', warnDays: [{ date: A_DAY, assumedFills: 1 }], books: { shares: 112, runFeesCents: 26 } })
    expect(res.body.plan.explain.slice(0, 4)).toEqual([
      { code: 'assumed-day', params: { date: A_DAY, close: '31.02', high: '31.80', filled: 1, notFilled: 2, uncertain: 1, notPlaced: 0, flag: '' } },
      { code: 'assumed-fill', params: { date: A_DAY, side: 'buy', type: 'loc', kind: 'main', shares: 12, price: '31.40', fillPrice: '31.02', place: 'close', seen: '', at: '', session: '' } },
      { code: 'assumed-uncertain', params: { date: A_DAY, kind: 'take-profit', shares: 75, price: '36.20', high: '31.80' } },
      { code: 'mode', params: { kind: res.body.plan.kind } },
    ])
  })

  it('the runs list carries the count', async () => {
    const s = await monday()
    const list = await s.req('GET', '/api/ib/runs')
    expect(list.body).toMatchObject([{ id: s.runId, pendingCount: 1, shares: 112 }])
    // A typed fill settles Monday: nothing is open any more.
    expect((await s.addFill(fillBody('buy', 5, '31', A_DAY, 'main'))).status).toBe(201)
    expect((await s.req('GET', '/api/ib/runs')).body).toMatchObject([{ pendingCount: 0, shares: 105 }])
    expect((await s.req('GET', `/api/ib/runs/${s.runId}`)).body).toMatchObject({ pendingCount: 0, warnDays: [], plan: { assumedDays: [], notCountedYet: null } })
  })

  it('the detail and the runs list carry waitingCount: the waiting screenshot rows, apart from the open days', async () => {
    const s = await monday()
    const list = async () => (await s.req('GET', '/api/ib/runs')).body
    const detail = async () => (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
    expect(await detail()).toMatchObject({ pendingCount: 1, waitingCount: 0 })
    expect(await list()).toMatchObject([{ pendingCount: 1, waitingCount: 0 }])
    const first = await s.pending({ shares: 12, price: 310_200n, orderPrice: 314_000n })
    await s.pending({ shares: 3, price: 310_000n }, false)
    expect(await detail()).toMatchObject({ pendingCount: 1, waitingCount: 2 })
    expect(await list()).toMatchObject([{ pendingCount: 1, waitingCount: 2 }])
    // Another run's rows are not counted; a decided row stops counting.
    const other = (await s.req('POST', '/api/ib/runs', { name: 'other', ticker: 'SOXL', poolCents: 200_000 })).body.id as number
    await s.f.repos.ibPendingRepo.insertMany([foreignPending(other, A_DAY)])
    await s.req('POST', `/api/ib/runs/${s.runId}/pending/${first}/reject`)
    expect(await detail()).toMatchObject({ waitingCount: 1 })
    expect((await list()).map((r: { id: number; waitingCount: number }) => [r.id, r.waitingCount])).toEqual([[s.runId, 1], [other, 1]])
  })

  it('a run with nothing sent has every field, empty', async () => {
    const s = await assumedHttp(TUE_AM)
    priceAtLastClose(s.f)
    await s.close(A_DAY, 310_200n)
    const { body } = await s.req('GET', `/api/ib/runs/${s.runId}`)
    expect(body).toMatchObject({ pendingCount: 0, sent: 'none', warnDays: [], plan: { blocked: null, assumedDays: [], notCountedYet: null } })
    expect(body.plan.explain[0].code).toBe('mode')
  })

  it('after the session the day whose close is not in yet is named, and is not one of the days', async () => {
    const s = await monday()
    await s.sent(A_NEXT, DAY_ORDERS)
    s.setNow('2026-12-08T22:00:00Z')
    const { body } = await s.req('GET', `/api/ib/runs/${s.runId}`)
    expect(body.plan).toMatchObject({ date: '2026-12-09', blocked: 'no-close', notCountedYet: A_NEXT, assumedDays: [MONDAY] })
    expect(body).toMatchObject({ pendingCount: 1, sent: 'none', warnDays: [{ date: A_DAY, assumedFills: 1 }, { date: A_NEXT, assumedFills: null }] })
  })

  it('the run carries the day from which unbooked days are assumed, or null', async () => {
    const s = await monday()
    expect((await s.req('GET', `/api/ib/runs/${s.runId}`)).body.run).toMatchObject({ id: s.runId, assumeFrom: '2026-12-01' })
    expect((await s.req('GET', '/api/ib/runs')).body[0]).toMatchObject({ id: s.runId, assumeFrom: '2026-12-01' })
    s.f.ib.runs[0]!.assumeFrom = null
    expect((await s.req('GET', `/api/ib/runs/${s.runId}`)).body.run.assumeFrom).toBeNull()
    expect((await s.req('GET', '/api/ib/runs')).body[0].assumeFrom).toBeNull()
  })

  it('sent follows the orders sent for the order day', async () => {
    const s = await monday()
    await s.f.repos.ibRefPriceRepo.insertIfAbsent({ ticker: 'TQQQ', tradeDate: A_NEXT, price: 311_000n, source: 'premarket' })
    await fixSent(s.f.repos, s.runId, A_NEXT, '10:00')
    expect(s.f.ib.logs.at(-1)).toMatchObject({ tradeDate: A_NEXT, kind: 'morning' })
    const sent = (await s.req('GET', `/api/ib/runs/${s.runId}`)).body
    expect(sent).toMatchObject({ sent: 'same', warnDays: [{ date: A_DAY, assumedFills: 1 }, { date: A_NEXT, assumedFills: null }] })
    expect((await s.addFill(fillBody('buy', 5, '31', A_DAY, 'main'))).status).toBe(201)
    expect((await s.req('GET', `/api/ib/runs/${s.runId}`)).body).toMatchObject({ sent: 'differs', warnDays: [{ date: A_NEXT, assumedFills: null }] })
  })
})
