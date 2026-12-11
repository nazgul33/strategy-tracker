import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { withRunLock } from '../src/domain/run-lock'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'

// A status write waits for the writes already holding the run's lock, so a close cannot slip between an edit's closed-run check and its writes.
describe('run status writes take the run lock', () => {
  async function setup() {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const a = await createRun(app, auth, { name: 'a', ticker: 'AAPL', costPpm: 0, poolCents: 1000 })
    const b = await createRun(app, auth, { name: 'b', ticker: 'AAPL', costPpm: 0, poolCents: 1000 })
    const status = (id: number) => f.runs.find((r: any) => r.id === id)!.status
    const hold = (id: number) => {
      let release!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      void withRunLock(id, () => gate)
      return release
    }
    const settle = () => new Promise<void>((resolve) => setImmediate(resolve))
    return { app, auth, a, b, status, hold, settle }
  }

  test('PATCH waits for a writer holding the run lock, then applies', async () => {
    const { app, auth, a, status, hold, settle } = await setup()
    const release = hold(a)
    const patch = app.request(`/api/runs/${a}`, { method: 'PATCH', body: JSON.stringify({ status: 'closed' }), headers: { ...json, ...auth } })
    await settle()
    expect(status(a)).toBe('active')
    release()
    expect((await patch).status).toBe(200)
    expect(status(a)).toBe('closed')
  })

  test('bulk-status waits for every run it touches', async () => {
    const { app, auth, a, b, status, hold, settle } = await setup()
    const release = hold(b)
    const bulk = app.request('/api/runs/bulk-status', { method: 'POST', body: JSON.stringify({ ids: [b, a], status: 'closed' }), headers: { ...json, ...auth } })
    await settle()
    expect([status(a), status(b)]).toEqual(['active', 'active'])
    release()
    const res = await bulk
    expect([res.status, await res.json()]).toEqual([200, { updated: 2, cancelledOrders: 0 }])
    expect([status(a), status(b)]).toEqual(['closed', 'closed'])
  })
})
