import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { NO_SNAPSHOT } from './booking-fakes'
import { createRun, json, loginAs, makeDeps, makeFakes, postFill } from './http-fakes'

// A closed run is a record: a manual fill, a pending confirm, a recalculation, a pool edit and an order cancel are refused
// with 409 run-closed and nothing is written. Reject, the gaps edit and a paused run are unchanged.
describe('the other owner writes on a closed run', () => {
  async function setup() {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    await postFill(app, auth, id, { side: 'buy', shares: 10, price: '10.0000', filledOn: '2026-11-10' })
    await f.repos.orderRepo.insertMany([{ runId: id, tradeDate: '2026-11-10', kind: 'sell_loc', bucketIdx: 0, limitPrice: 110000n, shares: 10, status: 'open' }])
    const orderId = f.orders[f.orders.length - 1]!.id
    const pendingId = await f.repos.pendingRepo.insert({ runId: id, captureId: null, bucketIdx: null, side: 'buy', ticker: 'AAPL', shares: 3, price: 100000n, fee: null, filledOn: '2026-11-10', status: 'pending', ...NO_SNAPSHOT })
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`/api${path}`, { method, headers: { ...json, ...auth }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const snapshot = () => JSON.stringify({
      fills: f.fills, state: f.states.get(id), ledger: f.ledger, orders: f.orders, pending: f.pending, poolEdits: f.poolEdits,
      pool: f.runs.find((r: any) => r.id === id)!.poolCents, notifications: f.notifications, sent: f.sent,
    }, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
    const setStatus = (status: 'active' | 'paused' | 'closed') => { f.runs.find((r: any) => r.id === id)!.status = status }
    return { f, id, orderId, pendingId, call, snapshot, setStatus }
  }

  type Ctx = Awaited<ReturnType<typeof setup>>
  const attempts: Array<[string, (c: Ctx) => [string, string, unknown?]]> = [
    ['a manual fill', (c) => ['POST', `/runs/${c.id}/fills`, { side: 'buy', shares: 1, price: '10.0000', filledOn: '2026-11-10' }]],
    ['a pending confirm', (c) => ['POST', `/pending/${c.pendingId}/confirm`, {}]],
    ['a recalculation', (c) => ['POST', `/runs/${c.id}/recalc`]],
    ['a pool edit', (c) => ['POST', `/runs/${c.id}/pool`, { amountCents: 2_000_000, fromPoolCents: 1_000_000 }]],
    ['an order cancel', (c) => ['POST', `/runs/${c.id}/orders/${c.orderId}/cancel`, { reason: 'other' }]],
  ]

  for (const [name, request] of attempts) {
    test(`${name} is 409 run-closed and writes nothing`, async () => {
      const c = await setup()
      c.setStatus('closed')
      const before = c.snapshot()
      const [method, path, body] = request(c)
      const res = await c.call(method, path, body)
      expect([res.status, await res.json()]).toEqual([409, { error: 'run-closed' }])
      expect(c.snapshot()).toBe(before)
    })

    test(`${name} is accepted while the run is open`, async () => {
      const c = await setup()
      const [method, path, body] = request(c)
      expect((await c.call(method, path, body)).status).toBe(200)
    })

    test(`${name} is accepted while the run is paused`, async () => {
      const c = await setup()
      c.setStatus('paused')
      const [method, path, body] = request(c)
      expect((await c.call(method, path, body)).status).toBe(200)
    })
  }

  test('a closed run still rejects a pending row, and the gaps edit stays allowed', async () => {
    const c = await setup()
    c.setStatus('closed')
    const rej = await c.call('POST', `/pending/${c.pendingId}/reject`, {})
    expect([rej.status, (await rej.json()).ok]).toEqual([200, true])
    expect(c.f.pending.find((p: any) => p.id === c.pendingId)!.status).toBe('rejected')
    const gaps = await c.call('POST', `/runs/${c.id}/gaps`, { buyGapPpm: 1000, sellGapPpm: 1000 })
    expect(gaps.status).toBe(204)
  })

  test('the refusal follows the stored status', async () => {
    const c = await setup()
    c.setStatus('closed')
    expect((await c.call('POST', `/runs/${c.id}/recalc`)).status).toBe(409)
    c.setStatus('active')
    expect((await c.call('POST', `/runs/${c.id}/recalc`)).status).toBe(200)
  })
})
