import { describe, test, expect } from 'bun:test'
import { feeCents } from '@st/core/money'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { createRun, json } from './http-fakes'
import { newVrRun, seedCycle, seedFill, vrSetup } from './vr-http-fixture'
import { NO_RECORD } from './decision-fakes'

const NOT_FOUND = { status: 404, body: { error: 'not found' } }
const NOT_PENDING = { status: 409, body: { error: 'vr-not-pending' } }
const NOT_REJECTED = { status: 409, body: { error: 'vr-not-rejected' } }
const GOOD = { side: 'buy', shares: 4, price: '44.39', filledOn: '2026-11-09' }

async function withRun() {
  const s = await vrSetup()
  const id = await newVrRun(s)
  const base = `/api/vr/runs/${id}/pending`
  const seed = async (over: Partial<NewVrPending> = {}, image = true) => {
    const row: NewVrPending = { runId: id, captureId: 7, side: 'buy', shares: 10, price: 451_500n, fee: null, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null, ...over }
    const [pid] = await s.f.repos.vrPendingRepo.insertMany([row])
    if (image) await s.f.repos.captureImageRepo.insertIgnore({ captureId: row.captureId, mime: 'image/png', bytes: Buffer.from('x'), byteLen: 1 })
    return pid!
  }
  return { ...s, id, base, seed }
}

describe('GET /api/vr/runs/:id/pending', () => {
  test('a marked row carries dupOf: price, kind, day, shares and order price as strings (null where unknown)', async () => {
    const s = await withRun()
    const near = await s.seed({ dupPrice: 443_900n, dupKind: 'near-day', dupOn: '2026-11-06', dupShares: 3, dupOrderPrice: 443_900n }, false)
    const old = await s.seed({ filledOn: '2026-11-10', dupPrice: 400_000n }, false)
    const res = await s.req('GET', s.base)
    expect(res.status).toBe(200)
    const by = (id: number) => res.body.find((r: { id: number }) => r.id === id)
    expect(by(near)).toMatchObject({ dupPrice: '443900', dupOf: { price: '443900', kind: 'near-day', on: '2026-11-06', shares: 3, orderPrice: '443900' } })
    expect(by(near).dupOf).toEqual({ price: '443900', kind: 'near-day', on: '2026-11-06', shares: 3, orderPrice: '443900' })
    expect(by(old).dupOf).toEqual({ price: '400000', kind: null, on: null, shares: null, orderPrice: null })
  })

  test('waiting rows only, ascending date then id, in the exact wire shape', async () => {
    const s = await withRun()
    const late = await s.seed({ filledOn: '2026-11-11', dupPrice: 443_900n, orderPrice: 443_900n })
    const early = await s.seed({ filledOn: '2026-11-02', captureId: 8, fee: 32 }, false)
    const rejected = await s.seed({ filledOn: '2026-11-01' }, false)
    await s.req('POST', `${s.base}/${rejected}/reject`)
    const res = await s.req('GET', s.base)
    expect(res.status).toBe(200)
    expect(res.body.map((r: { id: number }) => r.id)).toEqual([early, late])
    expect(Object.keys(res.body[0]).sort()).toEqual(['captureId', 'createdAt', 'dateAfterToday', 'dateRead', 'dupOf', 'dupPrice', 'edited', 'fee', 'filledOn', 'hasImage', 'id', 'imageKept', 'orderPrice', 'price', 'shares', 'side', 'updatesFill'])
    expect(res.body[0]).toEqual({
      id: early, captureId: 8, side: 'buy', shares: 10, price: '451500', fee: 32, filledOn: '2026-11-02', dateRead: true, dateAfterToday: false,
      dupPrice: null, dupOf: null, orderPrice: null, hasImage: false, imageKept: false, edited: false, updatesFill: null, createdAt: expect.any(String),
    })
    expect(res.body[1]).toMatchObject({ id: late, dateAfterToday: true, hasImage: true, dupPrice: '443900', orderPrice: '443900', fee: null })
  })

  test('an empty run answers an empty list', async () => {
    const s = await withRun()
    expect(await s.req('GET', s.base)).toEqual({ status: 200, body: [] })
  })
})

