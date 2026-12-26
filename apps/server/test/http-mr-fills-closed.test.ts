import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { createRun, json, loginAs, makeDeps, makeFakes, postFill } from './http-fakes'

// A closed run is a record: an edit, a delete and a move of its fills are refused with 409 run-closed and nothing is written.
describe('fill edits on a closed run', () => {
  async function setup() {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    await postFill(app, auth, id, { side: 'buy', shares: 10, price: '10.0000', filledOn: '2026-11-10' })
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`/api/mr/runs/${id}${path}`, { method, headers: { ...json, ...auth }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const snapshot = () => JSON.stringify({ fills: f.fills, state: f.states.get(id), ledger: f.ledger, orders: f.orders }, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
    return { f, id, call, snapshot, close: () => { f.runs.find((r: any) => r.id === id)!.status = 'closed' } }
  }

  const attempts: Array<[string, string, string, unknown?]> = [
    ['an edit', 'PUT', '/fills/1', { qty: 9, priceCents: 1000, feeCents: 0 }],
    ['a delete', 'DELETE', '/fills/1'],
    ['a move', 'POST', '/fills/move', { fillIds: [1], toBucket: 2 }],
  ]

  for (const [name, method, path, body] of attempts) {
    test(`${name} is 409 run-closed and writes nothing`, async () => {
      const { call, snapshot, close } = await setup()
      close()
      const before = snapshot()
      const res = await call(method, path, body)
      expect([res.status, await res.json()]).toEqual([409, { error: 'run-closed' }])
      expect(snapshot()).toBe(before)
    })
  }

  test('the same calls succeed while the run is open', async () => {
    const { call } = await setup()
    expect((await call('PUT', '/fills/1', { qty: 9, priceCents: 1000, feeCents: 0 })).status).toBe(200)
    expect((await call('POST', '/fills/move', { fillIds: [1], toBucket: 2 })).status).toBe(200)
    expect((await call('DELETE', '/fills/1')).status).toBe(200)
  })

  test('a paused run still edits', async () => {
    const { f, id, call } = await setup()
    f.runs.find((r: any) => r.id === id)!.status = 'paused'
    expect((await call('PUT', '/fills/1', { qty: 9, priceCents: 1000, feeCents: 0 })).status).toBe(200)
  })
})
