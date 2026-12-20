import { describe, test, expect } from 'bun:test'
import { createRun, json } from './http-fakes'
import { DAY_ORDERS } from './ib-assumed-fixture'
import { assumedHttp } from './ib-assumed-http-fixture'
import { foreignPending } from './ib-pending-confirm-fixture'
import { shownRows } from './ib-view-rows'

const NOT_FOUND = { status: 404, body: { error: 'not found' } }
const NOT_PENDING = { status: 409, body: { error: 'ib-not-pending' } }
const GOOD = { side: 'sell', shares: 4, price: '36.20', filledOn: '2026-12-07' }

async function withRun() {
  const s = await assumedHttp()
  return { ...s, base: `/api/ib/runs/${s.runId}/pending` }
}

describe('GET /api/ib/runs/:id/pending', () => {
  test('waiting rows only, ascending day then id, in the exact wire shape', async () => {
    const s = await withRun()
    await s.sent('2026-12-07', DAY_ORDERS)
    await s.close('2026-12-07', 310_200n, 318_000n)
    const late = await s.pending({ filledOn: '2026-12-10', dupPrice: 310_300n, captureId: 9 }, false)
    const first = await s.pending({ orderPrice: 314_000n, fee: 32 })
    const rejected = await s.pending({ filledOn: '2026-12-01', captureId: 8 }, false)
    await s.req('POST', `${s.base}/${rejected}/reject`)
    const res = await s.req('GET', s.base)
    expect(res.status).toBe(200)
    expect(res.body.map((r: { id: number }) => r.id)).toEqual([first, late])
    expect(Object.keys(res.body[0]).sort()).toEqual([
      'bookKind', 'captureId', 'createdAt', 'cycleClosed', 'dateAfterToday', 'dateRead', 'dupPrice', 'edited', 'fee', 'filledOn', 'grownFrom', 'hasImage', 'id', 'imageKept', 'label', 'order', 'orderKind', 'orderPrice', 'price', 'shares', 'side',
    ])
    expect(res.body[0]).toEqual({
      id: first, captureId: 7, side: 'buy', shares: 12, price: '310200', fee: 32, filledOn: '2026-12-07', dateRead: true, dateAfterToday: false,
      dupPrice: null, orderPrice: '314000', hasImage: true, imageKept: false, createdAt: expect.any(String), label: 'as-expected', edited: false, cycleClosed: false,
      orderKind: null, bookKind: 'main', grownFrom: null,
      order: { side: 'buy', type: 'loc', kind: 'main', price: '314000', shares: 12, outcome: 'filled', fillPrice: '310200' },
    })
    expect(res.body[1]).toMatchObject({ id: late, dateAfterToday: true, hasImage: false, imageKept: false, dupPrice: '310300', fee: null, label: 'no-orders', order: null })
  })

  test('an empty run answers an empty list', async () => {
    const s = await withRun()
    expect(await s.req('GET', s.base)).toEqual({ status: 200, body: [] })
  })
})

describe('PUT /api/ib/runs/:id/pending/:pid', () => {
  test('204 and the row holds the typed values; a date after today is accepted', async () => {
    const s = await withRun()
    const pid = await s.pending()
    expect(await s.req('PUT', `${s.base}/${pid}`, { ...GOOD, fee: '0.25' })).toEqual({ status: 204, body: null })
    expect(await s.f.repos.ibPendingRepo.get(s.runId, pid)).toMatchObject({ side: 'sell', shares: 4, price: 362_000n, fee: 25 })
    expect(await s.req('PUT', `${s.base}/${pid}`, { ...GOOD, filledOn: '2026-12-31' })).toEqual({ status: 204, body: null })
    expect((await s.f.repos.ibPendingRepo.get(s.runId, pid))!.filledOn).toBe('2026-12-31')
  })

  test('422 with the code, 409 for a decided row, 404 for an unknown id', async () => {
    const s = await withRun()
    const pid = await s.pending()
    expect(await s.req('PUT', `${s.base}/${pid}`, { ...GOOD, price: 'abc' })).toEqual({ status: 422, body: { error: 'invalid-price' } })
    expect(await s.req('PUT', `${s.base}/999`, GOOD)).toEqual(NOT_FOUND)
    await s.req('POST', `${s.base}/${pid}/reject`)
    expect(await s.req('PUT', `${s.base}/${pid}`, GOOD)).toEqual(NOT_PENDING)
  })

  test('a body that is not JSON is invalid-side', async () => {
    const s = await withRun()
    const pid = await s.pending()
    const res = await s.app.request(`${s.base}/${pid}`, { method: 'PUT', headers: { ...json, ...s.auth }, body: 'not json' })
    expect([res.status, await res.json()]).toEqual([422, { error: 'invalid-side' }])
  })
})

describe('POST /api/ib/runs/:id/pending/:pid/reject', () => {
  test('204, then 409 and 404; the screenshot goes with the last waiting row', async () => {
    const s = await withRun()
    const pid = await s.pending()
    expect(await s.req('POST', `${s.base}/${pid}/reject`)).toEqual({ status: 204, body: null })
    expect(await s.req('POST', `${s.base}/${pid}/reject`)).toEqual(NOT_PENDING)
    expect(await s.req('POST', `${s.base}/999/reject`)).toEqual(NOT_FOUND)
    expect(s.f.captureImages).toHaveLength(0)
    const res = await s.req('GET', `${s.base}/view`)
    expect(res.status).toBe(200)
    expect(shownRows(res.body.groups)).toEqual([])
  })
})

describe('run and row scoping, authentication', () => {
  test('an MR run, a VR run, a malformed id and an unknown run answer 404 on every route', async () => {
    const s = await withRun()
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    for (const rid of [mr, 'abc', 999_999]) {
      const base = `/api/ib/runs/${rid}/pending`
      expect(await s.req('GET', `${base}/view`)).toEqual(NOT_FOUND)
      expect(await s.req('PUT', `${base}/1`, GOOD)).toEqual(NOT_FOUND)
      expect(await s.req('POST', `${base}/1/reject`)).toEqual(NOT_FOUND)
    }
    const created = await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 })
    expect(created.status).toBe(201)
    const vrBase = `/api/ib/runs/${created.body.id}/pending`
    expect(await s.req('GET', `${vrBase}/view`)).toEqual(NOT_FOUND)
    expect(await s.req('PUT', `${vrBase}/1`, GOOD)).toEqual(NOT_FOUND)
    expect(await s.req('POST', `${vrBase}/1/reject`)).toEqual(NOT_FOUND)
  })

  test("another run's pending id answers 404 on PUT and reject", async () => {
    const s = await withRun()
    const other = (await s.req('POST', '/api/ib/runs', { name: 'other', ticker: 'SOXL', poolCents: 200_000 })).body.id as number
    const [foreign] = await s.f.repos.ibPendingRepo.insertMany([foreignPending(other, '2026-12-07')])
    expect(await s.req('PUT', `${s.base}/${foreign}`, GOOD)).toEqual(NOT_FOUND)
    expect(await s.req('POST', `${s.base}/${foreign}/reject`)).toEqual(NOT_FOUND)
    expect((await s.f.repos.ibPendingRepo.get(other, foreign!))!.status).toBe('pending')
  })

  test('no token answers 401 on every route', async () => {
    const s = await withRun()
    for (const [method, path] of [['GET', `${s.base}/view`], ['PUT', `${s.base}/1`], ['POST', `${s.base}/1/reject`]] as const) {
      const res = await s.app.request(path, { method, headers: json, body: method === 'PUT' ? JSON.stringify(GOOD) : undefined })
      expect(res.status).toBe(401)
    }
  })
})