describe('PUT /api/vr/runs/:id/pending/:pid', () => {
  test('204 and the row holds the typed values', async () => {
    const s = await withRun()
    const pid = await s.seed()
    expect(await s.req('PUT', `${s.base}/${pid}`, { ...GOOD, fee: '0.25' })).toEqual({ status: 204, body: null })
    expect(await s.f.repos.vrPendingRepo.get(s.id, pid)).toMatchObject({ shares: 4, price: 443_900n, fee: 25, filledOn: '2026-11-09' })
  })

  test('a huge price with fee 0 on PUT /pending is 422 invalid-price', async () => {
    const s = await withRun()
    const pid = await s.seed()
    expect(await s.req('PUT', `${s.base}/${pid}`, { ...GOOD, price: '900719925475.0000', fee: '0' })).toEqual({ status: 422, body: { error: 'invalid-price' } })
  })

  test('422 with the code, 409 for a decided row, 404 for an unknown id', async () => {
    const s = await withRun()
    const pid = await s.seed()
    expect(await s.req('PUT', `${s.base}/${pid}`, { ...GOOD, price: 'abc' })).toEqual({ status: 422, body: { error: 'invalid-price' } })
    expect(await s.req('PUT', `${s.base}/999`, GOOD)).toEqual(NOT_FOUND)
    await s.req('POST', `${s.base}/${pid}/reject`)
    expect(await s.req('PUT', `${s.base}/${pid}`, GOOD)).toEqual(NOT_PENDING)
  })
})

describe('POST /api/vr/runs/:id/pending/:pid/confirm', () => {
  test('201 with the new fill id; the fill is a capture fill and the row is confirmed', async () => {
    const s = await withRun()
    const pid = await s.seed()
    const res = await s.req('POST', `${s.base}/${pid}/confirm`)
    expect(res).toEqual({ status: 201, body: { fillId: s.f.vr.fills[0]!.id } })
    expect(s.f.vr.fills[0]).toMatchObject({ source: 'capture', fee: feeCents(451_500n, 10, 700) })
    expect((await s.req('GET', s.base)).body).toEqual([])
  })

  test('409 for a decided row, 404 for an unknown id, 422 for a row dated after today', async () => {
    const s = await withRun()
    const done = await s.seed()
    const future = await s.seed({ filledOn: '2026-11-11', captureId: 8 }, false)
    await s.req('POST', `${s.base}/${done}/confirm`)
    expect(await s.req('POST', `${s.base}/${done}/confirm`)).toEqual(NOT_PENDING)
    expect(await s.req('POST', `${s.base}/999/confirm`)).toEqual(NOT_FOUND)
    expect(await s.req('POST', `${s.base}/${future}/confirm`)).toEqual({ status: 422, body: { error: 'fill-date-in-future' } })
    expect(s.f.vr.fills).toHaveLength(1)
  })
})

describe('POST /api/vr/runs/:id/pending/:pid/reject', () => {
  test('204, then 409 and 404', async () => {
    const s = await withRun()
    const pid = await s.seed()
    expect(await s.req('POST', `${s.base}/${pid}/reject`)).toEqual({ status: 204, body: null })
    expect(await s.req('POST', `${s.base}/${pid}/reject`)).toEqual(NOT_PENDING)
    expect(await s.req('POST', `${s.base}/999/reject`)).toEqual(NOT_FOUND)
    expect(s.f.captureImages).toHaveLength(0)
  })
})

