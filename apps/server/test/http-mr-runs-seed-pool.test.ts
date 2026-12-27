import { describe, test, expect } from 'bun:test'
import { seededPoolCents } from '@st/core'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, json, loginAs } from './http-fakes'

describe('POST /api/mr/runs with a seed: the pool is cash + holdings at cost', () => {
  const setup = async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const create = (body: Record<string, unknown>) =>
      app.request('/api/mr/runs', { method: 'POST', body: JSON.stringify(body), headers: { ...json, ...auth } })
    return { f, app, auth, create }
  }
  const adjustRows = (f: ReturnType<typeof makeFakes>) => f.ledger.filter((l: any) => l.kind === 'adjust')
  const seed = { cashCents: 50000, buckets: [{ shares: 5, buyPrice: '10.0000', filledOn: '2026-11-01' }] }

  test('the run is stored with the seeded pool, answered as poolCents; the state keeps the typed cash; the buckets, the fill and one ledger row are seeded', async () => {
    const { f, app, auth, create } = await setup()
    const res = await create({ name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1000, seed })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toEqual({ id: expect.any(Number), poolCents: 55000 })
    const run = await (await app.request(`/api/mr/runs/${body.id}`, { headers: auth })).json()
    expect(run.poolCents).toBe(55000)
    expect(f.states.get(body.id)!.cashCents).toBe(50000)
    expect(f.states.get(body.id)!.buckets.filter((b) => b.state !== 'empty')).toHaveLength(1)
    expect((await f.repos.fillRepo.listForRun(body.id))[0]!.source).toBe('seed')
    expect(await f.repos.ledgerRepo.listForRun(body.id)).toHaveLength(1)
  })

  test('the answered pool: seededPoolCents of a price with four decimals, the cash of a cash-only seed, the body pool without a seed', async () => {
    const { f, create } = await setup()
    const fractional = { cashCents: 100000, buckets: [{ shares: 7, buyPrice: '12.3456', filledOn: '2026-11-01' }] }
    const body = await (await create({ name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1000, seed: fractional })).json()
    expect(body.poolCents).toBe(seededPoolCents(fractional).poolCents)
    expect(f.states.get(body.id)!.cashCents).toBe(100000)
    const cashOnly = await create({ name: 'r2', ticker: 'AAPL', costPpm: 0, poolCents: 1000, seed: { cashCents: 70000, buckets: [] } })
    expect((await cashOnly.json()).poolCents).toBe(70000)
    const unseeded = await create({ name: 'r3', ticker: 'AAPL', costPpm: 0, poolCents: 1234 })
    expect(unseeded.status).toBe(201)
    expect(await unseeded.json()).toEqual({ id: expect.any(Number), poolCents: 1234 })
  })

  test('recalc answers deltaCents 0 and books no ledger row beyond the seed', async () => {
    const { f, app, auth, create } = await setup()
    const { id } = await (await create({ name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1000, seed })).json()
    const ledgerBefore = f.ledger.length
    const res = await app.request(`/api/mr/runs/${id}/recalc`, { method: 'POST', headers: auth })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, deltaCents: 0, fillCount: 1 })
    expect(f.ledger.length).toBe(ledgerBefore)
    expect(adjustRows(f).length).toBe(0)
  })

  test('an edit of a seeded fill books only its own effect, no seed difference', async () => {
    const { f, app, auth, create } = await setup()
    const { id } = await (await create({ name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1000, seed })).json()
    // 5 sh @ 10.00 -> 4 sh @ 10.00 gives back exactly one share's cost
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, {
      method: 'PUT', body: JSON.stringify({ qty: 4, priceCents: 1000, feeCents: 0 }), headers: { ...json, ...auth },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, deltaCents: 1000 })
    const adjusts = adjustRows(f)
    expect(adjusts.length).toBe(1)
    expect(adjusts[0].amountCents).toBe(1000)
    expect(f.states.get(id)!.cashCents).toBe(51000)
  })

  // A seed without cashCents would leave state.cashCents undefined in booking.seedMrRun and brick the run.
  test('a bad seed, a seed whose pool is 0 and a missing or 0 body pool are 400 and create nothing', async () => {
    const { f, app, auth, create } = await setup()
    const lot = { shares: 5, buyPrice: '10.0000', filledOn: '2026-11-01' }
    const bad: [string, Record<string, unknown>][] = [
      ['invalid poolCents', { poolCents: 0, seed }],
      ['invalid poolCents', { poolCents: undefined, seed }],
      ['invalid seed', { seed: { cashCents: 0, buckets: [] } }],
      ['invalid seed', { seed: { cashCents: 0, buckets: [{ ...lot, buyPrice: '0' }] } }],
      ['invalid seed', { seed: { buckets: [] } }],
      ['invalid seed', { seed: { cashCents: 1.5, buckets: [] } }],
      ['invalid seed', { seed: { cashCents: 500, buckets: [{ ...lot, shares: 0 }] } }],
      ['invalid seed', { seed: { cashCents: 50000, buckets: [{ ...lot, buyPrice: '-10.0000' }] } }],
      ['invalid seed', { seed: { cashCents: 500, buckets: Array.from({ length: 11 }, () => ({ ...lot, shares: 1 })) } }],
    ]
    for (const [error, over] of bad) {
      const res = await create({ name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1000, ...over })
      expect([over, res.status, await res.json()]).toEqual([over, 400, { error }])
    }
    expect(f.runs).toHaveLength(0)
    expect(f.states.size).toBe(0)
    expect(await (await app.request('/api/mr/runs', { headers: auth })).json()).toEqual([])
    const one = await create({ name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1000, seed: { cashCents: 1, buckets: [] } })
    expect(one.status).toBe(201)
  })
})
