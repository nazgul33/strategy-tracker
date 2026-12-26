import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import type { OrderStatus } from '../src/domain/repo-types'
import { createRun, json, loginAs, makeDeps, makeFakes } from './http-fakes'
import { ibSetup, newIbRun } from './ib-http-fixture'
import { newVrRun, vrSetup } from './vr-http-fixture'

// Closing a mean-reversion run cancels every one of its open orders, on any date, with the reason `strategy-change`.
describe('closing an MR run cancels its open orders', () => {
  async function setup() {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const a = await createRun(app, auth, { name: 'a', ticker: 'AAPL', costPpm: 0, poolCents: 1_000_000 })
    const b = await createRun(app, auth, { name: 'b', ticker: 'MSFT', costPpm: 0, poolCents: 1_000_000 })
    const order = (runId: number, tradeDate: string, status: OrderStatus, bucketIdx = 0) =>
      ({ runId, tradeDate, kind: 'sell_loc' as const, bucketIdx, limitPrice: 110000n, shares: 10, status })
    await f.repos.orderRepo.insertMany([
      order(a, '2026-11-10', 'open', 0), order(a, '2026-11-12', 'open', 1), order(a, '2026-11-05', 'open', 2),
      order(a, '2026-11-10', 'filled', 3), order(a, '2026-11-09', 'stale', 4), order(a, '2026-11-10', 'cancelled', 5),
      order(b, '2026-11-10', 'open', 0),
    ])
    f.orders.find((o) => o.runId === a && o.status === 'cancelled')!.cancelReason = 'other'
    const call = (method: string, path: string, body?: unknown) =>
      app.request(`/api${path}`, { method, headers: { ...json, ...auth }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    const ordersOf = (id: number) => f.orders.filter((o) => o.runId === id).map((o) => [o.bucketIdx, o.status, o.cancelReason])
    const setStatus = (id: number, status: 'active' | 'paused' | 'closed') => { f.runs.find((r: any) => r.id === id)!.status = status }
    return { f, app, auth, a, b, call, ordersOf, setStatus }
  }

  test('PATCH closed cancels all open orders of the run on every date, with strategy-change, and leaves the rest', async () => {
    const s = await setup()
    const res = await s.call('PATCH', `/mr/runs/${s.a}`, { status: 'closed' })
    expect([res.status, await res.json()]).toEqual([200, { ok: true, cancelledOrders: 3 }])
    expect(s.ordersOf(s.a)).toEqual([
      [0, 'cancelled', 'strategy-change'], [1, 'cancelled', 'strategy-change'], [2, 'cancelled', 'strategy-change'],
      [3, 'filled', null], [4, 'stale', null], [5, 'cancelled', 'other'],
    ])
    expect(s.ordersOf(s.b)).toEqual([[0, 'open', null]])
  })

  test('one summary notice, not one per order, and none when nothing was open', async () => {
    const s = await setup()
    await s.call('PATCH', `/mr/runs/${s.a}`, { status: 'closed' })
    expect(s.f.notifications).toHaveLength(1)
    expect(s.f.sent).toHaveLength(1)
    expect(s.f.sent[0]!.text).toBe(`🚫 Run #${s.a} AAPL closed. Open orders cancelled here: 3. Cancel any still live at your broker.`)
    const empty = await createRun(s.app, s.auth, { name: 'e', ticker: 'IBM', costPpm: 0, poolCents: 1000 })
    const res = await s.call('PATCH', `/mr/runs/${empty}`, { status: 'closed' })
    expect(await res.json()).toEqual({ ok: true, cancelledOrders: 0 })
    expect(s.f.sent).toHaveLength(1)
  })

  test('a bulk close cancels per closed run; a run already closed keeps its open orders', async () => {
    const s = await setup()
    const c = await createRun(s.app, s.auth, { name: 'c', ticker: 'IBM', costPpm: 0, poolCents: 1000 })
    await s.f.repos.orderRepo.insertMany([{ runId: c, tradeDate: '2026-11-10', kind: 'buy_loc', bucketIdx: 0, limitPrice: 1n, shares: 1, status: 'open' }])
    s.setStatus(c, 'closed')
    const res = await s.call('POST', '/mr/runs/bulk-status', { ids: [s.a, s.b, c], status: 'closed' })
    expect([res.status, await res.json()]).toEqual([200, { updated: 2, cancelledOrders: 4 }])
    expect(s.ordersOf(s.b)).toEqual([[0, 'cancelled', 'strategy-change']])
    expect(s.ordersOf(c)).toEqual([[0, 'open', null]])
    expect(s.f.sent).toHaveLength(2)
  })

  test('a bulk body mixing an MR id and a VR id closes the MR run alone and cancels only its orders', async () => {
    const v = await vrSetup()
    const mr = await createRun(v.app, v.auth, { name: 'm', ticker: 'AAPL', costPpm: 0, poolCents: 1000 })
    await v.f.repos.orderRepo.insertMany([{ runId: mr, tradeDate: '2026-11-10', kind: 'buy_loc', bucketIdx: 0, limitPrice: 1n, shares: 1, status: 'open' }])
    const vr = await newVrRun(v)
    const res = await v.req('POST', '/api/mr/runs/bulk-status', { ids: [vr, mr], status: 'closed' })
    expect(res).toEqual({ status: 200, body: { updated: 1, cancelledOrders: 1 } })
    expect(v.f.orders.map((o) => o.status)).toEqual(['cancelled'])
    expect(v.f.vr.runs[0]!.status).toBe('active')
    expect(v.f.sent).toHaveLength(1)
  })

  test('a pause, in either route, cancels nothing and adds no count', async () => {
    const s = await setup()
    const before = JSON.stringify(s.f.orders, (_k, v) => (typeof v === 'bigint' ? String(v) : v))
    const one = await s.call('PATCH', `/mr/runs/${s.a}`, { status: 'paused' })
    expect([one.status, await one.json()]).toEqual([200, { ok: true }])
    const many = await s.call('POST', '/mr/runs/bulk-status', { ids: [s.b], status: 'paused' })
    expect(await many.json()).toEqual({ updated: 1 })
    expect(JSON.stringify(s.f.orders, (_k, v) => (typeof v === 'bigint' ? String(v) : v))).toBe(before)
    expect(s.f.sent).toHaveLength(0)
  })

  test('a paused run closes and cancels like an active one', async () => {
    const s = await setup()
    s.setStatus(s.b, 'paused')
    await s.call('PATCH', `/mr/runs/${s.b}`, { status: 'closed' })
    expect(s.ordersOf(s.b)).toEqual([[0, 'cancelled', 'strategy-change']])
  })

  test('a refused transition cancels nothing', async () => {
    const s = await setup()
    s.setStatus(s.a, 'closed')
    const res = await s.call('PATCH', `/mr/runs/${s.a}`, { status: 'closed' })
    expect([res.status, await res.json()]).toEqual([409, { error: 'invalid transition' }])
    expect((await s.call('PATCH', `/mr/runs/${s.a}`, { status: 'active' })).status).toBe(409)
    expect(s.ordersOf(s.a).filter(([, status]) => status === 'open')).toHaveLength(3)
    expect(s.f.sent).toHaveLength(0)
  })

  test('a VR close and an IB close leave the MR orders alone', async () => {
    const v = await vrSetup()
    const mr = await createRun(v.app, v.auth, { name: 'm', ticker: 'AAPL', costPpm: 0, poolCents: 1000 })
    await v.f.repos.orderRepo.insertMany([{ runId: mr, tradeDate: '2026-11-10', kind: 'buy_loc', bucketIdx: 0, limitPrice: 1n, shares: 1, status: 'open' }])
    const vr = await newVrRun(v)
    expect(await v.req('PATCH', `/api/vr/runs/${vr}`, { status: 'closed' })).toEqual({ status: 200, body: { ok: true } })
    expect(v.f.orders.map((o) => o.status)).toEqual(['open'])

    const i = await ibSetup('2026-12-09T22:05:00Z')
    const imr = await createRun(i.app, i.auth, { name: 'm', ticker: 'AAPL', costPpm: 0, poolCents: 1000 })
    await i.f.repos.orderRepo.insertMany([{ runId: imr, tradeDate: '2026-11-10', kind: 'buy_loc', bucketIdx: 0, limitPrice: 1n, shares: 1, status: 'open' }])
    const ib = await newIbRun(i)
    expect((await i.req('PATCH', `/api/ib/runs/${ib}`, { status: 'closed' })).status).toBe(200)
    expect(i.f.orders.map((o) => o.status)).toEqual(['open'])
  })
})
