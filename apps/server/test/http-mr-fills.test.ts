import { describe, test, expect } from 'bun:test'
import { createApp } from '../src/http/app'
import { makeFakes, makeDeps, PASSWORD, json, loginAs, createRun, postFill } from './http-fakes'

describe('fill edit + delete endpoints', () => {

  test('PUT rebooks a buy fill: row patched, state rebuilt, adjust booked, views updated', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    // seeded run: pool 85547 + 100000 = 185547, one seed buy 100 @ 10.0000, cash 85547
    const id = await createRun(app, auth, {
      name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000,
      seed: { cashCents: 85547, buckets: [{ shares: 100, buyPrice: '10.0000', filledOn: '2026-11-01' }] },
    })
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, {
      method: 'PUT', body: JSON.stringify({ qty: 300, priceCents: 1005, feeCents: 2855 }), headers: { ...json, ...auth },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, deltaCents: -204355 }) // the edit's own effect: -(301500 + 2855) + 100000
    // fill row patched: price '10.05' = 100500 myriadths
    expect(f.fills.length).toBe(1)
    expect(f.fills[0].shares).toBe(300)
    expect(f.fills[0].price).toBe(100500n)
    expect(f.fills[0].fee).toBe(2855)
    // state rebuilt from history: 185547 - (301500 + 2855) = -118808
    const state = f.states.get(id)!
    expect(state.cashCents).toBe(-118808)
    expect(state.buckets[0].shares).toBe(300)
    expect(state.buckets[0].state).toBe('held')
    // books: seed row + one 'adjust' for the cash difference vs stored state
    expect(f.ledger.length).toBe(2)
    expect(f.ledger[0].kind).toBe('seed')
    expect(f.ledger[1].kind).toBe('adjust')
    expect(f.ledger[1].amountCents).toBe(-204355) // -118808 - 85547
    expect(JSON.parse(f.ledger[1].ref!)).toEqual({ fillId: 1, bookedOn: '2026-11-10', reason: 'fill-edit' })
    // read paths see the new numbers
    const run = await (await app.request(`/api/mr/runs/${id}`, { headers: auth })).json()
    expect(run.progressView.cashCents).toBe(-118808)
    const rows = await (await app.request(`/api/mr/runs/${id}/fills`, { headers: auth })).json()
    expect(rows.length).toBe(1)
    expect(rows[0].price).toBe('100500')
    expect(rows[0].shares).toBe(300)
    expect(rows[0].fee).toBe(2855)
  })

  test('GET lists the order a fill was booked with, the price as a string, and null for a fill with none', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, {
      name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000,
      seed: { cashCents: 85547, buckets: [{ shares: 100, buyPrice: '10.0000', filledOn: '2026-11-01' }] },
    })
    f.fills.push({ ...f.fills[0], id: 2, side: 'sell', source: 'capture', orderType: 'stop', orderPrice: 970000n, orderedShares: 6 })
    const rows = await (await app.request(`/api/mr/runs/${id}/fills`, { headers: auth })).json()
    expect(rows[0]).toMatchObject({ source: 'seed', orderType: null, orderPrice: null, orderedShares: null })
    expect(rows[1]).toMatchObject({ source: 'capture', orderType: 'stop', orderPrice: '970000', orderedShares: 6 })
  })

  test('PUT priceCents converts to 2-decimal price (5 -> "0.05")', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 100, price: '10.0000', filledOn: '2026-11-10' })
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, {
      method: 'PUT', body: JSON.stringify({ qty: 100, priceCents: 5, feeCents: 0 }), headers: { ...json, ...auth },
    })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, deltaCents: 99500 }) // cash 0 -> 99500
    expect(f.fills[0].price).toBe(500n) // '0.05'
    expect(f.states.get(id)!.cashCents).toBe(99500) // 100000 - 500
  })

  test('PUT feeCents null recomputes the fee from run costPpm', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 1000, poolCents: 200000 })
    await postFill(app, auth, id, { side: 'buy', shares: 100, price: '10.0000', filledOn: '2026-11-10' })
    expect(f.fills[0].fee).toBe(100) // auto-fee on the original booking
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, {
      method: 'PUT', body: JSON.stringify({ qty: 100, priceCents: 1234, feeCents: null }), headers: { ...json, ...auth },
    })
    expect(res.status).toBe(200)
    expect(f.fills[0].price).toBe(123400n) // '12.34'
    expect(f.fills[0].fee).toBe(123) // roundDiv(123400*100*1000, 1e8)
    expect(f.states.get(id)!.cashCents).toBe(76477) // 200000 - 123400 - 123
  })

  test('PUT on a sell fill -> 200, price edited', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 2, price: '10.0000', filledOn: '2026-11-10' })
    await postFill(app, auth, id, { side: 'sell', shares: 2, price: '12.0000', filledOn: '2026-11-10' })
    const res = await app.request(`/api/mr/runs/${id}/fills/2`, {
      method: 'PUT', body: JSON.stringify({ qty: 2, priceCents: 1100, feeCents: 0 }), headers: { ...json, ...auth },
    })
    expect(res.status).toBe(200)
    expect((await res.json()).deltaCents).toBe(-200) // cash drops: the sell now brings in 2200 instead of 2400
    expect(f.fills[1].price).toBe(110000n)
    expect(f.states.get(id)!.cashCents).toBe(100200) // 100000 - 2000 + 2200
    const adjusts = f.ledger.filter((l) => l.kind === 'adjust')
    expect(adjusts.length).toBe(1)
    expect(adjusts[0].amountCents).toBe(-200)
  })

  test('PUT invalid bodies -> 400 invalid-body, and 400 beats 404', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 1, price: '10.0000', filledOn: '2026-11-10' })
    const badBodies: Record<string, unknown>[] = [
      {},
      { qty: 0, priceCents: 100, feeCents: 0 },
      { qty: 1.5, priceCents: 100, feeCents: 0 },
      { qty: '100', priceCents: 100, feeCents: 0 },
      { priceCents: 100, feeCents: 0 }, // qty missing
      { qty: 100, feeCents: 0 }, // priceCents missing
      { qty: 100, priceCents: 0, feeCents: 0 },
      { qty: 100, priceCents: 100.5, feeCents: 0 },
      { qty: 100, priceCents: 100 }, // feeCents key missing — must be present (null allowed)
      { qty: 100, priceCents: 100, feeCents: -1 },
      { qty: 100, priceCents: 100, feeCents: 1.5 },
      { qty: 100, priceCents: 100, feeCents: '0' },
    ]
    for (const body of badBodies) {
      const res = await app.request(`/api/mr/runs/${id}/fills/1`, { method: 'PUT', body: JSON.stringify(body), headers: { ...json, ...auth } })
      expect(res.status).toBe(400)
      expect(await res.json()).toEqual({ error: 'invalid-body' })
    }
    // body validation runs before the run lookup
    const ghost = await app.request('/api/mr/runs/999/fills/1', { method: 'PUT', body: JSON.stringify({}), headers: { ...json, ...auth } })
    expect(ghost.status).toBe(400)
    // nothing changed
    expect(f.fills[0].shares).toBe(1)
    expect(f.states.get(id)!.cashCents).toBe(99000)
  })

  test('PUT of a valid body: 422 no-fill for an unknown or NaN fillId, 404 no-run for an unknown run', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 1, price: '10.0000', filledOn: '2026-11-10' })
    for (const [path, status, error] of [[`${id}/fills/42`, 422, 'no-fill'], [`${id}/fills/abc`, 422, 'no-fill'], ['999/fills/1', 404, 'no-run']] as const) {
      const res = await app.request(`/api/mr/runs/${path}`, {
        method: 'PUT', body: JSON.stringify({ qty: 1, priceCents: 100, feeCents: 0 }), headers: { ...json, ...auth },
      })
      expect([path, res.status, await res.json()]).toEqual([path, status, { error }])
    }
  })

  test('PUT huge qty -> 200 with negative cash (no insufficient-cash guard)', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 100000 })
    await postFill(app, auth, id, { side: 'buy', shares: 1, price: '10.0000', filledOn: '2026-11-10' })
    const res = await app.request(`/api/mr/runs/${id}/fills/1`, {
      method: 'PUT', body: JSON.stringify({ qty: 100000, priceCents: 100000, feeCents: 0 }), headers: { ...json, ...auth },
    })
    expect(res.status).toBe(200)
    // 100000 - roundDiv(10000000 * 100000, 100) = 100000 - 1e10
    expect(f.states.get(id)!.cashCents).toBe(-9999900000)
    expect(f.ledger[f.ledger.length - 1].amountCents).toBe(-9999999000) // -9999900000 - 99000
    const run = await (await app.request(`/api/mr/runs/${id}`, { headers: auth })).json()
    expect(run.progressView.cashCents).toBe(-9999900000)
  })
})