describe('GET /api/vr/runs/:id/pending/rejected and POST .../:pid/restore', () => {
  test('the list is the rejected rows in the exact wire shape; a restore makes the row waiting again', async () => {
    const s = await withRun()
    await seedCycle(s, s.id)
    const keep = await s.seed({ filledOn: '2026-11-09', orderPrice: 443_900n, fee: 32 }, false)
    await s.seed({ filledOn: '2026-11-02', captureId: 8 }, false)
    await s.seed({ filledOn: '2026-11-08', captureId: 9 }, false)
    await s.req('POST', `${s.base}/${keep}/reject`)
    const res = await s.req('GET', `${s.base}/rejected`)
    expect(res.status).toBe(200)
    expect(Object.keys(res.body[0]).sort()).toEqual(['createdAt', 'dateRead', 'fee', 'filledOn', 'id', 'orderPrice', 'price', 'shares', 'side'])
    expect(res.body).toEqual([{ id: keep, side: 'buy', shares: 10, price: '451500', fee: 32, filledOn: '2026-11-09', dateRead: true, orderPrice: '443900', createdAt: expect.any(String) }])
    expect(await s.req('POST', `${s.base}/${keep}/restore`)).toEqual({ status: 204, body: null })
    expect((await s.req('GET', `${s.base}/rejected`)).body).toEqual([])
    expect((await s.req('GET', s.base)).body.map((r: { id: number }) => r.id)).toContain(keep)
    expect(await s.req('POST', `${s.base}/${keep}/restore`)).toEqual(NOT_REJECTED)
  })

  test('a waiting or unknown row: 409 vr-not-rejected, 404', async () => {
    const s = await withRun()
    const pid = await s.seed()
    expect(await s.req('POST', `${s.base}/${pid}/restore`)).toEqual(NOT_REJECTED)
    expect(await s.req('POST', `${s.base}/999/restore`)).toEqual(NOT_FOUND)
  })

  test('a closed run: the list still reads, the restore is 409 run-closed', async () => {
    const s = await withRun()
    const pid = await s.seed()
    await s.req('POST', `${s.base}/${pid}/reject`)
    await s.f.repos.vrRunRepo.updateStatus(s.id, 'closed')
    expect((await s.req('GET', `${s.base}/rejected`)).body).toHaveLength(1)
    expect(await s.req('POST', `${s.base}/${pid}/restore`)).toEqual({ status: 409, body: { error: 'run-closed' } })
    expect((await s.f.repos.vrPendingRepo.get(s.id, pid))!.status).toBe('rejected')
  })

  test('an MR run, a malformed id and another run id answer 404; no token 401', async () => {
    const s = await withRun()
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    for (const rid of [mr, 'abc', 999_999]) {
      expect(await s.req('GET', `/api/vr/runs/${rid}/pending/rejected`)).toEqual(NOT_FOUND)
      expect(await s.req('POST', `/api/vr/runs/${rid}/pending/1/restore`)).toEqual(NOT_FOUND)
    }
    const other = await newVrRun(s, { name: 'other' })
    const [foreign] = await s.f.repos.vrPendingRepo.insertMany([{ runId: other, captureId: 9, side: 'buy', shares: 1, price: 10_000n, fee: 0, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null }])
    await s.f.repos.vrPendingRepo.reject(other, foreign!, NO_RECORD)
    expect(await s.req('POST', `${s.base}/${foreign}/restore`)).toEqual(NOT_FOUND)
    expect((await s.f.repos.vrPendingRepo.get(other, foreign!))!.status).toBe('rejected')
    for (const [method, path] of [['GET', `${s.base}/rejected`], ['POST', `${s.base}/1/restore`]] as const) {
      expect((await s.app.request(path, { method, headers: json })).status).toBe(401)
    }
  })
})

