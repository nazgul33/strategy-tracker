import { describe, expect, test } from 'bun:test'
import type { NewVrPending } from '../src/domain/vr/repo-types'
import { createRun, json } from './http-fakes'
import { newVrRun, vrSetup } from './vr-http-fixture'

const NOT_FOUND = { status: 404, body: { error: 'not found' } }
const DAY = '2026-11-09'

async function withRun() {
  const s = await vrSetup()
  const id = await newVrRun(s)
  const base = `/api/vr/runs/${id}/pending`
  const seed = async (over: Partial<NewVrPending> = {}) => {
    const [pid] = await s.f.repos.vrPendingRepo.insertMany([{ runId: id, captureId: 7, side: 'buy', shares: 3, price: 443_900n, fee: null, filledOn: DAY, dateRead: true, dupPrice: null, orderPrice: null, ...over }])
    return pid!
  }
  /** The body the web would send: each group of the view with the given left keys taken. */
  const bodyFor = async (take: Record<string, string[]>) => {
    const view = (await s.req('GET', `${base}/view`)).body
    return { groups: view.groups.filter((g: { key: string }) => take[g.key] !== undefined).map((g: { day: string; side: string; version: string; key: string }) => ({
      day: g.day, side: g.side, version: g.version, take: take[g.key]!.map((key) => ({ key })), delete: [], keep: [],
    })) }
  }
  return { ...s, id, base, seed, bodyFor }
}

describe('POST /api/vr/runs/:id/pending/confirm-checked', () => {
  test('404 for an unknown run, an IB run or a malformed id', async () => {
    const s = await withRun()
    const ib = (await s.req('POST', '/api/ib/runs', { name: 'ib', ticker: 'SOXL', poolCents: 200_000 })).body.id as number
    const mr = await createRun(s.app, s.auth, { name: 'mr', ticker: 'AAPL', costPpm: 0, poolCents: 100 })
    for (const id of ['999', ib, mr, 'abc']) expect(await s.req('POST', `/api/vr/runs/${id}/pending/confirm-checked`, { groups: [] })).toEqual(NOT_FOUND)
  })

  test('422 invalid-body', async () => {
    const s = await withRun()
    for (const body of [{}, { groups: 'x' }, { groups: [{ day: DAY, side: 'buy', version: 'nope', take: [], delete: [], keep: [] }] }]) {
      expect(await s.req('POST', `${s.base}/confirm-checked`, body)).toEqual({ status: 422, body: { error: 'invalid-body' } })
    }
  })

  test('409 run-closed for a closed run', async () => {
    const s = await withRun()
    await s.f.repos.vrRunRepo.updateStatus(s.id, 'closed')
    expect(await s.req('POST', `${s.base}/confirm-checked`, { groups: [] })).toEqual({ status: 409, body: { error: 'run-closed' } })
  })

  test('200 with days, ask null; the fill is booked', async () => {
    const s = await withRun()
    const row = await s.seed()
    const res = await s.req('POST', `${s.base}/confirm-checked`, await s.bodyFor({ [`${DAY}:buy`]: [`L${row}`] }))
    expect(res).toEqual({
      status: 200,
      body: { days: [{ day: DAY, groups: [`${DAY}:buy`], status: 'done', booked: 1, deleted: 0, cleared: 0, applied: 0, settled: 0, refused: [] }], ask: null },
    })
    expect(await s.f.repos.vrFillRepo.listForRun(s.id)).toMatchObject([{ shares: 3, price: 443_900n, source: 'capture' }])
  })

  test('a refused day answers 200 with its code', async () => {
    const s = await withRun()
    const sell = await s.seed({ side: 'sell', shares: 5 })
    const res = await s.req('POST', `${s.base}/confirm-checked`, await s.bodyFor({ [`${DAY}:sell`]: [`L${sell}`] }))
    expect(res.status).toBe(200)
    expect(res.body.days[0]).toMatchObject({ status: 'refused', error: 'vr-negative-shares', refused: [{ key: `L${sell}`, error: 'vr-negative-shares' }] })
  })

  test('500 after a day was written when a later day\'s write throws a plain error', async () => {
    const s = await withRun()
    const a = await s.seed()
    const b = await s.seed({ filledOn: '2026-11-10' })
    const body = await s.bodyFor({ [`${DAY}:buy`]: [`L${a}`], '2026-11-10:buy': [`L${b}`] })
    const real = s.f.repos.vrPendingRepo.writeDay
    let calls = 0
    s.f.repos.vrPendingRepo.writeDay = async (input) => { if (++calls === 2) throw new Error('database gone'); return real(input) }
    const was = console.error
    console.error = () => {}
    try {
      expect(await s.req('POST', `${s.base}/confirm-checked`, body)).toEqual({ status: 500, body: { error: 'internal' } })
    } finally { console.error = was }
    expect(await s.f.repos.vrFillRepo.listForRun(s.id)).toHaveLength(1)
  })

  test('the single confirm route is gone: 404, and nothing is booked', async () => {
    const s = await withRun()
    const row = await s.seed()
    const res = await s.app.request(`${s.base}/${row}/confirm`, { method: 'POST', headers: { ...json, ...s.auth }, body: '{}' })
    expect(res.status).toBe(404)
    expect((await s.f.repos.vrPendingRepo.get(s.id, row))!.status).toBe('pending')
    expect(await s.f.repos.vrFillRepo.listForRun(s.id)).toHaveLength(0)
  })
})
