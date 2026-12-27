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
  test('a name that a mean reversion or a value rebalancing run already uses answers 409 name-taken and creates nothing', async () => {
    const { f, app, auth } = await setup()
    await createRun(app, auth, { name: 'dup', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    const vr = await app.request('/api/vr/runs', { method: 'POST', body: JSON.stringify({ name: 'vr-name', ticker: 'TQQQ', cashCents: 1_000_000 }), headers: { ...json, ...auth } })
    expect(vr.status).toBe(201)
    const before = (await f.repos.runRepo.list()).length
    for (const name of ['dup', 'vr-name']) {
      const res = await create(app, auth, name)
      expect([name, res.status, await res.json()]).toEqual([name, 409, { error: 'name-taken' }])
    }
    expect(await f.repos.runRepo.list()).toHaveLength(before)
  })
})