describe('GET and POST /api/vr/runs/:id/pending/confirm-all', () => {
  const seenOf = async (s: Awaited<ReturnType<typeof withRun>>) => {
    const p = (await s.req('GET', `${s.base}/confirm-all`)).body
    return { rowIds: p.book.map((r: { id: number }) => r.id), replaceFillIds: p.replace.map((f: { id: number }) => f.id) }
  }

  test('the preview lists the rows to book and the fills to replace, with the skipped counts', async () => {
    const s = await withRun()
    await seedCycle(s, s.id)
    const typed = await seedFill(s, s.id, 'buy', 24, 451_500n, 0, '2026-11-09')
    const row = await s.seed({ shares: 12 })
    await s.seed({ dateRead: false, captureId: 10 }, false)
    await s.seed({ filledOn: '2026-11-01', captureId: 11 }, false)
    await s.seed({ shares: 1, captureId: 3 }, false)
    await s.seed({ filledOn: '2026-11-11', captureId: 12 }, false)
    const res = await s.req('GET', `${s.base}/confirm-all`)
    expect(res.status).toBe(200)
    expect(Object.keys(res.body).sort()).toEqual(['book', 'replace', 'skippedFuture', 'skippedMarked', 'skippedOutsideCycle', 'skippedSuperseded', 'skippedUndated'])
    expect(res.body.book).toEqual([expect.objectContaining({ id: row, shares: 12, price: '451500', hasImage: true })])
    expect(res.body.replace).toEqual([expect.objectContaining({ id: typed, shares: 24, source: 'manual', beforeCycle: false })])
    expect([res.body.skippedUndated, res.body.skippedOutsideCycle, res.body.skippedSuperseded, res.body.skippedFuture]).toEqual([1, 1, 1, 1])
    expect(s.f.vr.fills).toHaveLength(1)
  })

  test('the POST replaces the day and answers 200 with the counts', async () => {
    const s = await withRun()
    await seedCycle(s, s.id)
    await seedFill(s, s.id, 'buy', 24, 451_500n, 0, '2026-11-09')
    await s.seed({ shares: 12 })
    await s.seed({ shares: 12, price: 443_900n }, false)
    expect(await s.req('POST', `${s.base}/confirm-all`, { seen: await seenOf(s) })).toEqual({
      status: 200, body: { confirmed: 2, replaced: 1, skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0, skippedMarked: 0 },
    })
    expect(s.f.vr.fills.map((f) => [f.shares, f.source])).toEqual([[12, 'capture'], [12, 'capture']])
  })

  test('nothing waiting gives zeros', async () => {
    const s = await withRun()
    expect(await s.req('GET', `${s.base}/confirm-all`)).toEqual({ status: 200, body: { book: [], replace: [], skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0, skippedMarked: 0 } })
    expect(await s.req('POST', `${s.base}/confirm-all`, { seen: { rowIds: [], replaceFillIds: [] } })).toEqual({
      status: 200, body: { confirmed: 0, replaced: 0, skippedUndated: 0, skippedOutsideCycle: 0, skippedSuperseded: 0, skippedFuture: 0, skippedMarked: 0 },
    })
  })

  test('a seen that differs, a missing seen and a malformed seen are 409 vr-pending-changed and write nothing', async () => {
    const s = await withRun()
    await s.seed()
    const CHANGED = { status: 409, body: { error: 'vr-pending-changed' } }
    expect(await s.req('POST', `${s.base}/confirm-all`, { seen: { rowIds: [], replaceFillIds: [] } })).toEqual(CHANGED)
    expect(await s.req('POST', `${s.base}/confirm-all`)).toEqual(CHANGED)
    expect(await s.req('POST', `${s.base}/confirm-all`, { seen: { rowIds: 'x', replaceFillIds: [] } })).toEqual(CHANGED)
    expect(s.f.vr.fills).toHaveLength(0)
  })

  test('negative shares are 422 vr-negative-shares', async () => {
    const s = await withRun()
    await seedCycle(s, s.id)
    await seedFill(s, s.id, 'buy', 10, 451_500n, 0, '2026-11-05')
    await seedFill(s, s.id, 'sell', 8, 451_500n, 0, '2026-11-09')
    await s.seed({ filledOn: '2026-11-05', shares: 5 })
    expect(await s.req('POST', `${s.base}/confirm-all`, { seen: await seenOf(s) })).toEqual({ status: 422, body: { error: 'vr-negative-shares' } })
    expect(s.f.vr.fills).toHaveLength(2)
  })
})

