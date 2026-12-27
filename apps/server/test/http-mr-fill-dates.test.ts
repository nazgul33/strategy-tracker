import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { createRun, json, loginAs, makeDeps, makeFakes, postFill } from './http-fakes'

// The fake deps' today() is 2026-11-10.
const TODAY = '2026-11-10'
const FUTURE = '2026-11-11'

async function setup() {
  const f = makeFakes()
  const deps = makeDeps(f)
  const app = createApp(deps)
  const auth = await loginAs(app)
  return { f, deps, app, auth }
}

const send = (app: ReturnType<typeof createApp>, auth: Record<string, string>, path: string, body: unknown, method = 'POST') =>
  app.request(path, { method, body: JSON.stringify(body), headers: { ...json, ...auth } })

describe('HTTP refuses a trade date that is not a real YYYY-MM-DD date (#105) or is after today (#96)', () => {
  test('POST /mr/runs/:id/fills answers 422 invalid-fill-date for every malformed shape, fill-date-in-future after today', async () => {
    const { f, app, auth } = await setup()
    const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    const cases = [['2026-02-30', 'invalid-fill-date'], [' 2000-01-01', 'invalid-fill-date'], ['soon', 'invalid-fill-date'], [undefined, 'invalid-fill-date'], [FUTURE, 'fill-date-in-future']]
    for (const [filledOn, error] of cases) {
      const res = await send(app, auth, `/api/mr/runs/${id}/fills`, { side: 'buy', shares: 10, price: '100.00', filledOn })
      expect([filledOn, res.status, await res.json()]).toEqual([filledOn, 422, { error }])
    }
    expect(f.fills).toEqual([])
  })

  test('POST /mr/pending/:id/confirm with a malformed filledOn override answers 422 and the row stays pending', async () => {
    const { f, app, auth } = await setup()
    const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    const pid = await f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: TODAY, status: 'pending' })
    for (const filledOn of ['2026-02-30', ' 2000-01-01']) {
      const res = await send(app, auth, `/api/mr/pending/${pid}/confirm`, { overrides: { filledOn } })
      expect(res.status, filledOn).toBe(422)
      expect(await res.json(), filledOn).toEqual({ error: 'invalid-fill-date' })
    }
    expect(f.fills).toEqual([])
    expect(f.pending[0]!.status).toBe('pending')
  })

  test('PUT /mr/runs/:id/fills/:fillId answers 400 invalid-body for 2026-02-30 and 422 for a future date', async () => {
    const { f, app, auth } = await setup()
    const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    await postFill(app, auth, id, { side: 'buy', shares: 10, price: '100.00', filledOn: TODAY })
    const before = structuredClone(f.fills)
    for (const [filledOn, status, error] of [['2026-02-30', 400, 'invalid-body'], [FUTURE, 422, 'fill-date-in-future']] as const) {
      const res = await send(app, auth, `/api/mr/runs/${id}/fills/${before[0].id}`, { qty: 10, priceCents: 10_000, feeCents: 0, filledOn }, 'PUT')
      expect([filledOn, res.status, await res.json()]).toEqual([filledOn, status, { error }])
      expect(f.fills).toEqual(before)
    }
  })

  test('POST /mr/runs with a seed bucket dated 2026-02-30 (400 invalid seed) or after today (422) creates nothing', async () => {
    const { f, app, auth } = await setup()
    for (const [filledOn, status, error] of [['2026-02-30', 400, 'invalid seed'], [FUTURE, 422, 'fill-date-in-future']] as const) {
      const res = await send(app, auth, '/api/mr/runs', {
        name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000,
        seed: { cashCents: 500_000, buckets: [{ shares: 10, buyPrice: '100.00', filledOn }] },
      })
      expect([filledOn, res.status, await res.json()]).toEqual([filledOn, status, { error }])
      expect(await f.repos.runRepo.list()).toEqual([])
    }
    expect(f.fills).toEqual([])
  })

  test('POST /mr/runs with a falsy seed creates the run', async () => {
    const { f, app, auth } = await setup()
    for (const seed of [false, 0, '']) {
      const res = await send(app, auth, '/api/mr/runs', { name: `r${String(seed)}`, ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000, seed })
      expect(res.status, `seed ${JSON.stringify(seed)}`).toBe(201)
    }
    expect(await f.repos.runRepo.list()).toHaveLength(3)
    expect(f.fills).toEqual([])
  })

  test('GET /mr/runs/:id carries today', async () => {
    const { deps, app, auth } = await setup()
    const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    const res = await app.request(`/api/mr/runs/${id}`, { headers: auth })
    expect((await res.json()).today).toBe(deps.today())
  })
})
