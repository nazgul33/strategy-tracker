import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, json, loginAs, createRun, postFill } from './http-fakes'

describe('fill delete endpoints', () => {
  test('DELETE last fill rolls back state and books a compensating adjust', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 2, price: '10.0000', filledOn: '2026-11-10' })
    expect(f.states.get(id)!.cashCents).toBe(98000)
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, { method: 'DELETE', headers: auth })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, deletedFillId: 1, deltaCents: 2000 })
    expect(f.fills.length).toBe(0)
    const state = f.states.get(id)!
    expect(state.cashCents).toBe(100000) // back to the pool
    expect(state.buckets[0].state).toBe('empty')
    const last = f.ledger[f.ledger.length - 1]
    expect(last.kind).toBe('adjust')
    expect(last.amountCents).toBe(2000)
    expect(JSON.parse(last.ref!)).toEqual({ fillId: 1, bookedOn: '2026-11-10', reason: 'fill-delete' })
    const rows = await (await app.request(`/api/mr/runs/${id}/fills`, { headers: auth })).json()
    expect(rows.length).toBe(0)
    const run = await (await app.request(`/api/mr/runs/${id}`, { headers: auth })).json()
    expect(run.progressView.cashCents).toBe(100000)
  })

  test('DELETE a bucket-last fill that is not globally newest -> 200', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 1, price: '10.0000', filledOn: '2026-11-10' })
    await postFill(app, auth, id, { side: 'buy', shares: 1, price: '11.0000', filledOn: '2026-11-09' })
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, { method: 'DELETE', headers: auth })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, deletedFillId: 1, deltaCents: 1000 })
    expect(f.fills.map((x: any) => x.id)).toEqual([2])
    expect(f.states.get(id)!.cashCents).toBe(98900)
    const last = f.ledger[f.ledger.length - 1]
    expect(last.kind).toBe('adjust')
    expect(last.amountCents).toBe(1000)
    expect(JSON.parse(last.ref!)).toEqual({ fillId: 1, bookedOn: '2026-11-10', reason: 'fill-delete' })
    const rows = await (await app.request(`/api/mr/runs/${id}/fills`, { headers: auth })).json()
    expect(rows.length).toBe(1)
  })

  test('DELETE non-newest fill of the same bucket -> 422 not-last', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 2, price: '10.0000', filledOn: '2026-11-10' })
    await postFill(app, auth, id, { side: 'sell', shares: 2, price: '11.0000', filledOn: '2026-11-10' })
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, { method: 'DELETE', headers: auth })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'not-last' })
    expect(f.fills.length).toBe(2)
  })

  test('DELETE non-canonical fillId -> 422 no-fill', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 1, price: '10.0000', filledOn: '2026-11-10' })
    for (const bad of ['abc', '1.5', '-2']) {
      const res = await app.request(`/api/mr/runs/${id}/fills/${bad}`, { method: 'DELETE', headers: auth })
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'no-fill' })
    }
    expect(f.fills.length).toBe(1)
  })

  test('DELETE unknown numeric fillId -> 422 no-fill', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 1, price: '10.0000', filledOn: '2026-11-10' })
    for (const bad of ['99', '0']) {
      const res = await app.request(`/api/mr/runs/${id}/fills/${bad}`, { method: 'DELETE', headers: auth })
      expect(res.status).toBe(422)
      expect(await res.json()).toEqual({ error: 'no-fill' })
    }
    expect(f.fills.length).toBe(1)
  })

  test('DELETE on run without fills -> 422 no-fill', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, { method: 'DELETE', headers: auth })
    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'no-fill' })
  })

  test('DELETE unknown run -> 404 no-run', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const res = await app.request('/api/mr/runs/999/fills/1', { method: 'DELETE', headers: auth })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'no-run' })
  })
})