describe('run and row scoping, authentication', () => {
  test('an MR run, a malformed id and an unknown run answer 404 on every route', async () => {
    const s = await withRun()
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    for (const rid of [mr, 'abc', 999_999]) {
      const base = `/api/vr/runs/${rid}/pending`
      expect(await s.req('GET', base)).toEqual(NOT_FOUND)
      expect(await s.req('PUT', `${base}/1`, GOOD)).toEqual(NOT_FOUND)
      expect(await s.req('POST', `${base}/1/confirm`)).toEqual(NOT_FOUND)
      expect(await s.req('POST', `${base}/1/reject`)).toEqual(NOT_FOUND)
      expect(await s.req('POST', `${base}/confirm-all`)).toEqual(NOT_FOUND)
      expect(await s.req('GET', `${base}/confirm-all`)).toEqual(NOT_FOUND)
    }
  })

  test("another run's pending id answers 404 on PUT, confirm and reject", async () => {
    const s = await withRun()
    const other = await newVrRun(s, { name: 'other' })
    const [foreign] = await s.f.repos.vrPendingRepo.insertMany([{ runId: other, captureId: 9, side: 'buy', shares: 1, price: 10_000n, fee: 0, filledOn: '2026-11-09', dateRead: true, dupPrice: null, orderPrice: null }])
    expect(await s.req('PUT', `${s.base}/${foreign}`, GOOD)).toEqual(NOT_FOUND)
    expect(await s.req('POST', `${s.base}/${foreign}/confirm`)).toEqual(NOT_FOUND)
    expect(await s.req('POST', `${s.base}/${foreign}/reject`)).toEqual(NOT_FOUND)
    expect((await s.f.repos.vrPendingRepo.get(other, foreign!))!.status).toBe('pending')
  })

  test('no token answers 401 on every route', async () => {
    const s = await withRun()
    for (const [method, path] of [['GET', s.base], ['PUT', `${s.base}/1`], ['POST', `${s.base}/1/confirm`], ['POST', `${s.base}/1/reject`], ['POST', `${s.base}/confirm-all`]] as const) {
      const res = await s.app.request(path, { method, headers: json, body: method === 'PUT' ? JSON.stringify(GOOD) : undefined })
      expect(res.status).toBe(401)
    }
  })
})

describe('pendingCount', () => {
  test('the detail and the list carry the number of waiting rows', async () => {
    const s = await withRun()
    await s.seed()
    const second = await s.seed({ price: 443_900n }, false)
    const rejected = await s.seed({ price: 400_000n }, false)
    await s.req('POST', `${s.base}/${rejected}/reject`)
    expect((await s.req('GET', `/api/vr/runs/${s.id}`)).body.pendingCount).toBe(2)
    expect((await s.req('GET', '/api/vr/runs')).body[0].pendingCount).toBe(2)
    await s.req('POST', `${s.base}/${second}/confirm`)
    expect((await s.req('GET', `/api/vr/runs/${s.id}`)).body.pendingCount).toBe(1)
    expect((await s.req('GET', '/api/vr/runs')).body[0].pendingCount).toBe(1)
  })
})

describe('the guard, closed runs and order prices', () => {
  test('a confirm that sends a stale seen is 409 vr-pending-changed and books nothing', async () => {
    const s = await withRun()
    const pid = await s.seed()
    await seedFill(s, s.id, 'buy', 10, 451_500n, 0, '2026-11-09')
    expect(await s.req('POST', `${s.base}/${pid}/confirm`, { seen: { marked: false } })).toEqual({ status: 409, body: { error: 'vr-pending-changed' } })
    expect(s.f.vr.fills).toHaveLength(1)
    expect((await s.req('GET', s.base)).body[0].dupPrice).toBe('451500')
    expect((await s.req('POST', `${s.base}/${pid}/confirm`, { seen: { marked: true } })).status).toBe(201)
  })

  test('a closed run answers 409 run-closed on edit, confirm and confirm-all; reject answers 204', async () => {
    const s = await withRun()
    const pid = await s.seed()
    const other = await s.seed({ captureId: 8 }, false)
    await s.f.repos.vrRunRepo.updateStatus(s.id, 'closed')
    const CLOSED = { status: 409, body: { error: 'run-closed' } }
    expect(await s.req('PUT', `${s.base}/${pid}`, GOOD)).toEqual(CLOSED)
    expect(await s.req('POST', `${s.base}/${pid}/confirm`)).toEqual(CLOSED)
    expect(await s.req('POST', `${s.base}/confirm-all`, { seen: { rowIds: [], replaceFillIds: [] } })).toEqual(CLOSED)
    expect(await s.req('POST', `${s.base}/${other}/reject`)).toEqual({ status: 204, body: null })
    expect(s.f.vr.fills).toHaveLength(0)
  })

  test('an edit takes an order price; junk is 422 invalid-order-price', async () => {
    const s = await withRun()
    const pid = await s.seed()
    expect(await s.req('PUT', `${s.base}/${pid}`, { ...GOOD, orderPrice: '44.39' })).toEqual({ status: 204, body: null })
    expect((await s.req('GET', s.base)).body[0].orderPrice).toBe('443900')
    expect(await s.req('PUT', `${s.base}/${pid}`, { ...GOOD, orderPrice: 'abc' })).toEqual({ status: 422, body: { error: 'invalid-order-price' } })
  })
})