// Replay-failure path of PUT /api/mr/runs/:id/fills/:fillId, end to end through the
// HTTP layer. The domain-level pin lives in mr-rebooking.test.ts.
describe('PUT fill edit that breaks the replay', () => {
  test('shrinking the buy below a later sell -> 422 too-many-shares, nothing written; a still-valid shrink succeeds', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = await loginAs(app)
    const id = await createRun(app, auth, { name: 'r1', ticker: 'AAPL', costPpm: 0, poolCents: 1000000 })
    await postFill(app, auth, id, { side: 'buy', shares: 10, price: '10.0000', filledOn: '2026-11-10' })
    await postFill(app, auth, id, { side: 'sell', shares: 8, price: '11.0000', filledOn: '2026-11-10' })
    const put = (qty: number) => app.request(`/api/mr/runs/${id}/fills/1`, {
      method: 'PUT', body: JSON.stringify({ qty, priceCents: 1000, feeCents: 0 }), headers: { ...json, ...auth },
    })
    // sanity: both fills share bucket 0, so the sell replays against the edited buy
    expect(f.fills.map((x: any) => [x.id, x.side, x.bucketIdx, x.shares])).toEqual([[1, 'buy', 0, 10], [2, 'sell', 0, 8]])
    const before = {
      fills: structuredClone(f.fills),
      state: structuredClone(f.states.get(id)!),
      ledger: structuredClone(f.ledger),
    }

    const res = await put(5)

    expect(res.status).toBe(422)
    expect(await res.json()).toEqual({ error: 'too-many-shares' })
    expect(f.fills).toEqual(before.fills)
    expect(f.states.get(id)).toEqual(before.state)
    expect(f.ledger).toEqual(before.ledger)
    // the failure above is the replay, not the setup
    expect((await put(8)).status).toBe(200)
    expect(f.fills[0].shares).toBe(8)
    expect(f.states.get(id)!.buckets[0]!.shares).toBe(0)
  })
})

