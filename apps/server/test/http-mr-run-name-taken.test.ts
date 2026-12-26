import { describe, expect, test } from 'bun:test'
import { createApp } from '../src/http/app'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

async function setup() {
  const f = makeFakes()
  const app = createApp(makeDeps(f))
  const auth = await loginAs(app)
  return { f, app, auth }
}

const create = (app: ReturnType<typeof createApp>, auth: Record<string, string>, name: string) =>
  app.request('/api/mr/runs', { method: 'POST', body: JSON.stringify({ name, ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 }), headers: { ...json, ...auth } })

describe('POST /api/mr/runs with a taken name (#234)', () => {
  test('a second mean-reversion run of the same name answers 409 name-taken and creates nothing', async () => {
    const { f, app, auth } = await setup()
    await createRun(app, auth, { name: 'dup', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    const res = await create(app, auth, 'dup')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'name-taken' })
    expect(await f.repos.runRepo.list()).toHaveLength(1)
  })

  test('a name a value rebalancing run already uses is taken too', async () => {
    const { app, auth } = await setup()
    const vr = await app.request('/api/vr/runs', { method: 'POST', body: JSON.stringify({ name: 'vr-name', ticker: 'TQQQ', cashCents: 1_000_000 }), headers: { ...json, ...auth } })
    expect(vr.status).toBe(201)
    const res = await create(app, auth, 'vr-name')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'name-taken' })
  })
})
