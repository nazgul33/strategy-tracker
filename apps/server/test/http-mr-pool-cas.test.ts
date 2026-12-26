import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

// POST /api/mr/runs/:id/pool is a compare-and-set: { amountCents, fromPoolCents } and a pool that is no longer fromPoolCents is 409 pool-changed.
describe('POST /api/mr/runs/:id/pool, fromPoolCents', () => {
  async function setup() {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r', ticker: 'SPY', costPpm: 0, poolCents: 1_000_000 })
    const call = async (body: unknown) => {
      const res = await app.request(`/api/mr/runs/${id}/pool`, { method: 'POST', headers: { ...json, ...auth }, body: JSON.stringify(body) })
      return { status: res.status, body: await res.json() }
    }
    const books = () => JSON.stringify({ pool: f.runs.find((r) => r.id === id)!.poolCents, state: f.states.get(id), ledger: f.ledger, poolEdits: f.poolEdits }, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
    return { f, id, call, books }
  }

  test('a matching fromPoolCents applies the edit', async () => {
    const s = await setup()
    expect(await s.call({ amountCents: 1_500_000, fromPoolCents: 1_000_000 })).toEqual({ status: 200, body: { ok: true } })
    expect(s.f.runs.find((r) => r.id === s.id)!.poolCents).toBe(1_500_000)
    expect(s.f.ledger.filter((l) => l.kind === 'adjust').map((l) => l.amountCents)).toEqual([500_000])
    expect(s.f.poolEdits.length).toBe(1)
  })

  test('a stale fromPoolCents is 409 pool-changed with the pool now, and nothing is written', async () => {
    const s = await setup()
    expect((await s.call({ amountCents: 1_500_000, fromPoolCents: 1_000_000 })).status).toBe(200)
    const before = s.books()
    expect(await s.call({ amountCents: 1_200_000, fromPoolCents: 1_000_000 })).toEqual({ status: 409, body: { error: 'pool-changed', poolCents: 1_500_000 } })
    expect(s.books()).toBe(before)
  })

  test('a missing, non-integer or null fromPoolCents is 400 invalid fromPoolCents and nothing is written', async () => {
    const s = await setup()
    const before = s.books()
    for (const bad of [undefined, null, '1000000', 1_000_000.5, true]) {
      expect(await s.call({ amountCents: 1_500_000, fromPoolCents: bad })).toEqual({ status: 400, body: { error: 'invalid fromPoolCents' } })
    }
    expect(s.books()).toBe(before)
  })

  test('a closed run is 409 run-closed even with a stale fromPoolCents', async () => {
    const s = await setup()
    s.f.runs.find((r) => r.id === s.id)!.status = 'closed'
    const before = s.books()
    expect(await s.call({ amountCents: 1_500_000, fromPoolCents: 5 })).toEqual({ status: 409, body: { error: 'run-closed' } })
    expect(s.books()).toBe(before)
  })
})