describe('http fill edit date', () => {
  test('PUT fill with filledOn updates the stored date; invalid filledOn is 400', async () => {
    const f = makeFakes()
    const app = createApp(makeDeps(f))
    const auth = { Authorization: `Bearer ${(await (await app.request('/api/login', { method: 'POST', body: JSON.stringify({ password: PASSWORD }), headers: { 'content-type': 'application/json' } })).json()).token}` }
    const id = (await (await app.request('/api/mr/runs', { method: 'POST', body: JSON.stringify({ name: 'r', ticker: 'A', costPpm: 100, poolCents: 100000 }), headers: { 'content-type': 'application/json', ...auth } })).json()).id
    await app.request(`/api/mr/runs/${id}/fills`, { method: 'POST', body: JSON.stringify({ side: 'buy', shares: 10, price: '10.00', filledOn: '2026-11-09' }), headers: { 'content-type': 'application/json', ...auth } })
    const fillId = f.fills[0]!.id

    const ok = await app.request(`/api/mr/runs/${id}/fills/${fillId}`, { method: 'PUT', body: JSON.stringify({ qty: 10, priceCents: 1000, feeCents: 500, filledOn: '2026-11-03' }), headers: { 'content-type': 'application/json', ...auth } })
    expect(ok.status).toBe(200)
    expect(f.fills[0]!.filledOn).toBe('2026-11-03')

    for (const bad of ['11/03', '2026-11-3', 'yesterday', '']) {
      const res = await app.request(`/api/mr/runs/${id}/fills/${fillId}`, { method: 'PUT', body: JSON.stringify({ qty: 10, priceCents: 1000, feeCents: 500, filledOn: bad }), headers: { 'content-type': 'application/json', ...auth } })
      expect(res.status).toBe(400)
      expect((await res.json()).error).toBe('invalid-body')
    }
    expect(f.fills[0]!.filledOn).toBe('2026-11-03') // rejected bodies never touched the row

    // omitted filledOn keeps the stored date (regression guard for Task 1's optional patch)
    const keep = await app.request(`/api/mr/runs/${id}/fills/${fillId}`, { method: 'PUT', body: JSON.stringify({ qty: 12, priceCents: 1000, feeCents: 500 }), headers: { 'content-type': 'application/json', ...auth } })
    expect(keep.status).toBe(200)
    expect(f.fills[0]!.filledOn).toBe('2026-11-03')
  })
})

