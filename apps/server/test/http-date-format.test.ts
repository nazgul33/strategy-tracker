import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { NO_SNAPSHOT } from './booking-fakes'
import { createRun, json, loginAs, makeDeps, makeFakes, postFill } from './http-fakes'

// The fake deps' today() is 2026-11-10.
const TODAY = '2026-11-10'

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  return { f, app, auth }
}

const send = (app: ReturnType<typeof createApp>, auth: Record<string, string>, path: string, body: unknown, method = 'POST') =>
  app.request(path, { method, body: JSON.stringify(body), headers: { ...json, ...auth } })

describe('HTTP refuses a trade date that is not a real YYYY-MM-DD date (#105)', () => {
  test('POST /runs/:id/fills answers 422 invalid-fill-date for every malformed shape', async () => {
    const { f, app, auth } = await setup()
    const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    for (const filledOn of ['2026-02-30', ' 2000-01-01', 'soon', undefined]) {
      const res = await send(app, auth, `/api/runs/${id}/fills`, { side: 'buy', shares: 10, price: '100.00', filledOn })
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'invalid-fill-date' })
    }
    expect(f.fills).toEqual([])
  })

  test('POST /pending/:id/confirm with a malformed filledOn override answers 422 and the row stays pending', async () => {
    const { f, app, auth } = await setup()
    const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    const pid = await f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: TODAY, status: 'pending', ...NO_SNAPSHOT })
    for (const filledOn of ['2026-02-30', ' 2000-01-01']) {
      const res = await send(app, auth, `/api/pending/${pid}/confirm`, { overrides: { filledOn } })
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'invalid-fill-date' })
    }
    expect(f.fills).toEqual([])
    expect(f.pending[0]!.status).toBe('pending')
  })

  test('a real date still books', async () => {
    const { f, app, auth } = await setup()
    const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    await postFill(app, auth, id, { side: 'buy', shares: 10, price: '100.00', filledOn: TODAY })
    expect(f.fills).toHaveLength(1)
  })

  test('POST /runs with a seed bucket dated 2026-02-30 answers 400 invalid seed and creates nothing', async () => {
    const { f, app, auth } = await setup()
    const res = await send(app, auth, '/api/runs', {
      name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000,
      seed: { cashCents: 500_000, buckets: [{ shares: 10, buyPrice: '100.00', filledOn: '2026-02-30' }] },
    })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid seed' })
    expect(await f.repos.runRepo.list()).toEqual([])
  })

  test('PUT /runs/:id/fills/:fillId with 2026-02-30 answers 400 invalid-body', async () => {
    const { f, app, auth } = await setup()
    const id = await createRun(app, auth, { name: 'r', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    await postFill(app, auth, id, { side: 'buy', shares: 10, price: '100.00', filledOn: TODAY })
    const before = structuredClone(f.fills)
    const res = await send(app, auth, `/api/runs/${id}/fills/1`, { qty: 10, priceCents: 10_000, feeCents: 0, filledOn: '2026-02-30' }, 'PUT')
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid-body' })
    expect(f.fills).toEqual(before)
  })
})
