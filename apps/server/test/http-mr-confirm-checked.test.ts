import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'
import { seedRead } from './read-seed'

const NOT_FOUND = { status: 404, body: { error: 'not found' } }
const D = '2026-11-10' // makeDeps().today()

async function withRun() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  const req = async (method: string, path: string, body?: unknown) => {
    const res = await app.request(path, { method, headers: { ...json, ...auth }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
  const id = await createRun(app, auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
  const url = `/api/mr/runs/${id}/pending/confirm-checked`
  const row = async (over: Record<string, unknown> = {}) => {
    const rid = await f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 500_000n, fee: null, filledOn: D, status: 'pending', ...over } as any)
    const stored = (await f.repos.pendingRepo.get(rid))!
    await seedRead(f.records.captureReadRepo, 'mr', rid, { side: stored.side, shares: stored.shares, price: stored.price, filledOn: stored.filledOn })
    return rid
  }
  /** The body the web would send: each group of the view with the given left keys taken and right keys deleted. */
  const bodyFor = async (take: Record<string, string[]>, del: Record<string, string[]> = {}) => {
    const view = (await req('GET', `/api/mr/pending/view?runId=${id}`)).body.runs[0]
    return { groups: view.groups.filter((g: { key: string }) => take[g.key] !== undefined || del[g.key] !== undefined).map((g: { day: string; side: string; version: string; key: string }) => ({
      day: g.day, side: g.side, version: g.version, take: (take[g.key] ?? []).map((key) => ({ key })), delete: del[g.key] ?? [], keep: [],
    })) }
  }
  return { f, app, req, id, url, row, bodyFor }
}

describe('POST /api/mr/runs/:id/pending/confirm-checked', () => {
  test('404 for an unknown run, a VR run or a malformed id', async () => {
    const s = await withRun()
    const vr = (await s.req('POST', '/api/vr/runs', { name: 'vr', ticker: 'TQQQ', cashCents: 1_000_000 })).body.id as number
    const ib = (await s.req('POST', '/api/ib/runs', { name: 'ib', ticker: 'SOXL', poolCents: 200_000 })).body.id as number
    for (const id of ['999', vr, ib, 'abc', '0', '01']) expect(await s.req('POST', `/api/mr/runs/${id}/pending/confirm-checked`, { groups: [] })).toEqual(NOT_FOUND)
  })

  test('422 invalid-body, including a settle or an A key in an MR body', async () => {
    const s = await withRun()
    const group = { day: D, side: 'buy', version: '0123456789abcdef', take: [], delete: [], keep: [] }
    const bodies: unknown[] = [
      {}, { groups: 'x' }, { groups: [{ ...group, version: 'nope' }] }, { groups: [{ ...group, side: null }] },
      { groups: [{ ...group, settle: { filled: [] } }] }, { groups: [{ ...group, take: [{ key: 'A0' }] }] }, { groups: [{ ...group, take: [{ key: 'L1', bucketIdx: 'x' }] }] },
      { groups: [group], accept: { day: D } }, { groups: [group, group] },
    ]
    for (const body of bodies) expect(await s.req('POST', s.url, body)).toEqual({ status: 422, body: { error: 'invalid-body' } })
  })

  test('409 run-closed for a closed run', async () => {
    const s = await withRun()
    await s.f.repos.runRepo.updateStatus(s.id, 'closed')
    expect(await s.req('POST', s.url, { groups: [] })).toEqual({ status: 409, body: { error: 'run-closed' } })
  })

  test('401 without a session', async () => {
    const s = await withRun()
    expect((await s.app.request(s.url, { method: 'POST', body: '{}', headers: json })).status).toBe(401)
  })

  test('200 with days and ask null; the row is booked, a price kept to four digits', async () => {
    const s = await withRun()
    const row = await s.row({ price: 123_456n })
    const res = await s.req('POST', s.url, await s.bodyFor({ [`${D}:buy`]: [`L${row}`] }))
    expect(res).toEqual({
      status: 200,
      body: { days: [{ day: D, groups: [`${D}:buy`], status: 'done', booked: 1, deleted: 0, cleared: 0, applied: 0, settled: 0, refused: [] }], ask: null },
    })
    expect(await s.f.repos.fillRepo.listForRun(s.id)).toMatchObject([{ shares: 3, price: 123_456n, source: 'capture', filledOn: D }])
  })

  test('a refused day answers 200 with its code and writes nothing', async () => {
    const s = await withRun()
    const sell = await s.row({ side: 'sell', shares: 5 })
    const res = await s.req('POST', s.url, await s.bodyFor({ [`${D}:sell`]: [`L${sell}`] }))
    expect(res.status).toBe(200)
    expect(res.body.days[0]).toMatchObject({ status: 'refused', error: 'no-bucket-for-sell', refused: [{ key: `L${sell}`, error: 'no-bucket-for-sell' }] })
    expect(s.f.pending[0]!.status).toBe('pending')
  })

  test('a stale version answers 200 with the day stale', async () => {
    const s = await withRun()
    const row = await s.row()
    const body = await s.bodyFor({ [`${D}:buy`]: [`L${row}`] })
    await s.f.repos.pendingRepo.update(row, { side: 'buy', shares: 4, price: 500_000n, fee: null, filledOn: D })
    const res = await s.req('POST', s.url, body)
    expect(res.body.days[0]).toMatchObject({ status: 'stale', refused: [{ key: `L${row}`, error: 'pending-view-changed' }] })
  })

  test('500 after a day was written when a later day\'s write throws a plain error', async () => {
    const s = await withRun()
    const a = await s.row({ filledOn: '2026-11-09' })
    const b = await s.row({ filledOn: D })
    const body = await s.bodyFor({ '2026-11-09:buy': [`L${a}`], [`${D}:buy`]: [`L${b}`] })
    const real = s.f.repos.fillRepo.insert
    let calls = 0
    s.f.repos.fillRepo.insert = async (fill) => { if (++calls === 2) throw new Error('database gone'); return real(fill) }
    const was = console.error
    console.error = () => {}
    try {
      expect(await s.req('POST', s.url, body)).toEqual({ status: 500, body: { error: 'internal' } })
    } finally { console.error = was }
    expect(await s.f.repos.fillRepo.listForRun(s.id)).toHaveLength(1)
    expect(s.f.pending.map((p) => p.status)).toEqual(['confirmed', 'pending'])
  })

  test('the single confirm route still answers ok', async () => {
    const s = await withRun()
    const row = await s.row()
    expect(await s.req('POST', `/api/mr/pending/${row}/confirm`, {})).toEqual({ status: 200, body: { ok: true } })
  })
})
