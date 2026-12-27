import { describe, test, expect, spyOn } from 'bun:test'
import { runBootSweeps } from '../src/wire/boot-sweeps'
import { newVrRun, vrSetup } from './vr-http-fixture'
import { makeRepos, now } from './boot-sweeps-fixture'

const BUY = { side: 'buy', shares: 10, price: '45.15', filledOn: '2026-11-04' }
const DEPOSIT = { kind: 'deposit', amountCents: 5_000, movedOn: '2026-11-05' }
const DAY_MS = 86_400_000

async function withRun() {
  const s = await vrSetup()
  const id = await newVrRun(s)
  const post = async (path: 'fills' | 'cash', body: unknown, key?: string, runId = id) => {
    const res = await s.app.request(`/api/vr/runs/${runId}/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...s.auth, ...(key === undefined ? {} : { 'Idempotency-Key': key }) }, body: JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() }
  }
  return { ...s, id, post }
}

describe('Idempotency-Key on POST fills and cash', () => {
  test('the same key and body twice books once and answers the same id with 201', async () => {
    const s = await withRun()
    const a = await s.post('fills', BUY, 'key-1')
    const b = await s.post('fills', BUY, 'key-1')
    expect([a.status, b.status]).toEqual([201, 201])
    expect(b.body).toEqual(a.body)
    expect(s.f.vr.fills).toHaveLength(1)
    const c = await s.post('cash', DEPOSIT, 'key-2')
    const d = await s.post('cash', DEPOSIT, 'key-2')
    expect([c.status, d.status]).toEqual([201, 201])
    expect(d.body).toEqual(c.body)
    expect(s.f.vr.cash).toHaveLength(2)
  })

  test('the same key with another body is 409 idempotency-key-reused', async () => {
    const s = await withRun()
    await s.post('fills', BUY, 'key-1')
    expect(await s.post('fills', { ...BUY, shares: 11 }, 'key-1')).toEqual({ status: 409, body: { error: 'idempotency-key-reused' } })
    expect(s.f.vr.fills).toHaveLength(1)
  })

  test('the same key on the cash route after a fill is 409', async () => {
    const s = await withRun()
    await s.post('fills', BUY, 'key-1')
    expect(await s.post('cash', DEPOSIT, 'key-1')).toEqual({ status: 409, body: { error: 'idempotency-key-reused' } })
    expect(s.f.vr.cash).toHaveLength(1)
  })

  test('a key is per run', async () => {
    const s = await withRun()
    const other = await newVrRun(s, { name: 'vr2', ticker: 'SOXL' })
    const a = await s.post('fills', BUY, 'key-1')
    const b = await s.post('fills', BUY, 'key-1', other)
    expect([a.status, b.status]).toEqual([201, 201])
    expect(b.body.id).not.toBe(a.body.id)
    expect(s.f.vr.fills).toHaveLength(2)
  })

  test('a replay after the entry was deleted answers the stored id', async () => {
    const s = await withRun()
    const a = await s.post('fills', BUY, 'key-1')
    expect((await s.req('DELETE', `/api/vr/runs/${s.id}/fills/${a.body.id}`)).status).toBe(204)
    const b = await s.post('fills', BUY, 'key-1')
    expect(b).toEqual({ status: 201, body: { id: a.body.id } })
    expect(s.f.vr.fills).toHaveLength(0)
  })

  test('a closed run answers 409 run-closed even for a replay', async () => {
    const s = await withRun()
    await s.post('fills', BUY, 'key-1')
    await s.req('PATCH', `/api/vr/runs/${s.id}`, { status: 'closed' })
    expect(await s.post('fills', BUY, 'key-1')).toEqual({ status: 409, body: { error: 'run-closed' } })
  })

  test('a refused write stores no key', async () => {
    const s = await withRun()
    expect((await s.post('fills', { ...BUY, side: 'sell' }, 'key-1')).status).toBe(422)
    expect(s.f.vr.idempotency).toHaveLength(0)
    expect((await s.post('fills', BUY, 'key-1')).status).toBe(201)
  })

  test('no header behaves as before', async () => {
    const s = await withRun()
    const a = await s.post('fills', BUY)
    const b = await s.post('fills', BUY)
    expect(b.body.id).not.toBe(a.body.id)
    expect(s.f.vr.fills).toHaveLength(2)
    expect(s.f.vr.idempotency).toHaveLength(0)
  })

  test('a malformed key is 400 invalid-idempotency-key on both routes and books nothing', async () => {
    const s = await withRun()
    for (const key of ['', 'a b', 'a_b', 'a'.repeat(65), 'key!']) {
      for (const route of ['fills', 'cash'] as const) {
        expect([key, await s.post(route, route === 'fills' ? BUY : DEPOSIT, key)]).toEqual([key, { status: 400, body: { error: 'invalid-idempotency-key' } }])
      }
      expect([key, s.f.vr.fills.length]).toEqual([key, 0])
    }
  })

  test('a key of 64 characters with a hyphen is accepted', async () => {
    const s = await withRun()
    expect((await s.post('fills', BUY, 'a-'.repeat(32))).status).toBe(201)
  })

  test('keys older than 24 h are swept on a keyed POST', async () => {
    const s = await withRun()
    const row = (key: string, ageMs: number) => ({ runId: s.id, key, route: 'fill' as const, bodyHash: 'a'.repeat(64), entityId: 9, createdAt: new Date(Date.now() - ageMs) })
    s.f.vr.idempotency.push(row('old', DAY_MS + 60_000), row('young', DAY_MS - 60_000))
    await s.post('fills', BUY)
    expect(s.f.vr.idempotency.map((r) => r.key)).toEqual(['old', 'young'])
    await s.post('fills', BUY, 'key-1')
    expect(s.f.vr.idempotency.map((r) => r.key).sort()).toEqual(['key-1', 'young'])
  })

  test('keys older than 24 h are swept at boot', async () => {
    const s = await withRun()
    const row = (key: string, ageMs: number) => ({ runId: s.id, key, route: 'cash' as const, bodyHash: 'b'.repeat(64), entityId: 3, createdAt: new Date(now.getTime() - ageMs) })
    s.f.vr.idempotency.push(row('old', DAY_MS + 1_000), row('young', DAY_MS - 1_000))
    const log = spyOn(console, 'log').mockImplementation(() => {})
    try {
      await runBootSweeps({ ...makeRepos().repos, vrIdempotencyRepo: s.f.repos.vrIdempotencyRepo }, now)
    } finally {
      log.mockRestore()
    }
    expect(s.f.vr.idempotency.map((r) => r.key)).toEqual(['young'])
  })
})
